/**
 * Unit tests for the driven character's animation logic (anim-logic.ts):
 * the aim stance, the jump phases and the fire gesture. Run with every web-side test (see
 * session/__tests__/vitest.config.mjs):
 *
 *   cd packages/game-core && pnpm exec vitest run \
 *     --config ../../apps/web/src/game/session/__tests__/vitest.config.mjs stance
 */
import { describe, expect, it } from "vitest";
import { wrapAngle } from "../world/coords";
import {
  aimTwist,
  airPhase,
  chooseBasePose,
  combatStance,
  fadeFor,
  fireKick,
  poseTimeScale,
  type PoseInput,
  type Stance,
} from "./anim-logic";
import { AIR_HEIGHT, BACKPEDAL_ENTER, BACKPEDAL_EXIT, FIRE_KICK_ATTACK, FIRE_KICK_SECONDS, TIME_SCALES, TWIST_MAX } from "./tuning";

const DEG = Math.PI / 180;
const RUN = 8.4;
const stance = (): Stance => ({ bodyYaw: 0, twist: 0, reverse: false });

describe("combatStance", () => {
  it("turns the whole body to the aim while standing", () => {
    const s = combatStance(0.3, 2, 0, true, stance());
    expect(s.bodyYaw).toBeCloseTo(2);
    expect(s.twist).toBe(0);
    expect(s.reverse).toBe(false);
  });

  it("runs straight at the aim with no twist", () => {
    const s = combatStance(1, 1, RUN, false, stance());
    expect(s.bodyYaw).toBeCloseTo(1);
    expect(s.twist).toBeCloseTo(0);
    expect(s.reverse).toBe(false);
  });

  it("strafes: the legs follow the run, the chest twists to the aim and the body takes the rest", () => {
    const aim = Math.PI;
    const move = Math.PI - 90 * DEG; // running to the right of the aim
    const s = combatStance(move, aim, RUN, false, stance());
    expect(s.reverse).toBe(false);
    expect(s.twist).toBeCloseTo(TWIST_MAX);
    expect(wrapAngle(s.bodyYaw - move)).toBeCloseTo(90 * DEG - TWIST_MAX);
  });

  it("back-pedals away from the aim: faces it and runs backwards", () => {
    const s = combatStance(0, Math.PI, RUN, false, stance());
    expect(s.reverse).toBe(true);
    expect(Math.abs(wrapAngle(s.bodyYaw - Math.PI))).toBeLessThan(1e-9);
    expect(s.twist).toBeCloseTo(0);
  });

  it("switches to back-pedalling with hysteresis", () => {
    const between = (BACKPEDAL_ENTER + BACKPEDAL_EXIT) / 2;
    expect(combatStance(0, between, RUN, false, stance()).reverse).toBe(false);
    expect(combatStance(0, between, RUN, true, stance()).reverse).toBe(true);
    expect(combatStance(0, BACKPEDAL_EXIT - 5 * DEG, RUN, true, stance()).reverse).toBe(false);
    expect(combatStance(0, BACKPEDAL_ENTER + 5 * DEG, RUN, false, stance()).reverse).toBe(true);
  });

  it("always keeps the chest on the aim, with the twist in range", () => {
    for (let m = -180; m <= 180; m += 15) {
      for (let a = -180; a <= 180; a += 20) {
        for (const was of [false, true]) {
          const s = combatStance(m * DEG, a * DEG, RUN, was, stance());
          expect(Math.abs(wrapAngle(s.bodyYaw + s.twist - a * DEG))).toBeLessThan(1e-9);
          expect(Math.abs(s.twist)).toBeLessThanOrEqual(TWIST_MAX + 1e-12);
          // The legs never run more than 90 degrees off their own heading (forwards or backwards).
          const legs = s.reverse ? wrapAngle(m * DEG + Math.PI) : m * DEG;
          expect(Math.abs(wrapAngle(s.bodyYaw - legs))).toBeLessThanOrEqual(Math.PI / 2 + 1e-9);
        }
      }
    }
  });

  it("twists the drawn body the rest of the way, within the limit", () => {
    expect(aimTwist(0, 0.4)).toBeCloseTo(0.4);
    expect(aimTwist(0, 2)).toBeCloseTo(TWIST_MAX);
    expect(aimTwist(3, -3)).toBeCloseTo(wrapAngle(-6));
  });
});

describe("jump poses", () => {
  it("rises, holds its phase between sim ticks, then falls", () => {
    expect(airPhase(0, 0)).toBeNull();
    expect(airPhase(AIR_HEIGHT, 0)).toBeNull();
    expect(airPhase(0.2, 0)).toBe("rise");
    expect(airPhase(0.2, 0.2, "rise")).toBe("rise");
    expect(airPhase(0.5, 0.2, "rise")).toBe("rise");
    expect(airPhase(0.4, 0.5, "rise")).toBe("fall");
    expect(airPhase(0.4, 0.4, "fall")).toBe("fall");
    expect(airPhase(0.02, 0.4, "fall")).toBeNull();
  });

  const base: PoseInput = { motion: "run", carrying: 0, stunned: false, knocked: false, recovering: false, recoveringFor: 0, finished: false };

  it("plays the jump over running and carrying, under a stun or a knockdown", () => {
    expect(chooseBasePose({ ...base, air: "rise" })).toBe("jumpRise");
    expect(chooseBasePose({ ...base, carrying: 2, air: "fall" })).toBe("jumpFall");
    expect(chooseBasePose({ ...base, air: null })).toBe("run");
    expect(chooseBasePose({ ...base, air: "rise", stunned: true })).toBe("hit");
    expect(chooseBasePose({ ...base, air: "fall", knocked: true })).toBe("fall");
    expect(chooseBasePose({ ...base, motion: "victory", air: "rise", finished: true })).toBe("victory");
  });

  it("fits the take-off to the jump and cuts in fast", () => {
    expect(poseTimeScale("jumpRise", RUN)).toBe(TIME_SCALES.jumpRise);
    expect(poseTimeScale("jumpFall", RUN)).toBe(TIME_SCALES.jumpFall);
    expect(fadeFor("run", "jumpRise")).toBeLessThan(fadeFor("run", "idle"));
    expect(fadeFor("jumpFall", "run")).toBeLessThan(fadeFor("idle", "run"));
  });
});

describe("fireKick", () => {
  it("snaps up, then eases back to rest", () => {
    expect(fireKick(-0.01)).toBe(0);
    expect(fireKick(0)).toBe(0);
    expect(fireKick(FIRE_KICK_ATTACK)).toBeCloseTo(1);
    expect(fireKick(FIRE_KICK_SECONDS)).toBe(0);
    expect(fireKick(1)).toBe(0);
    let last = 1;
    for (let t = FIRE_KICK_ATTACK; t < FIRE_KICK_SECONDS; t += 0.01) {
      const k = fireKick(t);
      expect(k).toBeLessThanOrEqual(last + 1e-12);
      last = k;
    }
  });
});
