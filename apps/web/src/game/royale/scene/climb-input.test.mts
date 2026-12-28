import { MOVE_MAX, royale } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { ladderInput } from "./climb-input";
import { pickupGeometry } from "./pickup-meshes";

describe("ladder controls", () => {
  it("maps forward/back to every ladder face regardless of the camera input, and holds on at rest", () => {
    for (const facing of [0, 1, 2, 3] as const) {
      const [nx, nz] = royale.FACE_DIRS[facing]!;
      const input = { moveX: MOVE_MAX, moveZ: 0, aim: 120, buttons: 0 };
      ladderInput(input, 1, facing);
      expect([input.moveX, input.moveZ]).toEqual([
        -nx * MOVE_MAX + 0,
        -nz * MOVE_MAX + 0,
      ]);
      ladderInput(input, -1, facing);
      expect([input.moveX, input.moveZ]).toEqual([
        nx * MOVE_MAX + 0,
        nz * MOVE_MAX + 0,
      ]);
      ladderInput(input, 0.1, facing);
      expect([input.moveX, input.moveZ]).toEqual([0, 0]);
      expect(input.aim).toBe(120);
    }
  });
});

describe("solid equipment models", () => {
  it("keeps the three pickup models finite, under 6000 triangles each and within pickup reach", () => {
    for (const kind of ["health", "shield", "boost"] as const) {
      const geometry = pickupGeometry(kind);
      const p = geometry.getAttribute("position");
      expect([...p.array].every(Number.isFinite)).toBe(true);
      expect(geometry.index!.count / 3).toBeLessThan(6000);
      expect(geometry.boundingSphere!.radius).toBeLessThan(0.8);
      expect(geometry.getAttribute("color").count).toBe(p.count);
      geometry.dispose();
    }
  });
});
