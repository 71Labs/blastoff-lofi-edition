/** The sun's shadow map is cut to what can cast into it (still-shadows.ts). */
import { DirectionalLight, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { fitShadow, type CasterBox } from "./still-shadows";

const SUN = new Vector3(-0.5, 0.75, 0.43).normalize();
const BOXES: CasterBox[] = [
  { minX: -10, maxX: 10, minZ: -18, maxZ: 18, bottom: -1, top: 2 },
  { minX: 4, maxX: 6, minZ: 14, maxZ: 17, bottom: 2, top: 9 },
];

describe("the shadow's fit", () => {
  it("sees every corner of every box, the margin to spare on its longer side", () => {
    const fit = fitShadow(SUN, BOXES, 1.5);
    const light = new DirectionalLight();
    light.position.copy(SUN).multiplyScalar(60);
    const { camera } = light.shadow;
    camera.position.copy(light.position);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld();
    let reach = 0;
    for (const b of BOXES) {
      for (const x of [b.minX, b.maxX]) for (const y of [b.bottom, b.top]) for (const z of [b.minZ, b.maxZ]) {
        const at = new Vector3(x, y, z).applyMatrix4(camera.matrixWorldInverse);
        reach = Math.max(reach, Math.abs(at.x - fit.x), Math.abs(at.y - fit.y));
      }
    }
    expect(reach).toBeCloseTo(fit.half - 1.5, 5);
  });
});
