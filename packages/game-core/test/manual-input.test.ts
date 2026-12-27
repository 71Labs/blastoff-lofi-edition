/**
 * Manual control's foundation: the manual rules, the ManualInput type and button/order bits,
 * the integer aim table and the manual match state (createMatch, applyInput).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { strategyForRoles } from "../src/crews";
import {
  AIM_SCALE,
  AIM_STEPS,
  AIM_VECTORS,
  BUTTON,
  BUTTONS_MAX,
  ORDER_MASK,
  aimStepFromYaw,
  aimYaw,
  clampInput,
  isManualInput,
  orderOf,
  withOrder,
  type ManualInput,
} from "../src/input";
import { kitsForRoles } from "../src/kits";
import { applyInput, createMatch, issueCommand, runMatch, step, type MatchConfig } from "../src/match";
import { MANUAL_RULES } from "../src/rules";
import { fnv1aHex } from "../src/strategy";

const IDLE: ManualInput = { moveX: 0, moveZ: 0, aim: 64, buttons: 0 };

/* -------------------------------------------------------------- manual rules */

describe("the manual rules", () => {
  it("are whole numbers, with a dash under the teleport limit and a cone under a quarter turn", () => {
    const { stamina, ...dials } = MANUAL_RULES;
    for (const value of [...Object.values(dials), ...Object.values(stamina)]) expect(Number.isInteger(value) && value > 0).toBe(true);
    expect(MANUAL_RULES.dashPermille).toBeLessThanOrEqual(1900);
    expect(MANUAL_RULES.pulseConeSteps).toBeLessThan(AIM_STEPS / 4);
  });

  it("jumps about 0.8 m and lands after about half a second (integer vy and gravity)", () => {
    const { jumpVelocityMilli: v0, gravityMilli: g } = MANUAL_RULES;
    // Either integration order (move then gravity, or gravity then move) stays in the band.
    for (const moveFirst of [true, false]) {
      let y = 0;
      let vy = v0;
      let peak = 0;
      let airtime = 0;
      do {
        if (moveFirst) {
          y += vy;
          vy -= g;
        } else {
          vy -= g;
          y += vy;
        }
        peak = Math.max(peak, y);
        airtime += 1;
      } while (y > 0);
      expect(peak).toBeGreaterThanOrEqual(650);
      expect(peak).toBeLessThanOrEqual(950);
      expect(airtime).toBeGreaterThanOrEqual(14);
      expect(airtime).toBeLessThanOrEqual(16);
    }
  });
});

/* ---------------------------------------------------------------- input bits */

describe("ManualInput and the button bits", () => {
  it("keeps every button below the order bits, in 7 bits", () => {
    const bits = Object.values(BUTTON);
    expect(bits).toEqual([1, 2, 4, 8, 16]);
    expect(bits.reduce((all, bit) => all | bit, 0) & ORDER_MASK).toBe(0);
    expect(ORDER_MASK).toBe(0b0110_0000);
    expect(BUTTONS_MAX).toBe(0x7f);
  });

  it("folds an order into bits 5-6 and reads it back, keeping the other buttons", () => {
    expect(orderOf(0)).toBeNull();
    expect(orderOf(BUTTONS_MAX & ~ORDER_MASK)).toBeNull();
    const held = BUTTON.fire | BUTTON.sprint | BUTTON.switch;
    for (const [order, code] of [["rush", 1], ["regroup", 2], ["defend", 3]] as const) {
      const buttons = withOrder(held, order);
      expect(buttons).toBe(held | (code << 5));
      expect(orderOf(buttons)).toBe(order);
      expect(buttons & ~ORDER_MASK).toBe(held);
      expect(withOrder(buttons, null)).toBe(held);
      expect(isManualInput({ ...IDLE, buttons })).toBe(true);
    }
    // Changing one order to another replaces it.
    expect(orderOf(withOrder(withOrder(0, "defend"), "rush"))).toBe("rush");
    expect(withOrder(0xff, null)).toBe(0x7f & ~ORDER_MASK);
  });

  it("validates and clamps inputs", () => {
    expect(isManualInput(IDLE)).toBe(true);
    expect(isManualInput({ moveX: -127, moveZ: 127, aim: 255, buttons: 127 })).toBe(true);
    for (const bad of [
      null,
      undefined,
      7,
      {},
      { ...IDLE, moveX: -128 },
      { ...IDLE, moveZ: 128 },
      { ...IDLE, aim: 256 },
      { ...IDLE, aim: -1 },
      { ...IDLE, buttons: 128 },
      { ...IDLE, moveX: 0.5 },
      { ...IDLE, aim: "3" },
      { ...IDLE, buttons: Number.NaN },
    ]) {
      expect(isManualInput(bad)).toBe(false);
    }
    expect(clampInput({ moveX: -300, moveZ: 126.6, aim: -1, buttons: 0x1ff })).toEqual({ moveX: -127, moveZ: 127, aim: 255, buttons: 0x7f });
    expect(clampInput({ moveX: Number.NaN, moveZ: -0.2, aim: 513, buttons: Number.POSITIVE_INFINITY })).toEqual({ moveX: 0, moveZ: 0, aim: 1, buttons: 0 });
    expect(Object.is(clampInput({ moveX: -0.2, moveZ: 0, aim: -0, buttons: 0 }).moveX, 0)).toBe(true);
    expect(isManualInput(clampInput({ moveX: 1e9, moveZ: -1e9, aim: 1e9, buttons: -1 }))).toBe(true);
  });
});

/* --------------------------------------------------------------- aim table */

describe("AIM_VECTORS", () => {
  const neg = (value: number): number => 0 - value; // never -0

  it("has 256 frozen integer [x, z] pairs, each 4096 long within one unit", () => {
    expect(AIM_STEPS).toBe(256);
    expect(AIM_SCALE).toBe(4096);
    expect(AIM_VECTORS).toHaveLength(AIM_STEPS);
    expect(Object.isFrozen(AIM_VECTORS)).toBe(true);
    for (const vector of AIM_VECTORS) {
      expect(Object.isFrozen(vector)).toBe(true);
      expect(vector).toHaveLength(2);
      const [x, z] = vector;
      expect(Number.isInteger(x) && Number.isInteger(z)).toBe(true);
      expect(Object.is(x, -0) || Object.is(z, -0)).toBe(false);
      const length2 = x * x + z * z;
      expect(length2).toBeGreaterThanOrEqual((AIM_SCALE - 1) ** 2);
      expect(length2).toBeLessThanOrEqual((AIM_SCALE + 1) ** 2);
    }
  });

  it("is exactly symmetric: opposite steps negate, quarter turns swap, mirrors reflect", () => {
    for (let s = 0; s < AIM_STEPS; s += 1) {
      const [x, z] = AIM_VECTORS[s]!;
      expect(AIM_VECTORS[(s + 128) % 256]).toEqual([neg(x), neg(z)]);
      expect(AIM_VECTORS[(s + 64) % 256]).toEqual([z, neg(x)]);
      expect(AIM_VECTORS[(256 - s) % 256]).toEqual([neg(x), z]);
      if (s <= 64) expect(AIM_VECTORS[64 - s]).toEqual([z, x]);
    }
  });

  it("puts step 0 on +Z, 64 on +X, 128 on -Z and 192 on -X, turning from +Z toward +X", () => {
    expect(AIM_VECTORS[0]).toEqual([0, 4096]);
    expect(AIM_VECTORS[64]).toEqual([4096, 0]);
    expect(AIM_VECTORS[128]).toEqual([0, -4096]);
    expect(AIM_VECTORS[192]).toEqual([-4096, 0]);
    expect(AIM_VECTORS[32]).toEqual([2896, 2896]);
    // The table is [sin, cos] x 4096 at sim yaw s x 2pi / 256 (pose.ts: yaw = atan2(dx, dz)).
    for (let s = 0; s < AIM_STEPS; s += 1) {
      const [x, z] = AIM_VECTORS[s]!;
      const yaw = (s * 2 * Math.PI) / AIM_STEPS;
      expect(Math.abs(x - AIM_SCALE * Math.sin(yaw))).toBeLessThanOrEqual(0.5 + 1e-9);
      expect(Math.abs(z - AIM_SCALE * Math.cos(yaw))).toBeLessThanOrEqual(0.5 + 1e-9);
    }
  });

  it("converts sim yaws to steps and back (client helpers)", () => {
    for (let s = 0; s < AIM_STEPS; s += 1) {
      const [x, z] = AIM_VECTORS[s]!;
      expect(aimStepFromYaw(Math.atan2(x, z))).toBe(s);
      expect(aimStepFromYaw(aimYaw(s))).toBe(s);
      expect(aimStepFromYaw(aimYaw(s) - 4 * Math.PI)).toBe(s);
    }
    expect(aimStepFromYaw(Math.PI / 2)).toBe(64);
    expect(aimStepFromYaw(-Math.PI / 2)).toBe(192);
    expect(aimStepFromYaw(Number.NaN)).toBe(0);
    expect(aimYaw(-64)).toBeCloseTo((3 * Math.PI) / 2);
    // A world yaw (three.js, world/coords.ts) is the sim yaw + pi/2: world +X is sim step 0.
    expect(aimStepFromYaw(Math.PI / 2 - Math.PI / 2)).toBe(0);
  });

  it("never runs trig in the module (the table is literal data)", () => {
    const source = readFileSync(new URL("../src/input.ts", import.meta.url), "utf8");
    expect(source).not.toMatch(/Math\.(sin|cos|tan|atan2?|hypot|asin|acos)\b/);
  });
});

/* ------------------------------------------------------------- match state */

/** A kitted or kitless match with periodic orders, folded into one hash (agents every second, every pulse, the final state). */
function fingerprint(kitted: boolean, extra: Partial<MatchConfig> = {}): string {
  const a = ["Collector", "Defender", "Disruptor"] as const;
  const b = ["Runner", "Support", "Disruptor"] as const;
  const state = createMatch({
    seed: 4242,
    strategies: kitted ? [strategyForRoles([...a]), strategyForRoles([...b])] : undefined,
    kits: kitted ? [kitsForRoles([...a]), kitsForRoles([...b])] : undefined,
    ...extra,
  });
  const kinds = ["rush", "regroup", "defend"] as const;
  let acc = "";
  let k = 0;
  while (state.phase !== "finished" && state.tick < 3400) {
    if (state.tick % 150 === 0 && issueCommand(state, (k % 2) as 0 | 1, kinds[k % 3]!)) k += 1;
    applyInput(state, 0, IDLE);
    step(state);
    if (state.pulses.length) acc += JSON.stringify(state.pulses);
    if (state.tick % 30 === 0) acc += JSON.stringify(state.agents);
  }
  expect("manual" in state).toBe(false);
  expect("shots" in state).toBe(false);
  return `${fnv1aHex(acc + JSON.stringify({ ...state, rules: null }))}:${state.tick}:${state.outcome}`;
}

const MANUAL_TEAM_0: MatchConfig["manual"] = { teams: [{ slot: 0 }, null] };

describe("manual match state", () => {
  it("plays a match nobody drives the same way every time (pinned)", () => {
    expect(fingerprint(false)).toBe("48d45e4c:1593:team0");
    expect(fingerprint(true)).toBe("0947591e:1855:team0");
    expect(fingerprint(true, { manual: { teams: [null, null] } })).toBe("0947591e:1855:team0");
  });

  it("turns manual on only with a named team", () => {
    for (const manual of [undefined, null, { teams: [null, null] as const }]) {
      const state = createMatch({ manual });
      expect("manual" in state || "shots" in state).toBe(false);
      expect(applyInput(state, 0, IDLE)).toBe(false);
    }
    const state = createMatch({ manual: { teams: [{ slot: 0 }, { slot: 2 }] } });
    expect(state.shots).toEqual([]);
    const fresh = {
      switchCooldown: 0,
      input: null,
      vy: 0,
      airborne: false,
      dashTicks: 0,
      dashCooldown: 0,
      rejoin: [null, null, null],
      stamina: MANUAL_RULES.stamina.max,
      staminaRest: MANUAL_RULES.stamina.regenDelayTicks + 1,
      knockTicks: 0,
      knockVx: 0,
      knockVz: 0,
    };
    expect(state.manual).toEqual({ teams: [{ ...fresh, slot: 0, aim: 64 }, { ...fresh, slot: 2, aim: 192 }] });
    expect(createMatch({ manual: { teams: [null, { slot: 1 }] } }).manual?.teams[0]).toBeNull();
    expect(() => createMatch({ manual: { teams: [{ slot: 3 as 0 }, null] } })).toThrow(/slot/);
  });

  it("applyInput stores a validated copy for the manual team only", () => {
    const state = createMatch({ manual: MANUAL_TEAM_0 });
    const input: ManualInput = { moveX: 127, moveZ: -40, aim: 7, buttons: withOrder(BUTTON.fire, "rush") };
    expect(applyInput(state, 0, input)).toBe(true);
    expect(state.manual!.teams[0]!.input).toEqual(input);
    expect(state.manual!.teams[0]!.input).not.toBe(input);
    input.moveX = 0;
    expect(state.manual!.teams[0]!.input!.moveX).toBe(127);
    // The AI team and malformed input are refused, and leave the stored input alone.
    expect(applyInput(state, 1, IDLE)).toBe(false);
    expect(applyInput(state, 0, { ...IDLE, aim: 300 })).toBe(false);
    expect(applyInput(state, 0, { moveX: 1, moveZ: 2, aim: 3 } as ManualInput)).toBe(false);
    expect(state.manual!.teams[0]!.input!.aim).toBe(7);
    // Nothing else in the state moves.
    const before = JSON.stringify({ ...state, manual: null });
    applyInput(state, 0, IDLE);
    expect(JSON.stringify({ ...state, manual: null })).toBe(before);
    // A finished match takes no input.
    runMatch(state);
    expect(state.phase).toBe("finished");
    expect(applyInput(state, 0, { ...IDLE, aim: 9 })).toBe(false);
  });
});
