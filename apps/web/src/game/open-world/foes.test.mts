import { campaign } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import {
  ALERT_SECONDS,
  DEAD_FALL,
  DEAD_SECONDS,
  alertGlyph,
  campTitles,
  droneAttitude,
  droneFallHeight,
  foeCue,
  foeEventPlace,
  freshSentryPose,
  FINISHER_HITSTOP,
  PIPS_AFTER_HIT,
  PIPS_HURT_NEAR,
  hitstopFor,
  hpPips,
  isFinisher,
  kickFor,
  modeProgress,
  pipsShown,
  sentryPose,
  showsPips,
  type DroneInput,
  type SentryPoseInput,
} from "./foes-view";
import { eventToast } from "./objects-view";
import { facingOf } from "./traversal-view";
import { MAX_VIEW_HOLD, OpenWalker, SIM_HZ, foeYaw } from "./walker";

const ch = campaign.buildChapter1();
const cx = campaign.combatCtxOf(ch);
const ce = ch.encounters!;
const beach = ce.defs.findIndex((d) => d.id === "crash-beach-boardwalk");
const motor = ce.defs.findIndex((d) => d.id === "motor-pool-yard");

function run(w: OpenWalker, ticks: number): void {
  for (let i = 0; i < ticks; i += 1) w.advance(1 / SIM_HZ + 1e-9);
}

/** A walker `back` m west of an encounter's first foe (in its sight), the rest of the island as fresh. */
function nearCamp(e: number, back = 9): OpenWalker {
  const f = ce.spawns[ce.first[e]!]!;
  const state = campaign.createWorldState(ch, { x: f.x - back * 1000, z: f.z });
  return new OpenWalker(ch, 0, 0, state);
}

/** Runs until `cond` holds (at most `max` ticks); returns the ticks it took, -1 if never. */
function until(w: OpenWalker, cond: () => boolean, max = 1200): number {
  for (let t = 0; t < max; t += 1) {
    if (cond()) return t;
    run(w, 1);
  }
  return cond() ? max : -1;
}

const input = (over: Partial<SentryPoseInput>): SentryPoseInput => ({ mode: "idle", progress: 0, modeTime: 0, swing: 0, gait: 0, speed: 0, time: 0, seed: 0.3, deadTime: 0, ...over });

describe("open world foes: drawn between ticks", () => {
  it("interpolates each foe between its last two ticks, and snaps one put somewhere at once", () => {
    const w = nearCamp(beach);
    const i = ce.first[beach]!;
    expect(until(w, () => w.state.foes[i]!.mode === "chase" && w.foePrev[i * 4] !== w.foeCurr[i * 4])).toBeGreaterThanOrEqual(0);
    w.alpha = 0.5;
    const pose = w.foeDrawn(i, { x: 0, y: 0, z: 0, yaw: 0 });
    expect(pose.x).toBeCloseTo((w.foePrev[i * 4]! + w.foeCurr[i * 4]!) / 2, 9);
    // Put home in one go: drawn there, not glided.
    const f = w.state.foes[i]!;
    f.x += 30_000;
    run(w, 1);
    w.alpha = 0.3;
    expect(w.foeDrawn(i, pose).x).toBeCloseTo(f.x / 1000, 6);
  });

  it("turns a foe's aim steps the way the hero's facing turns", () => {
    for (const s of [0, 17, 64, 100, 128, 200, 255]) {
      const a = foeYaw(s);
      const b = facingOf(s);
      expect(Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)))).toBeLessThan(1e-3);
    }
  });

  it("holds the drawn feet through a hitstop while the sim runs on, then lets go", () => {
    const w = new OpenWalker(ch, ch.spawns.start.x / 1000, ch.spawns.start.z / 1000);
    run(w, 3);
    w.setInput(0, w.rules.stickMax, true);
    run(w, 10);
    const before = w.drawn({ x: 0, y: 0, z: 0 });
    w.holdView(1);
    expect(w.viewHold).toBe(MAX_VIEW_HOLD);
    const tick = w.state.tick;
    run(w, 3);
    expect(w.state.tick).toBe(tick + 3);
    expect(w.viewHeld).toBe(true);
    expect(w.drawn({ x: 0, y: 0, z: 0 })).toEqual(before);
    run(w, 3);
    expect(w.viewHeld).toBe(false);
    expect(w.drawn({ x: 0, y: 0, z: 0 }).z).not.toBeCloseTo(before.z, 3);
  });
});

describe("open world foes: poses", () => {
  it("winds a sentry's clamp up and back over its tell, the free arm pointing, then slams it down", () => {
    const out = freshSentryPose();
    const early = { ...sentryPose(input({ mode: "tell", progress: 0.1 }), out) };
    const top = { ...sentryPose(input({ mode: "tell", progress: 0.85 }), out) };
    expect(top.shoulderR).toBeLessThan(-3);
    expect(top.shoulderR).toBeLessThan(early.shoulderR);
    expect(top.shoulderL).toBeLessThan(-1.2);
    expect(top.visor).toBeGreaterThan(early.visor);
    const swing = { ...sentryPose(input({ mode: "active", progress: 1 }), out) };
    expect(swing.shoulderR).toBeGreaterThan(0);
    expect(swing.rootForward).toBeGreaterThan(0.3);
    // The combo's second swing is a sweep: wide to the side, then across.
    const sweep = { ...sentryPose(input({ mode: "tell", progress: 0.85, swing: 1 }), out) };
    expect(sweep.rollR).toBeLessThan(-1);
    expect(sentryPose(input({ mode: "active", progress: 1, swing: 1 }), out).spineYaw).toBeGreaterThan(0.5);
  });

  it("slumps in its recovery, reels in a stagger, looks up when alerted, and walks its patrol", () => {
    const out = freshSentryPose();
    const slump = sentryPose(input({ mode: "recover", progress: 0.4 }), out);
    expect(slump.spinePitch).toBeGreaterThan(0.5);
    expect(slump.visor).toBeLessThan(0.6);
    const reel = { ...sentryPose(input({ mode: "stagger", progress: 0.3 }), out) };
    expect(reel.spinePitch).toBeLessThan(-0.3);
    expect(reel.rootForward).toBeLessThan(-0.2);
    expect(sentryPose(input({ mode: "alert", modeTime: 0.11 }), out).spinePitch).toBeLessThan(0);
    const a = { ...sentryPose(input({ mode: "patrol", speed: 1.8, gait: Math.PI / 2 }), out) };
    const b = { ...sentryPose(input({ mode: "patrol", speed: 1.8, gait: -Math.PI / 2 }), out) };
    expect(Math.sign(a.hipL)).toBe(-Math.sign(b.hipL));
    expect(Math.abs(a.hipL)).toBeGreaterThan(0.3);
  });

  it("falls over backwards when it dies, lies a moment, then fades out", () => {
    const out = freshSentryPose();
    expect(sentryPose(input({ mode: "dead", deadTime: 0 }), out).rootPitch).toBeCloseTo(0, 6);
    expect(sentryPose(input({ mode: "dead", deadTime: DEAD_FALL }), out).rootPitch).toBeCloseTo(-Math.PI / 2, 3);
    expect(sentryPose(input({ mode: "dead", deadTime: DEAD_FALL + 0.3 }), out).fade).toBe(1);
    expect(sentryPose(input({ mode: "dead", deadTime: DEAD_SECONDS }), out).fade).toBeCloseTo(0, 9);
  });

  it("dips a drone nose down with its eye dim, charges its eye over a tell, and drops a dead one to the floor", () => {
    const inp: DroneInput = { mode: "tell", progress: 0.9, time: 1, seed: 0.2, forward: 0, left: 0, deadTime: 0 };
    const at = { bob: 0, pitch: 0, roll: 0, spin: 0, eye: 0, fade: 1 };
    expect(droneAttitude(inp, at).eye).toBeGreaterThan(3);
    const dip = { ...droneAttitude({ ...inp, mode: "recover", progress: 0.2 }, at) };
    expect(dip.pitch).toBeGreaterThan(0.2);
    expect(dip.eye).toBeLessThan(0.5);
    // Banks into a slide and noses into its flight.
    const fly = droneAttitude({ ...inp, mode: "chase", forward: 4, left: 3 }, at);
    expect(fly.pitch).toBeGreaterThan(0);
    expect(fly.roll).toBeLessThan(0);
    expect(droneFallHeight(1.5, 0)).toBeCloseTo(1.5, 6);
    expect(droneFallHeight(1.5, 2)).toBe(0);
  });
});

describe("open world foes: over them and what they say", () => {
  it("shows hp pips only over a foe in a fight, and the alert glyph for a moment", () => {
    const w = nearCamp(beach, 30);
    const i = ce.first[beach]!;
    expect(w.state.foes.every((f) => !showsPips(f))).toBe(true);
    expect(hpPips(60, 60)).toEqual({ n: 6, lit: 6 });
    expect(hpPips(3, 60)).toEqual({ n: 6, lit: 1 });
    expect(hpPips(0, 50)).toEqual({ n: 5, lit: 0 });
    const near = nearCamp(beach, 9);
    expect(until(near, () => near.state.foes[i]!.mode === "alert")).toBeGreaterThanOrEqual(0);
    expect(showsPips(near.state.foes[i]!)).toBe(true);
    expect(alertGlyph(0.2)!.alpha).toBe(1);
    expect(alertGlyph(0.05)!.scale).toBeLessThan(alertGlyph(0.12)!.scale);
    expect(alertGlyph(ALERT_SECONDS + 0.01)).toBeNull();
  });

  it("keeps a fight's pips to the foe you're on, the ones you just hit and the hurt ones near you; never a Bulwark", () => {
    const near = nearCamp(beach, 9);
    const i = ce.first[beach]!;
    expect(until(near, () => near.state.foes[i]!.mode === "alert")).toBeGreaterThanOrEqual(0);
    const f = near.state.foes[i]!;
    // Engaged at full health, not hit, not locked: no pips, however near.
    expect(pipsShown(f, false, 99, 2)).toBe(false);
    expect(pipsShown(f, true, 99, 30)).toBe(true);
    expect(pipsShown(f, false, PIPS_AFTER_HIT - 0.1, 30)).toBe(true);
    const hurt = { ...f, hp: f.maxHp - 10 };
    expect(pipsShown(hurt, false, 99, PIPS_HURT_NEAR)).toBe(true);
    expect(pipsShown(hurt, false, 99, PIPS_HURT_NEAR + 1)).toBe(false);
    expect(pipsShown({ ...f, kind: "crusher" }, true, 0, 1)).toBe(false);
    // A dormant foe never.
    const far = nearCamp(beach, 30);
    expect(pipsShown(far.state.foes[i]!, true, 0, 1)).toBe(false);
  });

  it("tells, swings and fills a sentry's arc over 0.8 s; a drone's bolt lands on its circle", () => {
    const w = nearCamp(beach, 9);
    const i = ce.first[beach]!;
    const f = () => w.state.foes[i]!;
    expect(until(w, () => f().mode === "tell" && f().swing === 0)).toBeGreaterThanOrEqual(0);
    expect(modeProgress(f(), cx.foeTicks)).toBeLessThan(0.05);
    const vol = campaign.foeVolume(cx, w.state, i)!;
    expect(vol.shape).toBe("arc");
    expect(vol.live).toBe(false);
    run(w, 24);
    expect(modeProgress(f(), cx.foeTicks)).toBeCloseTo(0.5, 1);
    expect(until(w, () => f().mode === "active", 40)).toBeGreaterThan(0);
    expect(campaign.foeVolume(cx, w.state, i)!.live).toBe(true);
    expect(w.log.some((e) => e.kind === "foe-tell")).toBe(true);
    expect(w.log.some((e) => e.kind === "foe-swing")).toBe(true);
    const tell = w.log.find((e) => e.kind === "foe-tell")!;
    expect(foeEventPlace(w.state, tell)).not.toBeNull();
    expect(foeCue(tell, 3)).not.toBeNull();

    const m = nearCamp(motor, 12);
    const d = ce.first[motor]! + 3;
    expect(m.state.foes[d]!.kind).toBe("drone");
    // Kept alive, the yard's drone fires at you sooner or later.
    const fired = until(m, () => {
      m.state.player.hp = 100;
      return m.log.some((e) => e.kind === "bolt");
    }, 1800);
    expect(fired).toBeGreaterThan(0);
    const bolt = m.log.find((e) => e.kind === "bolt")!;
    const at = foeEventPlace(m.state, bolt)!;
    const shooter = m.state.foes[bolt.index]!;
    expect(at.x).toBeCloseTo(shooter.boltX / 1000, 6);
  });

  it("holds the view 40-60 ms for a heavy hit and a perfect dodge, kicks harder near, and toasts a cleared camp", () => {
    const hit: campaign.WorldEvent = { kind: "foe-hit", index: 0, amount: 65 };
    expect(hitstopFor(hit, true)).toBeGreaterThanOrEqual(0.04);
    expect(hitstopFor(hit, true)).toBeLessThanOrEqual(0.06);
    expect(hitstopFor(hit, false)).toBe(0);
    // A combo's finishing light gets a shorter one, and a harder kick than a plain light.
    expect(hitstopFor(hit, false, true)).toBe(FINISHER_HITSTOP);
    expect(FINISHER_HITSTOP).toBeGreaterThan(0.02);
    expect(FINISHER_HITSTOP).toBeLessThan(hitstopFor(hit, true));
    expect(kickFor(hit, false, 2, true)).toBeGreaterThan(kickFor(hit, false, 2));
    expect(isFinisher(cx.rules.lightDamage, cx.rules)).toBe(false);
    expect(isFinisher(cx.rules.lightDamage + cx.rules.comboStepDamage, cx.rules)).toBe(false);
    expect(isFinisher(cx.rules.lightDamage + 2 * cx.rules.comboStepDamage, cx.rules)).toBe(true);
    expect(hitstopFor({ kind: "perfect-dodge", index: 0 }, false)).toBeGreaterThanOrEqual(0.04);
    expect(kickFor(hit, true, 2)).toBeGreaterThan(kickFor(hit, true, 10));
    expect(kickFor(hit, true, 30)).toBe(0);
    expect(kickFor(hit, true, 2)).toBeGreaterThan(kickFor(hit, false, 2));
    const titles = campTitles(ch);
    const cleared: campaign.WorldEvent = { kind: "encounter-cleared", index: motor, id: "motor-pool-yard", amount: 50 };
    expect(eventToast(cleared, { totalFragments: 24, totalCaches: 8 }, titles)).toBe("Motor Pool fuel yard cleared · +50 scrap");
    expect(foeCue(cleared)).not.toBeNull();
  });

  it("clears the boardwalk camp with heavies: both fall, the camp's cleared once with its reward", () => {
    const w = nearCamp(beach, 9);
    const a = ce.first[beach]!;
    const before = w.state.inventory.scrap;
    // Keep swinging the plasma at whatever's near (heavies fell a sentry in one), kept alive.
    for (let t = 0; t < 60 * 30 && w.state.encounters[beach]!.phase !== "cleared"; t += 1) {
      w.state.player.hp = 100;
      if (t % 60 === 0) w.heavy();
      run(w, 1);
    }
    expect(w.state.encounters[beach]!.phase).toBe("cleared");
    expect(w.state.foes[a]!.mode).toBe("dead");
    expect(w.state.inventory.scrap).toBe(before + ce.defs[beach]!.reward);
    expect(w.log.filter((e) => e.kind === "encounter-cleared").length).toBe(1);
    expect(w.log.some((e) => e.kind === "foe-down")).toBe(true);
  });
});
