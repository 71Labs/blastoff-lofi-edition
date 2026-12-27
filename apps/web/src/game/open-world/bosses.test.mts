import { campaign } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import {
  BOSS_DEAD_SECONDS,
  BOSS_EVENTS,
  BOSS_LOOK,
  HOIST_CARRY,
  HOIST_UP,
  SINK_SECONDS,
  bossBarModel,
  bossCue,
  bossEpithet,
  bossEventPlace,
  bossModeTicks,
  bossProgress,
  bossShake,
  containerDrop,
  containerSink,
  crusherPose,
  freshWardenPose,
  halfFlight,
  haulbackPose,
  isBigBoss,
  sameBar,
  sealShutter,
  stepTrail,
  victoryLines,
  victoryPace,
  wardenPose,
  type FrosttuskInput,
  type FrosttuskPose,
  type WardenInput,
} from "./boss-view";
import { freshSentryPose, type SentryPoseInput } from "./foes-view";
import { OpenWalker, SIM_HZ } from "./walker";

const ch = campaign.buildChapter1();
const bc = campaign.bossesCtxOf(ch)!;
const cx = campaign.combatCtxOf(ch);
const t = bc.t;

function run(w: OpenWalker, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) w.advance(1 / SIM_HZ + 1e-9);
}

function until(w: OpenWalker, cond: () => boolean, max = 1200): number {
  for (let k = 0; k < max; k += 1) {
    if (cond()) return k;
    run(w, 1);
  }
  return cond() ? max : -1;
}

/** A walker on the Rocket Dock's floor (the Frostwarden wakes), kept alive. */
function inDock(): OpenWalker {
  const state = campaign.createWorldState(ch, { x: 0, z: -321_000 });
  return new OpenWalker(ch, 0, 0, state);
}

const sIn = (over: Partial<SentryPoseInput>): SentryPoseInput => ({ mode: "idle", progress: 0, modeTime: 0, swing: 0, gait: 0, speed: 0, time: 0, seed: 0.3, deadTime: 0, ...over });
const wIn = (over: Partial<WardenInput>): WardenInput => ({ mode: "idle", move: "none", step: 0, phase: 1, progress: 0, modeTime: 0, time: 0, gait: 0, speed: 0, deadTime: 0, ...over });
const hIn = (over: Partial<FrosttuskInput>): FrosttuskInput => ({ mode: "chase", move: "none", progress: 0, time: 0, speed: 0, accel: 0, deadTime: 0, ...over });
const hp = (): FrosttuskPose => ({ hoist: 0, pitch: 0, roll: 0, heat: 0, lamp: 0, sag: 0, fade: 1 });

describe("open world bosses: sizes and progress", () => {
  it("frames the big ones by their chest and pulls the camera back for them", () => {
    for (const kind of campaign.FOE_KINDS) expect(BOSS_LOOK[kind].chest).toBeLessThan(BOSS_LOOK[kind].head);
    expect(isBigBoss("dockwarden") && isBigBoss("haulback")).toBe(true);
    expect(isBigBoss("crusher") || isBigBoss("sentry")).toBe(false);
    expect(BOSS_LOOK.dockwarden.chest).toBeGreaterThan(3.5);
    expect(BOSS_LOOK.haulback.arm).toBeGreaterThan(BOSS_LOOK.crusher.arm);
  });

  it("times each move's tell, its live part and the recovery by the move", () => {
    const kt = cx.foeTicks.dockwarden;
    expect(bossModeTicks("dockwarden", "tell", "sweep", 0, 1, t, kt)).toBe(t.sweepTell);
    expect(bossModeTicks("dockwarden", "tell", "sweep", 1, 2, t, kt)).toBe(t.followTell);
    expect(bossModeTicks("dockwarden", "tell", "charge", 0, 1, t, kt)).toBe(t.chargeTell);
    expect(bossModeTicks("dockwarden", "tell", "vents", 0, 1, t, kt)).toBe(t.ventTell);
    expect(bossModeTicks("dockwarden", "recover", "vents", 0, 2, t, kt)).toBe(t.recover2);
    expect(bossModeTicks("dockwarden", "transition", "none", 0, 2, t, kt)).toBe(t.transition);
    const hk = cx.foeTicks.haulback;
    expect(bossModeTicks("haulback", "tell", "drop", 0, 1, t, hk)).toBe(t.dropTell);
    expect(bossModeTicks("haulback", "recover", "overheat", 0, 1, t, hk)).toBe(t.overheat);
    expect(bossModeTicks("crusher", "tell", "charge", 0, 1, t, cx.foeTicks.crusher)).toBe(cx.foeTicks.crusher.tell);
    expect(bossProgress(t.ventTell, t.ventTell)).toBe(0);
    expect(bossProgress(0, t.ventTell)).toBe(1);
    expect(bossProgress(5, 0)).toBe(0);
  });
});

describe("open world bosses: a Bulwark's broken guard plate", () => {
  it("throws each half up and out, lands it, bounces it once and slides it to a stop", () => {
    const drop = 1.6;
    const start = halfFlight(0, drop);
    expect(start.y).toBeCloseTo(drop, 6);
    expect(start.down).toBe(false);
    // It rises before it falls, and lands within about a second.
    expect(halfFlight(0.2, drop).y).toBeGreaterThan(drop);
    expect(start.landAt).toBeGreaterThan(0.5);
    expect(start.landAt).toBeLessThan(1.2);
    const landed = halfFlight(start.landAt + 0.001, drop);
    expect(landed.down).toBe(true);
    expect(landed.tumble).toBeCloseTo(Math.PI / 2, 6);
    // The bounce lifts it off the ground, then it lies still.
    expect(halfFlight(start.landAt + 0.12, drop).y).toBeGreaterThan(0.05);
    expect(halfFlight(start.landAt + 0.8, drop).y).toBe(0);
    for (let t = 0; t < 2.5; t += 0.05) {
      expect(halfFlight(t, drop).y).toBeGreaterThanOrEqual(0);
      expect(halfFlight(t + 0.05, drop).travel).toBeGreaterThanOrEqual(halfFlight(t, drop).travel - 1e-9);
    }
    expect(halfFlight(2, drop).travel).toBeCloseTo(halfFlight(2.4, drop).travel, 9);
  });
});

describe("open world bosses: poses", () => {
  it("lowers the Bulwark's guard shoulder into its charge", () => {
    const rest = crusherPose(sIn({ mode: "chase" }), freshSentryPose());
    const tell = crusherPose(sIn({ mode: "tell", progress: 0.8 }), freshSentryPose());
    const active = crusherPose(sIn({ mode: "active", progress: 0.5, time: 1 }), freshSentryPose());
    expect(tell.spineYaw).toBeGreaterThan(0.5);
    expect(tell.rootDrop).toBeGreaterThan(rest.rootDrop + 0.1);
    expect(tell.spinePitch).toBeGreaterThan(0.4);
    expect(tell.shoulderR).toBeGreaterThan(0.3);
    expect(active.rootForward).toBeGreaterThan(0.1);
    expect(active.spineYaw).toBeCloseTo(tell.spineYaw, 1);
  });

  it("winds the Frostwarden's sweep back (the follow-up mirrored), raises the vents' fists, crouches for the charge", () => {
    const sweep = wardenPose(wIn({ mode: "tell", move: "sweep", progress: 0.9 }), freshWardenPose());
    expect(sweep.rollR).toBeLessThan(-1);
    expect(sweep.torsoYaw).toBeLessThan(-0.5);
    const follow = wardenPose(wIn({ mode: "tell", move: "sweep", step: 1, phase: 2, progress: 0.9 }), freshWardenPose());
    expect(follow.rollL).toBeGreaterThan(1);
    expect(follow.torsoYaw).toBeGreaterThan(0.5);
    const swung = wardenPose(wIn({ mode: "active", move: "sweep", progress: 1 }), freshWardenPose());
    expect(swung.rollR).toBeGreaterThan(0.5);
    expect(swung.torsoYaw).toBeGreaterThan(0.5);
    const vents = wardenPose(wIn({ mode: "tell", move: "vents", progress: 0.9 }), freshWardenPose());
    expect(vents.shoulderL).toBeLessThan(-2.5);
    const slam = wardenPose(wIn({ mode: "active", move: "vents", progress: 1 }), freshWardenPose());
    expect(slam.torsoPitch).toBeGreaterThan(0.5);
    const charge = wardenPose(wIn({ mode: "tell", move: "charge", progress: 0.9 }), freshWardenPose());
    expect(charge.rootDrop).toBeGreaterThan(0.4);
    expect(charge.lean).toBeGreaterThan(0.25);
    // Its core: low asleep, bright winding up, spent in the recovery.
    expect(wardenPose(wIn({ mode: "idle" }), freshWardenPose()).core).toBeLessThan(0.6);
    expect(vents.core).toBeGreaterThan(2);
    expect(wardenPose(wIn({ mode: "recover", progress: 0.5, move: "vents" }), freshWardenPose()).core).toBeLessThan(0.7);
  });

  it("shudders through the transition and falls, fading out by BOSS_DEAD_SECONDS", () => {
    const a = wardenPose(wIn({ mode: "transition", progress: 0.5, time: 1 }), freshWardenPose());
    const b = wardenPose(wIn({ mode: "transition", progress: 0.5, time: 1.013 }), freshWardenPose());
    expect(a.rollL).toBeGreaterThan(0.9);
    expect(a.torsoRoll).not.toBeCloseTo(b.torsoRoll, 3);
    expect(wardenPose(wIn({ mode: "dead", deadTime: 2 }), freshWardenPose()).fall).toBeGreaterThan(0.9);
    expect(wardenPose(wIn({ mode: "dead", deadTime: 2 }), freshWardenPose()).fade).toBe(1);
    expect(wardenPose(wIn({ mode: "dead", deadTime: BOSS_DEAD_SECONDS }), freshWardenPose()).fade).toBe(0);
  });

  it("hoists the Frosttusk's container for a drop, rears for the lane, glows and sags overheated", () => {
    expect(haulbackPose(hIn({}), hp()).hoist).toBeCloseTo(HOIST_CARRY, 1);
    expect(haulbackPose(hIn({ mode: "tell", move: "drop", progress: 0.7 }), hp()).hoist).toBeCloseTo(HOIST_UP, 1);
    expect(haulbackPose(hIn({ mode: "tell", move: "lane", progress: 0.6 }), hp()).pitch).toBeLessThan(-0.02);
    const hot = haulbackPose(hIn({ mode: "recover", move: "overheat", progress: 0.5 }), hp());
    expect(hot.heat).toBeGreaterThan(0.5);
    expect(hot.sag).toBeGreaterThan(0.1);
    expect(haulbackPose(hIn({ mode: "recover", move: "drop", progress: 0.5 }), hp()).heat).toBe(0);
    expect(haulbackPose(hIn({ mode: "dead", deadTime: BOSS_DEAD_SECONDS }), hp()).fade).toBe(0);
  });
});

describe("open world bosses: furniture", () => {
  it("hangs a container high over its circle and drops it in the tell's last quarter", () => {
    expect(containerDrop(0)).toBeGreaterThan(15);
    expect(containerDrop(0.7)).toBeGreaterThan(8);
    expect(containerDrop(1)).toBeCloseTo(0, 5);
    let last = Number.POSITIVE_INFINITY;
    for (let p = 0; p <= 1.0001; p += 0.05) {
      const h = containerDrop(p);
      expect(h).toBeLessThanOrEqual(last + 1e-9);
      last = h;
    }
  });

  it("sinks a container that's gone and fades it out", () => {
    expect(containerSink(0, 2.6)).toEqual({ drop: 0, fade: 1 });
    const end = containerSink(SINK_SECONDS, 2.6);
    expect(end.fade).toBe(0);
    expect(end.drop).toBeGreaterThan(2);
  });

  it("drops a seal's shutter fast with a bounce and rolls it up slowly", () => {
    expect(sealShutter(true, 0, 6.6)).toBeCloseTo(6.6, 5);
    expect(sealShutter(true, 0.45, 6.6)).toBeCloseTo(0, 5);
    expect(sealShutter(true, 0.57, 6.6)).toBeGreaterThan(0.1);
    expect(sealShutter(true, 2, 6.6)).toBe(0);
    expect(sealShutter(false, 0, 6.6)).toBe(0);
    expect(sealShutter(false, 0.7, 6.6)).toBeCloseTo(3.3, 1);
    expect(sealShutter(false, 1.4, 6.6)).toBeCloseTo(6.6, 5);
  });
});

describe("open world bosses: the HUD", () => {
  const view = (over: Partial<campaign.BossView>): campaign.BossView => ({ id: "x", kind: "dockwarden", name: "The Frostwarden", foe: 3, hp: 900, maxHp: 1200, phase: 1, mode: "chase", move: "none", timer: 0, arena: null, armour: 3, exposed: false, guardBroken: false, sealed: true, fighting: true, ...over });

  it("models the bar: name, phases, the armour sliver while the relay feed holds, the tags", () => {
    const b = bossBarModel(view({}), 3);
    expect(b).toMatchObject({ name: "The Frostwarden", phases: 2, phase: 1, armour: 3, armourMax: 3, tag: null, down: false });
    expect(bossBarModel(view({ armour: 0 }), 3).armourMax).toBe(0);
    expect(bossBarModel(view({ mode: "transition", phase: 2 }), 3).tag).toBe("Venting");
    expect(bossBarModel(view({ kind: "haulback", name: "Frosttusk", exposed: true, armour: 0 }), 3)).toMatchObject({ phases: 1, tag: "Overheated", armourMax: 0 });
    expect(bossBarModel(view({ kind: "crusher", name: "Blast Gate guard", guardBroken: true, armour: 0 }), 3)).toMatchObject({ name: "Bulwark", tag: "Guard broken" });
    expect(bossBarModel(view({ hp: 0, mode: "dead" }), 3).down).toBe(true);
    expect(sameBar(b, { ...b })).toBe(true);
    expect(sameBar(b, { ...b, hp: 899 })).toBe(false);
    expect(sameBar(null, null)).toBe(true);
  });

  it("holds the damage trail a moment after a hit, then drains it to the bar; healing jumps it", () => {
    expect(stepTrail(0.8, 0.6, 0.1, 0.016)).toBe(0.8);
    const drained = stepTrail(0.8, 0.6, 0.6, 0.1);
    expect(drained).toBeLessThan(0.8);
    expect(drained).toBeGreaterThanOrEqual(0.6);
    expect(stepTrail(0.61, 0.6, 1, 0.1)).toBe(0.6);
    expect(stepTrail(0.5, 0.7, 0, 0.016)).toBe(0.7);
  });

  it("names the epithets and the victory's lines", () => {
    expect(bossEpithet("dockwarden")).toBe("King of the Deep Freeze");
    expect(bossEpithet("haulback").length).toBeGreaterThan(5);
    expect(victoryLines([campaign.CH1_BOSS_FLAGS.dockwarden, campaign.CH1_BOSS_FLAGS.title], 150)).toEqual(["+150 scrap", "The gantry’s lift has power", "Title earned · Unplugged"]);
    expect(victoryLines([], 0)).toEqual([]);
  });

  it("slows the sim when a boss falls, then comes back to full speed", () => {
    expect(victoryPace(-1)).toBe(1);
    expect(victoryPace(0.2)).toBeLessThan(0.4);
    expect(victoryPace(5)).toBe(1);
  });

  it("gives every boss event a cue; an immune hit is a low, dull clank; landings shake by distance", () => {
    for (const kind of BOSS_EVENTS) expect(bossCue({ kind, index: 0 })).not.toBeNull();
    const clank = bossCue({ kind: "boss-immune", index: 0 })!;
    expect(clank.rate).toBeLessThan(0.7);
    expect(clank.volume).toBeLessThan(0.7);
    expect(bossShake({ kind: "container-land", index: 0 }, 3)).toBeGreaterThan(bossShake({ kind: "container-land", index: 0 }, 20));
    expect(bossShake({ kind: "container-land", index: 0 }, 60)).toBe(0);
    expect(bossShake({ kind: "foe-hit", index: 0 }, 1)).toBe(0);
  });
});

describe("open world bosses: on the sim", () => {
  it("wakes the Frostwarden, seals the dock, shows its bar, and puts its events in place", () => {
    const w = inDock();
    const k = w.state.bosses.findIndex((r) => r.kind === "dockwarden");
    const r = w.state.bosses[k]!;
    let start = -1;
    expect(
      until(w, () => {
        const e = w.log.find((x) => x.kind === "boss-start");
        if (e) start = e.index;
        return start >= 0;
      }),
    ).toBeGreaterThanOrEqual(0);
    expect(start).toBe(r.foe);
    expect(r.sealed).toBe(true);
    expect(w.log.some((e) => e.kind === "seal-close")).toBe(true);
    const bar = campaign.bossBar(ch, w.state)!;
    const model = bossBarModel(bar, ch.bosses.rules.armourPips);
    expect(model).toMatchObject({ name: "The Frostwarden", phases: 2, armour: 3, armourMax: 3 });
    const f = w.state.foes[r.foe]!;
    const place = bossEventPlace(ch, w.state, { kind: "boss-start", index: r.foe })!;
    expect(place.x).toBeCloseTo(f.x / 1000, 5);
    expect(bossEventPlace(ch, w.state, { kind: "foe-hit", index: r.foe })).toBeNull();
  });

  it("places a container's landing on its drop site", () => {
    const k = ch.bosses.arenas.findIndex((a) => a.sites.length > 0);
    const a = ch.bosses.arenas[k]!;
    const state = campaign.createWorldState(ch, { x: 56_000, z: 245_000 });
    const r = state.bosses.find((b) => b.arena === k)!;
    const place = bossEventPlace(ch, state, { kind: "container-land", index: r.foe, target: 2 })!;
    expect(place).toEqual({ x: a.sites[2]!.x / 1000, y: a.sites[2]!.y / 1000, z: a.sites[2]!.z / 1000 });
  });
});
