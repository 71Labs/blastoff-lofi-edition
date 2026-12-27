/**
 * Unit tests for the pure actor logic. The web app has no test runner, so these run on
 * game-core's vitest with globals (the .mts extension keeps them out of the web tsc run):
 *
 *   pnpm --filter @lofi/game-core exec vitest run --globals \
 *     --dir "$PWD/apps/web/src/game" actors vfx
 *
 * (from the repo root; --dir keeps vite's cache in game-core instead of creating a
 * node_modules folder next to these files).
 */
import { ARENA_LAYOUT, FALL_LANDING, NODES, type NodeId } from "@lofi/game-core";
import { nodeToWorld } from "../world/coords";
import {
  FALL_PATHS,
  chooseBasePose,
  dampAngle,
  easeOffset,
  fadeFor,
  fallPosition,
  fallScale,
  fanOutOffsets,
  flattenRootMotion,
  hopOffset,
  isClimbStart,
  keepClearOfProps,
  badgeFade,
  badgeWorldSize,
  calmTwist,
  carryBadgeOffset,
  carrySlotOffset,
  popScale,
  poseTimeScale,
  runTimeScale,
  sampleTimes,
  spreadBadges,
  stabilizePose,
  type PoseInput,
} from "./anim-logic";
import {
  FAN_MAX_OFFSET,
  FAN_RADIUS,
  GET_UP_DELAY,
  HOP_SECONDS,
  RING_RADIUS,
  RUN_TIME_SCALE_MAX,
  RUN_TIME_SCALE_MIN,
} from "./tuning";

const base: PoseInput = {
  motion: "idle",
  carrying: 0,
  stunned: false,
  knocked: false,
  recovering: false,
  recoveringFor: 0,
  finished: false,
};

describe("chooseBasePose", () => {
  it("maps motions and carrying", () => {
    expect(chooseBasePose(base)).toBe("idle");
    expect(chooseBasePose({ ...base, motion: "run" })).toBe("run");
    expect(chooseBasePose({ ...base, motion: "run", carrying: 2 })).toBe("carryRun");
    expect(chooseBasePose({ ...base, carrying: 1 })).toBe("carryIdle");
    expect(chooseBasePose({ ...base, motion: "deposit", carrying: 1 })).toBe("deposit");
  });

  it("puts knockdown before stun before motion", () => {
    expect(chooseBasePose({ ...base, motion: "run", stunned: true })).toBe("hit");
    expect(chooseBasePose({ ...base, motion: "run", stunned: true, knocked: true })).toBe("fall");
  });

  it("lies still after landing, then gets up", () => {
    expect(chooseBasePose({ ...base, recovering: true, recoveringFor: 0 })).toBe("fall");
    expect(chooseBasePose({ ...base, recovering: true, recoveringFor: GET_UP_DELAY - 0.01 })).toBe("fall");
    expect(chooseBasePose({ ...base, recovering: true, recoveringFor: GET_UP_DELAY })).toBe("idle");
  });

  it("ignores frozen flags once the sim has finished", () => {
    const frozen = { ...base, finished: true, knocked: true, stunned: true, recovering: true };
    expect(chooseBasePose({ ...frozen, motion: "victory" })).toBe("victory");
    expect(chooseBasePose({ ...frozen, motion: "defeat" })).toBe("defeat");
    // A draw keeps everyone standing.
    expect(chooseBasePose({ ...frozen, motion: "idle" })).toBe("idle");
  });
});

describe("stabilizePose", () => {
  it("holds running and depositing through one-tick lulls", () => {
    expect(stabilizePose("run", "idle", 0.03)).toBe("run");
    expect(stabilizePose("carryRun", "carryIdle", 0.03)).toBe("carryRun");
    expect(stabilizePose("run", "carryIdle", 0.03)).toBe("carryRun");
    expect(stabilizePose("deposit", "carryIdle", 0.03)).toBe("deposit");
  });

  it("lets calm poses through once they persist, and never delays impacts", () => {
    expect(stabilizePose("run", "idle", 0.2)).toBe("idle");
    expect(stabilizePose("run", "hit", 0)).toBe("hit");
    expect(stabilizePose("deposit", "fall", 0)).toBe("fall");
    expect(stabilizePose(null, "idle", 0)).toBe("idle");
    expect(stabilizePose("idle", "carryIdle", 0)).toBe("carryIdle");
  });
});

describe("timing", () => {
  it("scales the run clip with speed inside its clamp", () => {
    expect(runTimeScale(0)).toBe(1);
    expect(runTimeScale(8.4)).toBeCloseTo(1.68);
    expect(runTimeScale(20)).toBe(RUN_TIME_SCALE_MAX);
    expect(runTimeScale(0.5)).toBe(RUN_TIME_SCALE_MIN);
    expect(runTimeScale(5)).toBeCloseTo(1);
    expect(poseTimeScale("carryRun", 8.4)).toBeCloseTo(1.68);
    expect(poseTimeScale("idle", 8.4)).toBe(1);
  });

  it("cuts into impacts fast and gets up slowly", () => {
    expect(fadeFor(null, "run")).toBe(0);
    expect(fadeFor("run", "hit")).toBeLessThan(0.1);
    expect(fadeFor("run", "fall")).toBeLessThan(0.1);
    expect(fadeFor("fall", "idle")).toBeGreaterThan(0.3);
  });

  it("hops only inside its window", () => {
    expect(hopOffset(-0.1)).toBe(0);
    expect(hopOffset(HOP_SECONDS / 2)).toBeGreaterThan(0.3);
    expect(hopOffset(HOP_SECONDS)).toBe(0);
    expect(isClimbStart(0, 2.8)).toBe(true);
    expect(isClimbStart(0, -2.8)).toBe(true);
    expect(isClimbStart(2.8, 2.8)).toBe(false);
    expect(isClimbStart(0, 0.2)).toBe(false);
  });

  it("pops in with an overshoot and settles at 1", () => {
    expect(popScale(0)).toBeLessThan(0.2);
    let peak = 0;
    for (let t = 0; t < 0.3; t += 0.01) peak = Math.max(peak, popScale(t));
    expect(peak).toBeGreaterThan(1);
    expect(popScale(1)).toBe(1);
  });
});

describe("dampAngle", () => {
  it("turns the short way across the wrap", () => {
    const next = dampAngle(Math.PI - 0.1, -Math.PI + 0.1, 12, 0.016);
    // From just below +PI toward just above -PI: the short way crosses PI.
    expect(Math.abs(next)).toBeGreaterThan(Math.PI - 0.1);
  });

  it("converges and ignores negative dt", () => {
    let yaw = 0;
    for (let i = 0; i < 120; i += 1) yaw = dampAngle(yaw, 1.5, 12, 1 / 60);
    expect(yaw).toBeCloseTo(1.5, 3);
    expect(dampAngle(0.4, 1, 12, -1)).toBe(0.4);
  });
});

describe("knockdown fall", () => {
  it("has a path for every fall landing, ending in the gap below ground", () => {
    for (const [from, to] of Object.entries(FALL_LANDING) as [NodeId, NodeId][]) {
      const path = FALL_PATHS.get(to);
      expect(path).toBeDefined();
      const origin = nodeToWorld(from);
      expect(path!.from).toEqual(origin);
      expect(path!.edge.y).toBeCloseTo(NODES[from].y);
      expect(path!.pit.y).toBeLessThan(0);
    }
    expect(FALL_PATHS.size).toBe(ARENA_LAYOUT.falls.length);
  });

  it("slides to the edge, then drops into the pit", () => {
    const path = FALL_PATHS.get("midLow")!;
    const out = { x: 0, y: 0, z: 0 };
    fallPosition(0, 0.9, path.from, path, out);
    expect(out).toEqual({ x: path.from.x, y: path.from.y, z: path.from.z });
    fallPosition(0.28, 0.9, path.from, path, out);
    expect(out.x).toBeCloseTo(path.edge.x);
    expect(out.z).toBeCloseTo(path.edge.z);
    fallPosition(0.9, 0.9, path.from, path, out);
    expect(out.x).toBeCloseTo(path.pit.x);
    expect(out.y).toBeCloseTo(path.pit.y);
    let previous = Infinity;
    for (let t = 0.3; t <= 0.9; t += 0.05) {
      fallPosition(t, 0.9, path.from, path, out);
      expect(out.y).toBeLessThanOrEqual(previous + 1e-9);
      previous = out.y;
    }
  });

  it("stays full size, then shrinks away", () => {
    expect(fallScale(0, 0.9)).toBe(1);
    expect(fallScale(0.5, 0.9)).toBe(1);
    expect(fallScale(0.9, 0.9)).toBe(0);
  });
});

describe("fanOutOffsets", () => {
  const run = (points: [number, number, number][], active = points.map(() => 1), facing?: number[]) => {
    const n = points.length;
    const outX = new Float32Array(n);
    const outZ = new Float32Array(n);
    fanOutOffsets(
      points.map((p) => p[0]),
      points.map((p) => p[1]),
      points.map((p) => p[2]),
      active,
      n,
      FAN_RADIUS,
      FAN_MAX_OFFSET,
      outX,
      outZ,
      facing,
    );
    return { outX, outZ };
  };

  it("leaves lone actors where they are", () => {
    const { outX, outZ } = run([
      [0, 0, 16],
      [8, 3.2, 0],
      [-8, 0, 0],
    ]);
    expect([...outX, ...outZ].every((v) => v === 0)).toBe(true);
  });

  it("spreads three coincident spawns in different directions, within the cap", () => {
    const { outX, outZ } = run([
      [0, 0, 16],
      [0, 0, 16],
      [0, 0, 16],
    ]);
    const lengths = [0, 1, 2].map((i) => Math.hypot(outX[i]!, outZ[i]!));
    for (const length of lengths) {
      expect(length).toBeGreaterThan(0.3);
      expect(length).toBeLessThanOrEqual(FAN_MAX_OFFSET + 1e-6);
    }
    // Pairwise separation after the fan-out.
    for (let a = 0; a < 3; a += 1) {
      for (let b = a + 1; b < 3; b += 1) {
        expect(Math.hypot(outX[a]! - outX[b]!, outZ[a]! - outZ[b]!)).toBeGreaterThan(0.5);
      }
    }
  });

  it("pushes a close pair apart symmetrically", () => {
    const { outX } = run([
      [0, 0, 0],
      [0.4, 0, 0],
    ]);
    expect(outX[0]).toBeLessThan(0);
    expect(outX[1]).toBeGreaterThan(0);
    expect(outX[0]).toBeCloseTo(-outX[1]!);
  });

  it("ignores inactive actors and other levels", () => {
    const inactive = run(
      [
        [0, 0, 0],
        [0, 0, 0],
      ],
      [1, 0],
    );
    expect(inactive.outX[0]).toBe(0);
    const stacked = run([
      [8, 3.2, 0],
      [8, 0, 0],
    ]);
    expect(stacked.outX[0]).toBe(0);
  });

  it("pulls the three spawns clear of each other's team rings", () => {
    const { outX, outZ } = run([
      [0, 0, 16],
      [0, 0, 16],
      [0, 0, 16],
    ]);
    for (let a = 0; a < 3; a += 1) {
      for (let b = a + 1; b < 3; b += 1) {
        expect(Math.hypot(outX[a]! - outX[b]!, outZ[a]! - outZ[b]!)).toBeGreaterThan(RING_RADIUS * 1.5);
      }
    }
  });

  it("spreads a single file sideways, not just along the lane", () => {
    // Two runners heading +Z down the x = 0 lane, 0.9 m apart.
    const { outX } = run(
      [
        [0, 0, 0.9],
        [0, 0, 0],
      ],
      [1, 1],
      [0, 0],
    );
    expect(outX[0]! * outX[1]!).toBeLessThan(0);
    expect(Math.abs(outX[0]! - outX[1]!)).toBeGreaterThan(0.8);
  });

  it("keeps a single file's sides as one runner overtakes the other", () => {
    const before = run(
      [
        [0, 0, 0.5],
        [0, 0, 0],
      ],
      [1, 1],
      [0, 0],
    );
    const after = run(
      [
        [0, 0, 0],
        [0, 0, 0.5],
      ],
      [1, 1],
      [0, 0],
    );
    expect(Math.sign(after.outX[0]!)).toBe(Math.sign(before.outX[0]!));
    expect(Math.sign(after.outX[1]!)).toBe(Math.sign(before.outX[1]!));
  });

  it("sends a head-on pair to opposite sides that hold as they pass", () => {
    // Actor 0 heads -Z, actor 1 heads +Z, on the same lane: before and after they cross.
    const facing = [Math.PI, 0];
    const before = run(
      [
        [0, 0, 0.5],
        [0, 0, 0],
      ],
      [1, 1],
      facing,
    );
    const after = run(
      [
        [0, 0, 0],
        [0, 0, 0.5],
      ],
      [1, 1],
      facing,
    );
    expect(before.outX[0]! * before.outX[1]!).toBeLessThan(0);
    expect(Math.sign(after.outX[0]!)).toBe(Math.sign(before.outX[0]!));
    expect(Math.sign(after.outX[1]!)).toBe(Math.sign(before.outX[1]!));
  });

  it("never yanks a passing pair back and forth along their lane", () => {
    // Head-on on the x = 0 lane: just before and just after they cross.
    const facing = [Math.PI, 0];
    const before = run([[0, 0, 0.2], [0, 0, 0]], [1, 1], facing);
    const after = run([[0, 0, 0], [0, 0, 0.2]], [1, 1], facing);
    for (const i of [0, 1]) {
      expect(Math.abs(before.outZ[i]!)).toBeLessThan(1e-6);
      expect(Math.abs(after.outZ[i]!)).toBeLessThan(1e-6);
      expect(Math.abs(after.outX[i]! - before.outX[i]!)).toBeLessThan(0.2);
    }
  });

  it("adds no sideways step for a pair already side by side", () => {
    const { outZ } = run(
      [
        [0, 0, 0],
        [0.6, 0, 0],
      ],
      [1, 1],
      [0, 0],
    );
    expect(Math.abs(outZ[0]!)).toBeLessThan(1e-6);
    expect(Math.abs(outZ[1]!)).toBeLessThan(1e-6);
  });

  it("is deterministic", () => {
    const pts: [number, number, number][] = [
      [0, 0, 16],
      [0, 0, 16],
      [0.2, 0, 15.8],
    ];
    const a = run(pts);
    const b = run(pts);
    expect([...a.outX]).toEqual([...b.outX]);
    expect([...a.outZ]).toEqual([...b.outZ]);
  });
});

describe("flattenRootMotion", () => {
  // Three keys walking forward along Z with a sway in X; Y bobs.
  const walk = [0, 60, 0, 10, 58, 50, 0, 60, 100];

  it("pins X and Z for one-shots and keeps Y", () => {
    const out = flattenRootMotion(walk, 0.2, 0.3, false);
    expect([...out]).toEqual([0.2, 60, 0.3, 0.2, 58, 0.3, 0.2, 60, 0.3].map((v) => Math.fround(v)));
  });

  it("removes drift but keeps sway for loops", () => {
    const out = flattenRootMotion(walk, 0, 0, true);
    // Z drift 0 -> 100 is gone.
    expect(out[2]).toBeCloseTo(0);
    expect(out[5]).toBeCloseTo(0);
    expect(out[8]).toBeCloseTo(0);
    // The X sway at the middle key survives.
    expect(out[3]).toBeCloseTo(10);
    expect(out[4]).toBeCloseTo(58);
  });

  it("does not mutate its input", () => {
    const input = [...walk];
    flattenRootMotion(input, 0, 0, false);
    expect(input).toEqual(walk);
  });
});

describe("sampleTimes", () => {
  it("covers the range at the frame rate, both ends included", () => {
    const times = sampleTimes(0.7, 2.4, 30);
    expect(times.length).toBe(52);
    expect(times[0]).toBeCloseTo(0.7);
    expect(times[times.length - 1]).toBeCloseTo(2.4);
  });

  it("always returns at least two samples", () => {
    expect(sampleTimes(1, 1, 30).length).toBe(2);
  });
});

describe("carried row", () => {
  it("centres the row on the head and keeps the badge clear of it", () => {
    expect(carrySlotOffset(0, 1, 0.5)).toBe(0);
    expect([0, 1, 2].map((k) => carrySlotOffset(k, 3, 0.5))).toEqual([-0.5, 0, 0.5]);
    for (const n of [1, 2, 3]) {
      const lastCell = carrySlotOffset(n - 1, n, 0.5);
      expect(carryBadgeOffset(n, 0.5) - lastCell).toBeGreaterThan(0.45);
    }
  });
});

describe("portrait badge", () => {
  // A portrait phone's full-arena view: about 11.7 CSS px per metre at ~60 m.
  const viewScale = 11.7 * 60;

  it("grows to the minimum on-screen size when the camera is far", () => {
    const size = badgeWorldSize(1.5, 60, viewScale, 22, 46);
    expect((size * viewScale) / 60).toBeCloseTo(22, 5);
    expect(size).toBeGreaterThan(1.5);
  });

  it("keeps its world size in between and caps it close up", () => {
    // 24 px per metre: 1.5 m is 36 px, inside the range.
    expect(badgeWorldSize(1.5, viewScale / 24, viewScale, 22, 46)).toBe(1.5);
    const close = viewScale / 60;
    expect((badgeWorldSize(1.5, close, viewScale, 22, 46) * viewScale) / close).toBeCloseTo(46, 5);
  });

  it("falls back to the world size without a view scale", () => {
    expect(badgeWorldSize(1.5, 30, 0, 22, 46)).toBe(1.5);
  });

  it("fades out as the camera closes in", () => {
    expect(badgeFade(30, 11, 16)).toBe(1);
    expect(badgeFade(16, 11, 16)).toBe(1);
    expect(badgeFade(11, 11, 16)).toBe(0);
    expect(badgeFade(5, 11, 16)).toBe(0);
    const mid = badgeFade(13.5, 11, 16);
    expect(mid).toBeGreaterThan(0.4);
    expect(mid).toBeLessThan(0.6);
  });
});

describe("easeOffset", () => {
  it("eases like damp for small moves", () => {
    const out = { x: 0, z: 0 };
    easeOffset(out, 0.1, 0, 6, 3, 1 / 60);
    expect(out.x).toBeCloseTo(0.1 * (1 - Math.exp(-6 / 60)), 6);
  });

  it("caps the speed when the target jumps", () => {
    const out = { x: -1, z: 0 };
    easeOffset(out, 1, 0, 6, 3, 0.05);
    expect(out.x + 1).toBeCloseTo(0.15, 6);
    expect(out.z).toBe(0);
  });
});

describe("keepClearOfProps", () => {
  const prop = [{ x: -9.7, y: 0, z: 3, radius: 0.95 }];

  it("stops a push from shoving a body into a prop beside the lane", () => {
    const outX = [-1];
    const outZ = [0];
    keepClearOfProps([-8], [0], [3], [1], 1, prop, 0.35, outX, outZ);
    expect(Math.hypot(-8 + outX[0]! + 9.7, 3 + outZ[0]! - 3)).toBeCloseTo(1.3, 6);
  });

  it("leaves offsets away from props, other levels and inactive actors alone", () => {
    const outX = [1, -1, -1];
    const outZ = [0, 0, 0];
    keepClearOfProps([-8, -8, -8], [0, 3.2, 0], [3, 3, 3], [1, 1, 0], 3, prop, 0.35, outX, outZ);
    expect(outX).toEqual([1, -1, -1]);
  });

  it("never draws a body closer than its gameplay position already is", () => {
    const outX = [-0.5];
    const outZ = [0];
    keepClearOfProps([-8.9], [0], [3], [1], 1, prop, 0.35, outX, outZ);
    expect(Math.abs(outX[0]!)).toBeLessThan(1e-6);
  });
});

describe("spreadBadges", () => {
  const spread = (x: number[], y: number[], size: number[], maxShift = 1) => {
    const out = new Float32Array(x.length);
    spreadBadges(x, y, size, x.length, maxShift, out);
    return [...out];
  };

  it("leaves badges that don't touch alone", () => {
    expect(spread([100, 200], [300, 300], [30, 30])).toEqual([0, 0]);
    // One well above the other: side by side overlap only counts at the same height.
    expect(spread([100, 105], [300, 250], [30, 30])).toEqual([0, 0]);
  });

  it("pushes an overlapping pair apart evenly, clear of each other", () => {
    const out = spread([100, 110], [300, 302], [30, 30]);
    expect(out[0]).toBeLessThan(0);
    expect(out[1]).toBeGreaterThan(0);
    expect(out[0]).toBeCloseTo(-out[1]!, 5);
    expect(110 + out[1]! - (100 + out[0]!)).toBeGreaterThanOrEqual(30);
  });

  it("lays three stacked badges out in a row, within the cap", () => {
    const out = spread([200, 200, 200], [300, 300, 300], [30, 30, 30]);
    const xs = out.map((shift) => 200 + shift).sort((a, b) => a - b);
    expect(xs[1]! - xs[0]!).toBeGreaterThan(26);
    expect(xs[2]! - xs[1]!).toBeGreaterThan(26);
    for (const shift of out) expect(Math.abs(shift)).toBeLessThanOrEqual(30 + 1e-6);
  });

  it("ignores hidden badges and is deterministic", () => {
    expect(spread([100, 100], [300, 300], [30, 0])).toEqual([0, 0]);
    expect(spread([100, 104, 98], [300, 296, 305], [30, 26, 40])).toEqual(spread([100, 104, 98], [300, 296, 305], [30, 26, 40]));
  });
});

describe("calmTwist", () => {
  const axisAngle = (x: number, y: number, z: number, degrees: number): [number, number, number, number] => {
    const half = (degrees * Math.PI) / 360;
    const n = Math.hypot(x, y, z);
    return [(x / n) * Math.sin(half), (y / n) * Math.sin(half), (z / n) * Math.sin(half), Math.cos(half)];
  };
  const angleOf = (q: ArrayLike<number>) => (2 * Math.acos(Math.min(1, Math.abs(q[3]!))) * 180) / Math.PI;

  it("scales a pure roll about the bone's axis down to the kept share", () => {
    const out = calmTwist(axisAngle(0, 1, 0, 80), [0, 0, 0, 1], 0.15);
    expect(angleOf(out)).toBeCloseTo(12, 3);
    expect(Math.abs(out[0]!) + Math.abs(out[2]!)).toBeLessThan(1e-6);
  });

  it("keeps a pure bend untouched, and works relative to a rest rotation", () => {
    const bend = axisAngle(1, 0, 0, 50);
    expect(Array.from(calmTwist(bend, [0, 0, 0, 1], 0.15)).map((v) => +v.toFixed(5))).toEqual(bend.map((v) => +v.toFixed(5)));
    const rest = axisAngle(0, 0, 1, 30);
    expect(Array.from(calmTwist(rest, rest, 0)).map((v) => +v.toFixed(5))).toEqual(rest.map((v) => +v.toFixed(5)));
  });

  it("keeps consecutive keys in one hemisphere", () => {
    const a = axisAngle(1, 0, 0, 170);
    const b = axisAngle(1, 0, 0, 190);
    const out = calmTwist([...a, ...b], [0, 0, 0, 1], 0.15);
    expect(out[0]! * out[4]! + out[1]! * out[5]! + out[2]! * out[6]! + out[3]! * out[7]!).toBeGreaterThan(0);
  });
});

