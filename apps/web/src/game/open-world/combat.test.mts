import { readFileSync } from "node:fs";
import { campaign } from "@lofi/game-core";
import { Vector3, type AnimationClip, type Object3D } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { describe, expect, it } from "vitest";
import {
  COMBAT_HUD_LINGER,
  FLICK_ANGLE,
  FlickDetector,
  TOUCH_COMBAT_LAYOUT,
  combatHud,
  dodgeClipTime,
  shoveReach,
  fellPlace,
  inFight,
  lockView,
  nextLockTarget,
  pickLockTarget,
  respawnLabel,
  rollWindow,
  strikeClipTime,
  swingWindows,
  type SwingWindow,
} from "./combat-view";
import { ClipLayer, combatClipsFrom } from "./hero-combat";
import { OpenWalker, SIM_HZ } from "./walker";

const ch = campaign.buildChapter1();
const cx = campaign.combatCtxOf(ch);
const ce = ch.encounters!;
const motor = ce.defs.findIndex((d) => d.id === "motor-pool-yard");

function run(w: OpenWalker, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) w.advance(1 / SIM_HZ + 1e-9);
}

/** The combat GLB parsed in node (its texture is left out: there's no image decoder here). */
async function loadCombatGlb(): Promise<{ scene: Object3D; animations: AnimationClip[] }> {
  const file = readFileSync(new URL("../../../public/models/yeti-combat.glb", import.meta.url));
  // GLTFLoader looks for `self` to pick its image loader (the texture then fails quietly: only the skeleton and the clips matter).
  const g = globalThis as { self?: unknown };
  g.self ??= globalThis;
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  const quiet = { error: console.error, warn: console.warn };
  console.error = () => {};
  console.warn = () => {};
  try {
    return await new Promise((resolve, reject) => loader.parse(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer, "", resolve, reject));
  } finally {
    console.error = quiet.error;
    console.warn = quiet.warn;
  }
}

/** Three bumps of hand speed (s, m/s) at 30 fps, the hand highest before each. */
function threeSwings(): { times: number[]; speeds: number[]; heights: number[] } {
  const times: number[] = [];
  const speeds: number[] = [];
  const heights: number[] = [];
  for (let f = 0; f <= 111; f += 1) {
    const t = f / 30;
    times.push(t);
    const bump = (at: number, width: number, peak: number) => peak * Math.exp(-(((t - at) / width) ** 2));
    speeds.push(0.2 + bump(0.7, 0.12, 5.3) + bump(1.35, 0.12, 6) + bump(2.27, 0.09, 5.6));
    heights.push(bump(0.45, 0.1, 0.3) + bump(1.1, 0.1, 0.4) + bump(2.02, 0.1, 0.56));
  }
  return { times, speeds, heights };
}

describe("open world combat: the clips", () => {
  it("finds three swings in a hand's speed, each start <= top <= contact < end, back to back", () => {
    const { times, speeds, heights } = threeSwings();
    const w = swingWindows(times, speeds, heights, 3);
    expect(w).toHaveLength(3);
    const contacts = w.map((s) => s.contact);
    expect(contacts[0]).toBeCloseTo(0.7, 1);
    expect(contacts[1]).toBeCloseTo(1.35, 1);
    expect(contacts[2]).toBeCloseTo(2.27, 1);
    for (const s of w) {
      expect(s.start).toBeLessThanOrEqual(s.top);
      expect(s.top).toBeLessThanOrEqual(s.contact);
      expect(s.contact).toBeLessThan(s.end);
    }
    expect(w[1]!.start).toBe(w[0]!.end);
    expect(w[2]!.start).toBe(w[1]!.end);
    // The third swing's wind-up top is where the hand was highest.
    expect(w[2]!.top).toBeCloseTo(2.02, 1);
  });

  it("finds the real combo's three swings and the roll's tuck in yeti-combat.glb, and pins their root motion", async () => {
    const gltf = await loadCombatGlb();
    const clips = combatClipsFrom(gltf.scene, gltf.animations);
    expect(clips).not.toBeNull();
    const { swings, rollWindow: roll, combo } = clips!;
    expect(swings).toHaveLength(3);
    // Sampled from the right hand: swings round 0.7 s, 1.4 s and 2.3 s of the 3.7 s clip.
    expect(swings[0]!.contact).toBeGreaterThan(0.55);
    expect(swings[0]!.contact).toBeLessThan(0.85);
    expect(swings[1]!.contact).toBeGreaterThan(1.2);
    expect(swings[1]!.contact).toBeLessThan(1.55);
    expect(swings[2]!.contact).toBeGreaterThan(2.1);
    expect(swings[2]!.contact).toBeLessThan(2.45);
    expect(swings[2]!.end).toBeLessThanOrEqual(combo.duration);
    expect(roll.start).toBeLessThan(roll.low);
    expect(roll.low).toBeLessThan(roll.end);
    // No root motion left: the hips' track holds still horizontally.
    const hips = combo.tracks.find((t) => t.name === "Hips.position")!;
    const xs = new Set<number>();
    for (let i = 0; i < hips.values.length; i += 3) xs.add(Math.round(hips.values[i]! * 1000) + Math.round(hips.values[i + 2]! * 1000) * 1e6);
    expect(xs.size).toBe(1);
  });

  it("lays a clip over a skeleton by weight and puts the bones back before the body's next update", async () => {
    const gltf = await loadCombatGlb();
    const clips = combatClipsFrom(gltf.scene, gltf.animations)!;
    const model = gltf.scene;
    const layer = new ClipLayer(model);
    const combo = layer.bind(clips.combo);
    expect(combo.channels.length).toBeGreaterThanOrEqual(24);
    expect(layer.bind(clips.combo)).toBe(combo);
    const hand = model.getObjectByName("RightHand")!;
    const arm = model.getObjectByName("RightArm")!;
    model.updateMatrixWorld(true);
    const before = hand.getWorldPosition(new Vector3());
    const rest = arm.quaternion.clone();
    layer.apply([{ clip: combo, time: clips.swings[0]!.contact, weight: 1 }]);
    model.updateMatrixWorld(true);
    expect(hand.getWorldPosition(new Vector3()).distanceTo(before)).toBeGreaterThan(0.05);
    layer.restore();
    expect(arm.quaternion.equals(rest)).toBe(true);
    // Weight 0 touches nothing.
    layer.apply([{ clip: combo, time: 1, weight: 0 }]);
    expect(arm.quaternion.equals(rest)).toBe(true);
  });

  it("puts a light's contact on the sim's hit frame and a heavy's held wind-up before it", () => {
    const w: SwingWindow = { start: 1.87, top: 2.02, contact: 2.27, end: 2.55 };
    const hit = cx.ticks.lightHit / SIM_HZ;
    const length = cx.ticks.light / SIM_HZ;
    expect(strikeClipTime(w, 0, hit, length, false)).toBe(w.start);
    expect(strikeClipTime(w, hit, hit, length, false)).toBeCloseTo(w.contact, 6);
    expect(strikeClipTime(w, length, hit, length, false)).toBe(w.end);
    let last = -1;
    for (let t = 0; t <= length; t += 0.01) {
      const at = strikeClipTime(w, t, hit, length, false);
      expect(at).toBeGreaterThanOrEqual(last);
      last = at;
    }
    const heavyHit = cx.ticks.heavyHit / SIM_HZ;
    const heavy = cx.ticks.heavy / SIM_HZ;
    expect(strikeClipTime(w, heavyHit * 0.7, heavyHit, heavy, true)).toBe(w.top);
    expect(strikeClipTime(w, heavyHit, heavyHit, heavy, true)).toBeCloseTo(w.contact, 6);
    expect(strikeClipTime(w, heavy, heavyHit, heavy, true)).toBe(w.end);
  });

  it("fits the roll to the sim's dodge: tucked and rolling over its move, up by its end", () => {
    const r = rollWindow([0, 0.5, 1, 1.3, 1.87], [0.53, 0.42, 0.33, 0.16, 0.49]);
    expect(r).toEqual({ start: 0, low: 1.3, end: 1.87 });
    const move = cx.ticks.dodgeMove / SIM_HZ;
    const length = cx.ticks.dodge / SIM_HZ;
    expect(dodgeClipTime(r, 0, move, length)).toBe(r.start);
    expect(dodgeClipTime(r, move, move, length)).toBeGreaterThan(r.low);
    expect(dodgeClipTime(r, length, move, length)).toBe(r.end);
  });
});

describe("open world combat: lock-on", () => {
  it("frames the target: faces it, looks up to a drone overhead and a little down at a sentry", () => {
    const feet = { x: 0, y: 0, z: 0 };
    const level = lockView(feet, { x: 0, z: 6 }, 0.9);
    // From the lens over the right shoulder (it sits right of you: -x looking north), a touch left of straight on.
    expect(level.yaw).toBeGreaterThan(0);
    expect(level.yaw).toBeLessThan(0.15);
    expect(lockView(feet, { x: 0, z: 2 }, 0.9).yaw).toBeCloseTo(0, 6);
    expect(level.pitch).toBeLessThan(0);
    expect(level.arm).toBeGreaterThan(0);
    const east = lockView(feet, { x: 6, z: 0 }, 0.9, Math.PI / 2);
    expect(east.yaw).toBeCloseTo(Math.PI / 2, 0);
    expect(east.shoulder).toBeGreaterThan(1);
    const drone = lockView(feet, { x: 0, z: 8 }, 6);
    expect(drone.pitch).toBeGreaterThan(0.2);
    expect(drone.pitch).toBeLessThanOrEqual(0.62);
  });

  it("switches on a flick, not a drift, and not twice in a row", () => {
    const f = new FlickDetector();
    const dt = 1 / 60;
    for (let i = 0; i < 120; i += 1) expect(f.push(0.008, dt)).toBe(0);
    f.reset();
    expect(f.push(FLICK_ANGLE * 1.4, dt)).toBe(1);
    expect(f.push(FLICK_ANGLE * 1.4, dt)).toBe(0);
    for (let i = 0; i < 30; i += 1) f.push(0, dt);
    expect(f.push(-FLICK_ANGLE * 1.4, dt)).toBe(-1);
    // The view put somewhere else at once isn't a flick.
    for (let i = 0; i < 30; i += 1) f.push(0, dt);
    expect(f.push(2.5, dt)).toBe(0);
  });

  it("hands the lock to the next engaged foe to the left or the right, and logs it", () => {
    const f0 = ce.spawns[ce.first[motor]!]!;
    const state = campaign.createWorldState(ch, { x: f0.x, z: f0.z - 12_000 });
    const b = state.player.body;
    const ids = [ce.first[motor]!, ce.first[motor]! + 1, ce.first[motor]! + 2];
    // Three sentries in a fight, 8 m ahead (north, +z): one straight on, one left (+x is the view's left at yaw 0), one right.
    const at = [
      { x: b.x, z: b.z + 8000 },
      { x: b.x + 5000, z: b.z + 7000 },
      { x: b.x - 5000, z: b.z + 7000 },
    ];
    ids.forEach((i, k) => {
      const f = state.foes[i]!;
      f.x = at[k]!.x;
      f.z = at[k]!.z;
      f.y = b.y;
      f.mode = "chase";
    });
    state.player.lock = ids[0]!;
    // The view looks north (yaw 0): its left is +x.
    expect(nextLockTarget(state, cx, 0, 1)).toBe(ids[1]);
    expect(nextLockTarget(state, cx, 0, -1)).toBe(ids[2]);
    state.player.lock = ids[1]!;
    expect(nextLockTarget(state, cx, 0, 1)).toBe(-1);
    // A foe walking home isn't in the fight.
    state.foes[ids[0]!]!.mode = "return";
    expect(nextLockTarget(state, cx, 0, -1)).toBe(ids[2]);
    const w = new OpenWalker(ch, 0, 0, state);
    expect(w.setLock(ids[2]!)).toBe(true);
    expect(w.state.player.lock).toBe(ids[2]);
    expect(w.log.at(-1)).toMatchObject({ kind: "lock", index: ids[2] });
    expect(w.setLock(ids[2]!)).toBe(false);
    // Locking on picks the foe nearest the middle of the view: straight on when looking north, the left one looking north-east-ish to +x.
    state.player.lock = -1;
    state.foes[ids[0]!]!.mode = "chase";
    expect(pickLockTarget(state, cx, 0)).toBe(ids[0]);
    expect(pickLockTarget(state, cx, Math.atan2(5, 7))).toBe(ids[1]);
    // Nothing within 70 degrees of the view (looking south): none.
    expect(pickLockTarget(state, cx, Math.PI)).toBe(-1);
  });

  it("sends the lock press and Rally, and a held attack becomes a heavy", () => {
    const f0 = ce.spawns[ce.first[motor]!]!;
    const state = campaign.createWorldState(ch, { x: f0.x, z: f0.z - 5000 });
    const i = ce.first[motor]!;
    const f = state.foes[i]!;
    f.mode = "chase";
    const w = new OpenWalker(ch, 0, 0, state);
    // Face the foe.
    w.state.player.body.yaw = (Math.round((Math.atan2(f.x - w.body.x, f.z - w.body.z) / (Math.PI * 2)) * 256) + 256) % 256;
    w.lock();
    run(w, 1);
    expect(w.state.player.lock).toBeGreaterThanOrEqual(0);
    w.rally();
    run(w, 1);
    expect(w.state.player.combat.action).toBe("rally");
    expect(w.state.player.combat.rallyCd).toBeGreaterThan(0);
    run(w, cx.ticks.rally + 2);
    // A held attack: no light on the press; a heavy once it's held long enough.
    w.attack();
    w.holdAttack(true);
    run(w, 2);
    expect(w.state.player.combat.action).toBe("idle");
    run(w, cx.ticks.heavyHold + 1);
    expect(w.state.player.combat.action).toBe("heavy");
    w.holdAttack(false);
    run(w, cx.ticks.heavy + 2);
    // A tap: a light.
    w.attack();
    run(w, 1);
    expect(w.state.player.combat.action).toBe("light");
  });
});

describe("open world combat: the HUD and a fall", () => {
  it("shows the combat block in a fight and for a few seconds after, with whole numbers", () => {
    const state = campaign.createWorldState(ch);
    const quiet = combatHud(state, cx, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY);
    expect(quiet).toMatchObject({ shown: false, stamina: 100, staminaLow: false, pressure: 0, rallyIn: 0, rallyShare: 1, shielded: false, drinking: -1 });
    expect(inFight(state, cx)).toBe(false);
    const c = state.player.combat;
    c.stamina = 47_600;
    c.pressure = 1_700;
    c.rallyCd = cx.ticks.rallyCooldown - 1;
    c.action = "flask";
    c.t = Math.round(cx.ticks.flask / 2);
    expect(inFight(state, cx)).toBe(true);
    const fight = combatHud(state, cx, 0, 0.1);
    expect(fight).toMatchObject({ shown: true, stamina: 47, staminaLow: true, pressure: 1.5, rallyIn: 11 });
    expect(fight.drinking).toBeCloseTo(0.5, 1);
    c.action = "idle";
    expect(combatHud(state, cx, COMBAT_HUD_LINGER - 0.1, 9).shown).toBe(true);
    expect(combatHud(state, cx, COMBAT_HUD_LINGER + 0.1, 9).shown).toBe(false);
    state.player.lock = 0;
    expect(inFight(state, cx)).toBe(true);
    state.player.dead = true;
    expect(inFight(state, cx)).toBe(false);
  });

  it("names the respawn: the beacon rested at last, or the crash site", () => {
    const state = campaign.createWorldState(ch);
    expect(fellPlace(ch, state)).toBe("the crash site");
    expect(respawnLabel(fellPlace(ch, state))).toBe("Respawn at the crash site");
    state.respawn = 1;
    const b = ch.objects.beacons[1]!;
    const name = ch.districts.find((d) => d.id === b.district)!.name;
    expect(fellPlace(ch, state)).toBe(name);
    expect(respawnLabel(name)).toBe(`Respawn at ${name}`);
  });

  it("respawns at the beacon with full health and flasks, the fight reset and the slow motion off", () => {
    const f0 = ce.spawns[ce.first[motor]!]!;
    const state = campaign.createWorldState(ch, { x: f0.x, z: f0.z - 5000 });
    const w = new OpenWalker(ch, 0, 0, state);
    w.state.player.hp = 0;
    w.state.player.dead = true;
    w.state.inventory.flasks = 0;
    w.timeScale = 0.3;
    w.respawn();
    expect(w.state.player.dead).toBe(false);
    expect(w.state.player.hp).toBe(ch.objects.rules.playerMaxHp);
    expect(w.state.inventory.flasks).toBe(w.state.inventory.maxFlasks);
    expect(w.timeScale).toBe(1);
    expect(w.log.some((e) => e.kind === "respawn")).toBe(true);
    const at = campaign.respawnSpot(ch, w.state);
    expect(w.body.x).toBe(at.x);
    expect(w.body.z).toBe(at.z);
  });

  it("slows the sim by timeScale", () => {
    const w = new OpenWalker(ch, ch.spawns.start.x / 1000, ch.spawns.start.z / 1000);
    w.timeScale = 0.25;
    let ran = 0;
    for (let i = 0; i < 60; i += 1) ran += w.advance(1 / 60);
    expect(ran).toBeGreaterThanOrEqual(14);
    expect(ran).toBeLessThanOrEqual(16);
  });

  it("lays the phone buttons round Attack as boxes 8 px apart or more, none past its right edge, at least 44 px", () => {
    const spots = [{ x: 0, y: 0, size: 88 }, ...Object.values(TOUCH_COMBAT_LAYOUT)];
    for (const s of spots) {
      expect(s.size).toBeGreaterThanOrEqual(44);
      // Attack sits 68 px from the screen's right edge: nothing goes further right than it.
      expect(s.x + s.size / 2).toBeLessThanOrEqual(44);
    }
    for (let i = 0; i < spots.length; i += 1) {
      for (let j = i + 1; j < spots.length; j += 1) {
        const a = spots[i]!;
        const b = spots[j]!;
        const apart = (a.size + b.size) / 2 + 8;
        expect(Math.abs(a.x - b.x) >= apart || Math.abs(a.y - b.y) >= apart).toBe(true);
      }
    }
  });
});

describe("the bare-handed shove (no staff yet)", () => {
  it("keeps the hands in, thrusts them out on the hit, and has them back in before the action ends", () => {
    const hit = 0.19;
    const length = 0.5;
    expect(shoveReach(0, hit, length)).toBe(0);
    expect(shoveReach(hit * 0.3, hit, length)).toBe(0);
    expect(shoveReach(hit * 0.75, hit, length)).toBeGreaterThan(0.2);
    expect(shoveReach(hit * 0.75, hit, length)).toBeLessThan(1);
    expect(shoveReach(hit, hit, length)).toBe(1);
    expect(shoveReach(hit + 0.05, hit, length)).toBe(1);
    expect(shoveReach(length * 0.95, hit, length)).toBe(0);
    let last = 1;
    for (let t = hit + 0.08; t <= length; t += 0.02) {
      const v = shoveReach(t, hit, length);
      expect(v).toBeLessThanOrEqual(last + 1e-9);
      last = v;
    }
  });
});
