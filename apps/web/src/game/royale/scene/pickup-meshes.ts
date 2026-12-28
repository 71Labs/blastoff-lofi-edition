import { Matrix4, type BufferGeometry } from "three";
import {
  MeshBuilder,
  box,
  cylinder,
  roundedBox,
  torus,
  xf,
} from "../../scene/builder";

/** Solid pickup models matching the generated field-kit and turbine artwork. */
export function pickupGeometry(
  kind: "health" | "boost" | "shield",
): BufferGeometry {
  const b = new MeshBuilder();
  const f = new Matrix4();
  if (kind === "health") {
    b.add(roundedBox(0.6, 0.4, 0.28, 0.045), f, "#e7e5d7");
    for (const side of [-1, 1]) {
      for (const y of [-0.15, 0.15])
        b.add(
          roundedBox(0.12, 0.1, 0.31, 0.02),
          xf(f, { p: [side * 0.25, y, 0] }),
          "#344345",
        );
      b.add(
        box(),
        xf(f, { p: [side * 0.16, 0.03, 0.155], s: [0.06, 0.16, 0.025] }),
        "#9aa59c",
      );
      // Readable medical cross on both faces, so it never becomes a blank box as it rotates.
      b.add(
        box(),
        xf(f, { p: [0, 0, side * 0.15], s: [0.2, 0.06, 0.025] }),
        "#e95332",
      );
      b.add(
        box(),
        xf(f, { p: [0, 0, side * 0.15], s: [0.06, 0.2, 0.025] }),
        "#e95332",
      );
    }
    b.add(
      roundedBox(0.25, 0.055, 0.08, 0.02),
      xf(f, { p: [0, 0.29, 0] }),
      "#344345",
    );
    for (const side of [-1, 1])
      b.add(
        box(),
        xf(f, { p: [side * 0.105, 0.245, 0], s: [0.04, 0.09, 0.065] }),
        "#344345",
      );
  } else {
    b.add(cylinder(16), xf(f, { s: [0.17, 0.5, 0.17] }), "#ccd0c8");
    b.add(
      cylinder(16),
      xf(f, { s: [0.178, 0.22, 0.178] }),
      kind === "shield" ? "#80dfed" : "#ffc06c",
    );
    for (const y of [-0.24, -0.13, 0.13, 0.24])
      b.add(
        torus(0.17, 0.025, 6, 16),
        xf(f, { p: [0, y, 0], r: [Math.PI / 2, 0, 0] }),
        "#46575a",
      );
    for (let i = 0; i < 6; i++) {
      const a = (i * Math.PI) / 3;
      b.add(
        box(),
        xf(f, {
          p: [Math.sin(a) * 0.165, 0, Math.cos(a) * 0.165],
          r: [0, a, 0],
          s: [0.035, 0.48, 0.035],
        }),
        "#e4e5d9",
      );
    }
    b.add(
      roundedBox(0.23, 0.045, 0.09, 0.015),
      xf(f, { p: [0, 0.34, 0] }),
      "#344345",
    );
    for (const side of [-1, 1])
      b.add(
        box(),
        xf(f, { p: [side * 0.095, 0.29, 0], s: [0.035, 0.09, 0.065] }),
        "#344345",
      );
  }
  return b.build();
}
