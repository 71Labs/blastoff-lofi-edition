import { describe, expect, it } from "vitest";
import { AIM_ASSIST_CONE_RAD, FOLLOW_RATE, assistedAimYaw, followYaw } from "../assist";

const me = { x: 0, z: 0 };
// Facing +Z (yaw 0) looks along (0, 1).
describe("aim assist", () => {
  it("snaps to the rival nearest the crosshair inside the cone and range", () => {
    const yaw = assistedAimYaw(0, me, [
      { x: 1, z: 5 }, // ~11° off
      { x: -3, z: 4 }, // ~37° off: outside
      { x: 0, z: 9 }, // dead ahead but 9 m: out of range
    ]);
    expect(yaw).toBeCloseTo(Math.atan2(1, 5), 6);
  });

  it("leaves the aim alone with no one in reach", () => {
    expect(assistedAimYaw(0, me, [{ x: 0, z: -4 }])).toBeNull();
    expect(assistedAimYaw(0, me, [])).toBeNull();
    const edge = Math.tan(AIM_ASSIST_CONE_RAD + 0.05) * 4;
    expect(assistedAimYaw(0, me, [{ x: edge, z: 4 }])).toBeNull();
  });
});

describe("camera follow", () => {
  it("turns toward a sideways run, right lowering the yaw, at most FOLLOW_RATE a second", () => {
    expect(followYaw(0, { x: 1, y: 0 }, 0.1)).toBeCloseTo(-FOLLOW_RATE * 0.1, 6);
    expect(followYaw(0, { x: -1, y: 0 }, 0.1)).toBeCloseTo(FOLLOW_RATE * 0.1, 6);
    // Never past the run's own direction.
    const nearlyAhead = followYaw(0, { x: 0.3, y: 0.95 }, 5);
    expect(nearlyAhead).toBeCloseTo(-Math.atan2(0.3, 0.95), 6);
  });

  it("stays put while backpedalling, idle or straight ahead", () => {
    expect(followYaw(1, { x: 0.2, y: -1 }, 0.1)).toBe(1);
    expect(followYaw(1, { x: 0.1, y: 0.1 }, 0.1)).toBe(1);
    expect(followYaw(1, { x: 0, y: 1 }, 0.1)).toBeCloseTo(1, 9);
  });
});
