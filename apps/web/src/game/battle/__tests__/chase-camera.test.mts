/**
 * Unit tests for the battle's chase camera (chase-camera.ts). Run with every web-side
 * test (see session/__tests__/vitest.config.mjs):
 *
 *   cd packages/game-core && pnpm exec vitest run \
 *     --config ../../apps/web/src/game/session/__tests__/vitest.config.mjs chase-camera
 */
import { ARENA_LAYOUT, NODES, type NodeId } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { CHEST_HEIGHT } from "../../actors/tuning";
import { buildArenaKit } from "../../arena/kit";
import { ARENA_PLACEMENTS, MODEL_HEIGHT } from "../../arena/placements";
import type { WorldVec3 } from "../../contracts";
import { nodeToWorld } from "../../world/coords";
import { Smoothed } from "../camera-director";
import {
  CHASE_TUNING,
  ChaseCamera,
  chaseColliders,
  chaseFov,
  chasePose,
  clampChasePitch,
  createChaseInput,
  dampArm,
  insideCollider,
  traceArm,
  type ChaseCollider,
  type ChaseInput,
} from "../chase-camera";

const v = (x = 0, y = 0, z = 0): WorldVec3 => ({ x, y, z });
const dist = (a: WorldVec3, b: WorldVec3): number => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

const kit = buildArenaKit();
const ARENA: ChaseCollider[] = chaseColliders({
  slabs: kit.slabs,
  columns: kit.columns,
  props: ARENA_PLACEMENTS.filter((p) => p.mount === "floor" && p.role !== "rocket").map((p) => ({
    x: p.position.x,
    y: p.position.y,
    z: p.position.z,
    radius: p.footprint,
    height: MODEL_HEIGHT[p.model] * p.scale[1],
  })),
});

function inputAt(feet: WorldVec3, yaw: number, pitch = 0, index = 0): ChaseInput {
  const input = createChaseInput();
  input.index = index;
  input.visible = true;
  input.x = feet.x;
  input.y = feet.y;
  input.z = feet.z;
  input.ground = feet.y;
  input.yaw = yaw;
  input.pitch = pitch;
  return input;
}

describe("chase pose", () => {
  it("clamps the pitch to the controller's range and ignores junk", () => {
    expect(clampChasePitch(5)).toBe(CHASE_TUNING.pitchMax);
    expect(clampChasePitch(-5)).toBe(CHASE_TUNING.pitchMin);
    expect(clampChasePitch(0.2)).toBe(0.2);
    expect(clampChasePitch(Number.NaN)).toBe(0);
  });

  it("is wider on a phone in landscape than on a desktop", () => {
    expect(chaseFov(1440, 900)).toBe(CHASE_TUNING.fovDesktop);
    expect(chaseFov(844, 390)).toBe(CHASE_TUNING.fovPhone);
    expect(chaseFov(390, 844)).toBe(CHASE_TUNING.fovPortrait);
    expect(CHASE_TUNING.fovDesktop).toBeGreaterThanOrEqual(60);
    expect(CHASE_TUNING.fovDesktop).toBeLessThanOrEqual(65);
    expect(CHASE_TUNING.fovPhone).toBeGreaterThan(CHASE_TUNING.fovDesktop);
  });

  it("sits behind, above and to the right of the shoulder, one arm's length back", () => {
    const pivot = v();
    const desired = v();
    const target = v();
    const feet = v(2, 0, 5);
    // Team 0 looks at the rival base: yaw π, along world −Z. Its right is world +X.
    chasePose(feet, Math.PI, 0, pivot, desired, target);
    expect(pivot.y).toBeCloseTo(CHASE_TUNING.pivotHeight);
    expect(desired.z).toBeCloseTo(feet.z + CHASE_TUNING.armLength);
    expect(desired.x).toBeCloseTo(feet.x + CHASE_TUNING.shoulder);
    expect(desired.y).toBeCloseTo(CHASE_TUNING.pivotHeight + CHASE_TUNING.lift);
    const socket = v(pivot.x + CHASE_TUNING.shoulder, pivot.y + CHASE_TUNING.lift, pivot.z);
    expect(dist(socket, desired)).toBeCloseTo(CHASE_TUNING.armLength);
  });

  it("looks at the shot line at the convergence distance, so the screen centre is on the aim", () => {
    const pivot = v();
    const desired = v();
    const target = v();
    const feet = v(-3, 3.2, 1);
    for (const yaw of [0, 0.7, Math.PI / 2, 2.5, -1.2]) {
      chasePose(feet, yaw, 0, pivot, desired, target);
      // The shot runs from the chest along (sin yaw, 0, cos yaw).
      expect(target.y).toBeCloseTo(feet.y + CHEST_HEIGHT);
      expect(target.x - feet.x).toBeCloseTo(Math.sin(yaw) * CHASE_TUNING.convergeDistance);
      expect(target.z - feet.z).toBeCloseTo(Math.cos(yaw) * CHASE_TUNING.convergeDistance);
      // The camera looks slightly down at it and slightly in from the right.
      expect(desired.y).toBeGreaterThan(target.y);
    }
  });

  it("swings the arm with the pitch: looking down raises the camera, looking up lowers it", () => {
    const pivot = v();
    const level = v();
    const down = v();
    const up = v();
    const target = v();
    chasePose(v(), 0, 0, pivot, level, target);
    chasePose(v(), 0, -0.5, pivot, down, target);
    chasePose(v(), 0, 0.5, pivot, up, target);
    expect(down.y).toBeGreaterThan(level.y);
    expect(up.y).toBeLessThan(level.y);
  });
});

describe("arm collision", () => {
  const box: ChaseCollider = { kind: "box", minX: -1, maxX: 1, minY: 0, maxY: 4, minZ: 3, maxZ: 4 };

  it("keeps the full arm when nothing is in the way", () => {
    expect(traceArm([box], v(5, 2, 0), v(5, 2, 6), 0.3, -10, 0.2)).toBeCloseTo(6);
  });

  it("pulls the arm in to a probe radius short of a wall", () => {
    const free = traceArm([box], v(0, 2, 0), v(0, 2, 6), 0.3, -10, 0.2);
    expect(free).toBeGreaterThan(3 - 0.3 - 0.02);
    expect(free).toBeLessThan(3 - 0.3 + 0.001);
  });

  it("ignores a solid the pivot is already inside, so the arm never collapses", () => {
    expect(traceArm([box], v(0, 2, 3.5), v(0, 2, 9), 0.3, -10, 0.2)).toBeCloseTo(5.5);
  });

  it("stops above the floor of the level the character stands on", () => {
    // From 2 m up toward a point 3 m below the floor: the floor (plus the probe radius) stops it.
    const free = traceArm([], v(0, 2, 0), v(0, -3, 5), 0.3, 0, 0.2);
    const y = 2 + (-5 * free) / Math.hypot(5, 5);
    expect(y).toBeGreaterThanOrEqual(0.3 - 1e-3);
    expect(y).toBeLessThan(0.32);
  });

  it("tests ramps along their slope", () => {
    const [ramp] = chaseColliders({ slabs: [], columns: [] }).filter((c) => c.kind === "ramp");
    expect(ramp).toBeDefined();
    if (ramp?.kind !== "ramp") return;
    const mid = ramp.length / 2;
    const x = ramp.fromX + ramp.dirX * mid;
    const z = ramp.fromZ + ramp.dirZ * mid;
    const surface = ramp.fromY + ramp.rise / 2;
    expect(insideCollider(ramp, x, surface - 0.1, z, 0)).toBe(true);
    expect(insideCollider(ramp, x, surface + 0.5, z, 0.3)).toBe(false);
    expect(insideCollider(ramp, x + ramp.dirZ * (ramp.halfWidth + 1), surface - 0.1, z - ramp.dirX * (ramp.halfWidth + 1), 0.3)).toBe(false);
  });

  it("snaps the arm in and eases it back out", () => {
    const arm = new Smoothed(5);
    expect(dampArm(arm, 2, 0.3, 1 / 60)).toBe(2);
    const next = dampArm(arm, 5, 0.3, 1 / 60);
    expect(next).toBeGreaterThan(2);
    expect(next).toBeLessThan(2.5);
    let value = next;
    for (let i = 0; i < 120; i += 1) value = dampArm(arm, 5, 0.3, 1 / 60);
    expect(value).toBeCloseTo(5, 2);
  });
});

describe("ChaseCamera", () => {
  it("snaps behind the character on its first frame", () => {
    const camera = new ChaseCamera([]);
    const feet = v(0, 0, 10);
    camera.update(1 / 60, inputAt(feet, Math.PI));
    expect(camera.ready).toBe(true);
    expect(camera.position.z).toBeGreaterThan(feet.z + 4);
    expect(camera.position.x).toBeGreaterThan(feet.x);
    expect(camera.target.z).toBeCloseTo(feet.z - CHASE_TUNING.convergeDistance);
  });

  it("follows on a critically damped spring, the same at 30 and 60 frames a second", () => {
    const run = (hz: number) => {
      const camera = new ChaseCamera([]);
      camera.update(1 / hz, inputAt(v(0, 0, 0), 0));
      const positions: number[] = [];
      // The character steps 1 m sideways and holds: the camera follows without overshoot.
      for (let i = 0; i < hz / 2; i += 1) {
        camera.update(1 / hz, inputAt(v(1, 0, 0), 0));
        positions.push(camera.position.x);
      }
      return { camera, positions };
    };
    const a = run(60);
    const b = run(30);
    expect(a.camera.position.x).toBeCloseTo(b.camera.position.x, 6);
    // No overshoot: it never passes the settled spot.
    const settled = a.positions[a.positions.length - 1]!;
    for (const x of a.positions) expect(x).toBeLessThanOrEqual(settled + 1e-9);
  });

  it("glides to another character on a switch, and cuts under reduced motion", () => {
    const glide = new ChaseCamera([]);
    glide.update(1 / 60, inputAt(v(0, 0, 0), 0, 0, 0));
    glide.update(1 / 60, inputAt(v(6, 0, 0), 0, 0, 1));
    const early = glide.position.x;
    for (let i = 0; i < 60; i += 1) glide.update(1 / 60, inputAt(v(6, 0, 0), 0, 0, 1));
    const cut = new ChaseCamera([]);
    cut.gentle = true;
    cut.update(1 / 60, inputAt(v(0, 0, 0), 0, 0, 0));
    cut.update(1 / 60, inputAt(v(6, 0, 0), 0, 0, 1));
    // Yaw 0 looks along +Z; the camera's right is −X.
    const rest = 6 - CHASE_TUNING.shoulder;
    expect(early).toBeLessThan(1);
    expect(glide.position.x).toBeCloseTo(rest, 1);
    expect(cut.position.x).toBeCloseTo(rest, 6);
  });

  it("holds still while the character is hidden (mid-fall)", () => {
    const camera = new ChaseCamera([]);
    camera.update(1 / 60, inputAt(v(0, 0, 0), 0));
    const before = { ...camera.position };
    const hidden = inputAt(v(0, -5, 8), 0);
    hidden.visible = false;
    camera.update(1 / 60, hidden);
    expect(camera.position).toEqual(before);
  });

  it("never ends up inside the arena's solids or under the floor it stands on", () => {
    const pad = CHASE_TUNING.probeRadius * 0.9;
    let checked = 0;
    let pulled = 0;
    for (const id of Object.keys(NODES) as NodeId[]) {
      const feet = nodeToWorld(id);
      for (let k = 0; k < 16; k += 1) {
        for (const pitch of [CHASE_TUNING.pitchMin, -0.2, 0, 0.4, CHASE_TUNING.pitchMax]) {
          const camera = new ChaseCamera(ARENA);
          camera.update(1 / 60, inputAt(feet, (k / 16) * Math.PI * 2, pitch));
          const p = camera.position;
          checked += 1;
          if (camera.armFraction < 0.999) pulled += 1;
          expect(p.y).toBeGreaterThanOrEqual(feet.y + pad);
          for (const c of ARENA) {
            if (insideCollider(c, feet.x, feet.y + CHASE_TUNING.pivotHeight, feet.z, CHASE_TUNING.probeRadius)) continue;
            expect(insideCollider(c, p.x, p.y, p.z, pad), `${id} yaw ${k} pitch ${pitch} inside ${c.kind}`).toBe(false);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
    // Looking up from the yard (and around the rockets and the deck) does pull the arm in.
    expect(pulled).toBeGreaterThan(0);
  });

  it("stays above the deck when you look up from on top of it", () => {
    const upper = (Object.keys(NODES) as NodeId[]).find((id) => NODES[id].y > ARENA_LAYOUT.groundY + 1)!;
    const feet = nodeToWorld(upper);
    const camera = new ChaseCamera(ARENA);
    camera.update(1 / 60, inputAt(feet, 0, CHASE_TUNING.pitchMax));
    expect(camera.position.y).toBeGreaterThanOrEqual(ARENA_LAYOUT.upperY + CHASE_TUNING.probeRadius - 1e-3);
  });
});
