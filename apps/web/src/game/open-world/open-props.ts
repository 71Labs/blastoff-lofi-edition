/**
 * The open world's dressing kit: small, low-poly props built in code (no models, no text or
 * signs anywhere), each one vertex-coloured geometry so a whole island of them draws in two
 * batched calls (OpenProps: the solid batch, lit, and the glow batch, unlit).
 *
 * Every kind is built once from its recipe below into up to four builders, merged:
 *
 *   matte   painted wood, plastic, fabric, concrete, rubber (rough)
 *   metal   steel and painted metal (a little metallic, smoother)
 *   wet     puddles, oil stains, wet kelp, rock pools (glossy: the sky shows in them)
 *   glow    lamp heads, bulbs, status lights, lit lamp banks (unlit, warm)
 *
 * The solid parts carry aSurface (roughness, metalness per vertex: structure-batch.ts's
 * patchSurface reads it). A kind's local frame: it stands on y = 0, its front toward +z.
 *
 * Its draw range ("small", "mid", "tall") is how far a tier draws it (settings.ts dressing).
 * Pure: three's geometry only (no React, no loading). The placements are dressing.ts's.
 */
import { BufferGeometry, Matrix4 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { MeshBuilder, color as colourOf, cone, cylinder, torus, xf } from "@/game/scene/builder";
import { withSurface } from "@/game/scene/structure-batch";
import { CAMP, bar, blob, bx, col, disc, newKit, tube, type Kit, type Recipe, type PropRange } from "@/game/scene/camp";
import { PAINT } from "./greybox";

/** The island's toy palette (`coral` is a warm red). */
export const TOY = {
  coral: "#ff422e",
  coralLight: "#ff6c5c",
  coralDeep: "#ca1400",
  cream: "#e2e7f3",
  teal: "#1fb5a8",
  tealDeep: "#16756f",
  orange: "#ff8a2a",
  yellow: "#ffc70e",
  sky: "#5aa7d8",
  navy: "#2f5c86",
  red: "#f51800",
  green: "#2d7985",
  leaf: "#2b7581",
  leafDark: "#24616b",
  straw: "#8d9cc0",
  strawDark: "#b26b3b",
  driftwood: "#7887b0",
  rubber: "#19244c",
  terracotta: "#be723f",
  basalt: "#293661",
  basaltTop: "#3e4c79",
  kelp: "#24616b",
  oil: "#0f1838",
  puddle: "#27345f",
  warm: "#ffdc6b",
  warmHot: "#ffe79a",
  lampRed: "#ff4430",
  ledGreen: "#4fecc1",
} as const;

const I = new Matrix4();

/* ------------------------------------------------------------------ the shore */

const driftwood: Recipe = {
  range: "small",
  build: ({ matte }) => {
    tube(matte, [-1.3, 0.1, 0], [1.2, 0.14, 0.15], 0.12, TOY.driftwood, 6);
    tube(matte, [0.4, 0.14, 0.08], [0.95, 0.25, 0.7], 0.05, TOY.driftwood, 5);
    tube(matte, [-0.8, 0.12, 0.02], [-1.15, 0.2, -0.45], 0.04, TOY.driftwood, 5);
  },
};

const buoy: Recipe = {
  range: "small",
  build: ({ matte }) => {
    blob(matte, 0, 0.26, 0, 0.36, 0.34, 0.36, (p) => colourOf(Math.abs(p.y - 0.26) < 0.07 ? PAINT.white : TOY.red), 1);
    col(matte, 0, 0, 0.55, 0.75, 0.03, 0.03, 4, PAINT.steel);
  },
};

const planks: Recipe = {
  range: "small",
  build: ({ matte }) => {
    bx(matte, 0, 0.04, 0, 0.22, 0.05, 2.1, PAINT.plank, [0, 0.3, 0]);
    bx(matte, 0.25, 0.09, 0.1, 0.2, 0.05, 1.6, PAINT.wood, [0.05, -0.4, 0]);
    bx(matte, -0.2, 0.06, -0.3, 0.6, 0.12, 0.6, PAINT.woodDark, [0.3, 0.6, 0.4]);
    matte.add(torus(0.28, 0.04, 4, 10), xf(I, { p: [0.5, 0.04, -0.6], r: [Math.PI / 2, 0, 0] }), TOY.straw);
  },
};

/* ------------------------------------------------------------------ the motor pool */

function tyre(b: MeshBuilder, x: number, y: number, z: number, r: [number, number, number] = [Math.PI / 2, 0, 0]): void {
  b.add(torus(0.3, 0.12, 5, 10), xf(I, { p: [x, y, z], r }), TOY.rubber);
}

const tyreStack: Recipe = {
  range: "small",
  build: ({ matte }) => {
    for (let k = 0; k < 4; k += 1) tyre(matte, 0.02 * Math.sin(k * 2.3), 0.12 + k * 0.24, 0.02 * Math.cos(k * 1.7));
  },
};

const tyrePile: Recipe = {
  range: "small",
  build: ({ matte }) => {
    tyre(matte, 0, 0.12, 0);
    tyre(matte, 0.62, 0.12, 0.1);
    tyre(matte, 0.3, 0.36, 0.05);
    tyre(matte, -0.62, 0.42, 0.1, [0.25, 0, 0]);
  },
};

const DRUMS = [TOY.navy, TOY.red, TOY.yellow, TOY.teal] as const;
function drum(b: MeshBuilder, x: number, z: number, paint: string, y = 0): void {
  col(b, x, z, y, y + 0.88, 0.29, 0.29, 10, paint);
  for (const ry of [0.3, 0.6]) col(b, x, z, y + ry - 0.015, y + ry + 0.015, 0.3, 0.3, 10, PAINT.steelDark);
  col(b, x, z, y + 0.88, y + 0.9, 0.26, 0.26, 10, PAINT.steel);
}

function drums(variant: number): Recipe {
  return {
    range: "small",
    build: ({ metal }) => {
      drum(metal, -0.33, 0, DRUMS[variant % 4]!);
      drum(metal, 0.33, 0.05, DRUMS[(variant + 1) % 4]!);
      drum(metal, 0, 0.55, DRUMS[(variant + 2) % 4]!);
    },
  };
}

const toolCart: Recipe = {
  range: "small",
  build: ({ metal, matte }) => {
    bx(metal, 0, 0.55, 0, 0.9, 0.8, 0.5, TOY.red);
    for (let k = 0; k < 4; k += 1) bx(metal, 0, 0.3 + k * 0.18, 0.252, 0.82, 0.012, 0.01, PAINT.steelDark);
    for (let k = 0; k < 4; k += 1) bx(metal, 0, 0.24 + k * 0.18, 0.256, 0.2, 0.02, 0.02, PAINT.steel);
    bx(metal, 0, 0.97, 0, 0.94, 0.05, 0.54, PAINT.steelDark);
    tube(metal, [-0.55, 0.85, -0.2], [-0.55, 0.85, 0.2], 0.02, PAINT.steel);
    for (const [x, z] of [[-0.38, -0.18], [0.38, -0.18], [-0.38, 0.18], [0.38, 0.18]] as const) blob(matte, x, 0.07, z, 0.07, 0.07, 0.07, TOY.rubber);
    bx(metal, 0.2, 1.04, 0, 0.3, 0.1, 0.16, TOY.yellow);
  },
};

const carLift: Recipe = {
  range: "mid",
  build: ({ metal, matte }) => {
    for (const x of [-1.65, 1.65]) {
      bx(metal, x, 0.02, 0, 0.6, 0.04, 0.6, PAINT.steelDark);
      bx(metal, x, 1.9, 0, 0.32, 3.8, 0.32, TOY.yellow);
      // Two arms folded along the floor.
      bar(metal, [x, 0.25, 0], [x * 0.55, 0.25, 0.9], 0.12, PAINT.steelDark);
      bar(metal, [x, 0.25, 0], [x * 0.55, 0.25, -0.9], 0.12, PAINT.steelDark);
      for (const z of [-0.9, 0.9]) col(matte, x * 0.55, z, 0.25, 0.33, 0.1, 0.1, 6, TOY.rubber);
    }
    bx(metal, 0, 3.86, 0, 3.62, 0.22, 0.26, TOY.yellow);
    bx(metal, -1.95, 1.0, 0, 0.3, 0.5, 0.3, TOY.red);
    tube(metal, [-1.65, 3.7, 0.12], [1.65, 3.7, 0.12], 0.025, PAINT.black);
  },
};

const oilStain: Recipe = {
  range: "small",
  build: ({ wet }) => {
    disc(wet, 0, 0.02, 0, 0.9, 0.6, TOY.oil, 9);
    disc(wet, 0.55, 0.021, 0.3, 0.45, 0.35, TOY.oil, 7, 0.6);
    disc(wet, -0.5, 0.021, -0.25, 0.35, 0.25, TOY.oil, 7, 1.1);
  },
};

const jerryCans: Recipe = {
  range: "small",
  build: ({ metal }) => {
    for (let k = 0; k < 3; k += 1) {
      const x = -0.42 + k * 0.38;
      const paint = k === 1 ? TOY.green : TOY.red;
      bx(metal, x, 0.24, 0, 0.18, 0.46, 0.34, paint, [0, 0.08 * (k - 1), 0]);
      bx(metal, x, 0.5, -0.06, 0.05, 0.06, 0.18, PAINT.steelDark);
    }
  },
};

const workbench: Recipe = {
  range: "small",
  build: ({ matte, metal }) => {
    bx(matte, 0, 0.88, 0, 2.0, 0.07, 0.8, PAINT.wood);
    for (const [x, z] of [[-0.92, -0.34], [0.92, -0.34], [-0.92, 0.34], [0.92, 0.34]] as const) bx(metal, x, 0.43, z, 0.06, 0.86, 0.06, PAINT.steelDark);
    bx(matte, 0, 0.3, 0, 1.9, 0.04, 0.72, PAINT.woodDark);
    bx(matte, 0, 1.55, -0.38, 2.0, 1.2, 0.04, "#b76e3c");
    bx(metal, -0.7, 0.98, 0.2, 0.18, 0.14, 0.3, TOY.navy);
    bx(metal, 0.5, 0.99, 0, 0.5, 0.16, 0.24, TOY.red);
    for (let k = 0; k < 5; k += 1) bx(metal, -0.6 + k * 0.3, 1.5, -0.35, 0.05, 0.35, 0.02, PAINT.steel, [0, 0, 0.2 * (k - 2)]);
  },
};

/* ------------------------------------------------------------------ the container yard */

const trafficCone: Recipe = {
  range: "small",
  build: ({ matte }) => {
    bx(matte, 0, 0.02, 0, 0.42, 0.04, 0.42, PAINT.black);
    matte.add(cone(8), xf(I, { p: [0, 0.37, 0], s: [0.17, 0.68, 0.17] }), (p) => colourOf(p.y > 0.36 && p.y < 0.48 ? PAINT.white : TOY.orange));
  },
};

const pallets: Recipe = {
  range: "small",
  build: ({ matte }) => {
    for (let k = 0; k < 3; k += 1) {
      const y = k * 0.15;
      for (const x of [-0.5, 0, 0.5]) bx(matte, x, y + 0.05, 0, 0.1, 0.1, 1.2, PAINT.woodDark);
      for (let s = 0; s < 5; s += 1) bx(matte, 0, y + 0.12, -0.5 + s * 0.25, 1.1, 0.03, 0.12, PAINT.plank);
    }
  },
};

/* ------------------------------------------------------------------ crew quarters */

const picnicTable: Recipe = {
  range: "mid",
  build: ({ matte }) => {
    bx(matte, 0, 0.75, 0, 1.8, 0.06, 0.78, PAINT.wood);
    for (const z of [-0.62, 0.62]) bx(matte, 0, 0.45, z, 1.8, 0.05, 0.28, PAINT.wood);
    for (const x of [-0.7, 0.7]) {
      bar(matte, [x, 0, -0.75], [x, 0.74, 0.1], 0.07, PAINT.woodDark);
      bar(matte, [x, 0, 0.75], [x, 0.74, -0.1], 0.07, PAINT.woodDark);
      bx(matte, x, 0.42, 0, 0.07, 0.06, 1.5, PAINT.woodDark);
    }
  },
};

const CLOTHES = [TOY.coral, TOY.cream, TOY.teal, TOY.yellow, TOY.sky, PAINT.white, TOY.orange] as const;

function washingLine(variant: number): Recipe {
  return {
    range: "mid",
    build: ({ matte, metal }) => {
      for (const x of [-3, 3]) {
        col(metal, x, 0, 0, 2.0, 0.035, 0.035, 5, PAINT.steel);
        bx(metal, x, 1.95, 0, 0.04, 0.04, 0.6, PAINT.steel);
      }
      for (const z of [-0.22, 0.22]) {
        // The line sags a little.
        for (let k = 0; k < 6; k += 1) {
          const x0 = -3 + k;
          const sag = (x: number) => 1.93 - 0.12 * (1 - (x / 3) ** 2);
          bar(matte, [x0, sag(x0), z], [x0 + 1, sag(x0 + 1), z], 0.012, PAINT.white);
        }
      }
      for (let k = 0; k < 6; k += 1) {
        const x = -2.4 + k * 0.95 + 0.1 * Math.sin(k * 3 + variant);
        const z = k % 2 === 0 ? -0.22 : 0.22;
        const long = (k + variant) % 3 === 0;
        const h = long ? 0.75 : 0.5;
        const top = 1.93 - 0.12 * (1 - (x / 3) ** 2);
        bx(matte, x, top - h / 2, z, long ? 0.45 : 0.6, h, 0.015, CLOTHES[(k * 3 + variant) % CLOTHES.length]!, [0, 0, 0.04 * Math.sin(k + variant)]);
      }
    },
  };
}

function bike(paint: string): Recipe {
  return {
    range: "small",
    build: ({ matte, metal }) => {
      for (const z of [-0.52, 0.52]) matte.add(torus(0.33, 0.025, 4, 12), xf(I, { p: [0, 0.34, z], r: [0, Math.PI / 2, 0] }), TOY.rubber);
      const P = (y: number, z: number): [number, number, number] => [0, y, z];
      bar(metal, P(0.34, -0.52), P(0.45, -0.05), 0.035, paint);
      bar(metal, P(0.45, -0.05), P(0.82, -0.12), 0.035, paint);
      bar(metal, P(0.45, -0.05), P(0.8, 0.38), 0.035, paint);
      bar(metal, P(0.82, -0.12), P(0.8, 0.38), 0.035, paint);
      bar(metal, P(0.34, 0.52), P(0.92, 0.42), 0.03, paint);
      bar(metal, P(0.34, -0.52), P(0.82, -0.12), 0.025, paint);
      bx(metal, 0, 0.94, 0.42, 0.5, 0.03, 0.03, PAINT.steelDark);
      bx(matte, 0, 0.88, -0.14, 0.12, 0.05, 0.24, PAINT.black);
      bx(metal, 0, 0.62, 0.62, 0.3, 0.18, 0.22, PAINT.steel);
    },
  };
}

function pottedPlant(flower: string | null): Recipe {
  return {
    range: "small",
    build: ({ matte }) => {
      col(matte, 0, 0, 0, 0.42, 0.2, 0.27, 8, TOY.terracotta);
      col(matte, 0, 0, 0.4, 0.46, 0.29, 0.29, 8, TOY.terracotta);
      blob(matte, 0, 0.72, 0, 0.32, 0.36, 0.32, TOY.leaf, 0);
      blob(matte, 0.12, 0.92, 0.05, 0.2, 0.22, 0.2, TOY.leafDark, 0);
      if (flower) for (let k = 0; k < 5; k += 1) blob(matte, 0.24 * Math.cos(k * 1.3), 0.8 + 0.18 * Math.sin(k * 2.1), 0.24 * Math.sin(k * 1.3), 0.07, 0.07, 0.07, flower, 0);
    },
  };
}

const bench: Recipe = {
  range: "small",
  build: ({ matte, metal }) => {
    for (let k = 0; k < 3; k += 1) bx(matte, 0, 0.46, -0.16 + k * 0.15, 1.7, 0.04, 0.11, PAINT.wood);
    for (let k = 0; k < 2; k += 1) bx(matte, 0, 0.66 + k * 0.16, -0.27, 1.7, 0.1, 0.035, PAINT.wood, [0.15, 0, 0]);
    for (const x of [-0.75, 0.75]) {
      bx(metal, x, 0.23, 0, 0.05, 0.46, 0.45, PAINT.steelDark);
      bx(metal, x, 0.62, -0.28, 0.05, 0.42, 0.05, PAINT.steelDark);
    }
  },
};

const bin: Recipe = {
  range: "small",
  build: ({ metal }) => {
    col(metal, 0, 0, 0, 0.85, 0.27, 0.3, 8, TOY.green);
    col(metal, 0, 0, 0.85, 0.92, 0.32, 0.32, 8, PAINT.steelDark);
  },
};

/* ------------------------------------------------------------------ signal hill */

const yagi: Recipe = {
  range: "tall",
  build: ({ metal, matte, glow }) => {
    bx(matte, 0, 0.15, 0, 0.6, 0.3, 0.6, PAINT.concreteDark);
    col(metal, 0, 0, 0.3, 5.2, 0.05, 0.04, 6, PAINT.steel);
    for (const y of [3.9, 4.6]) {
      bx(metal, 0, y, 0, 0.04, 0.04, 2.2, PAINT.steel);
      for (let k = 0; k < 6; k += 1) bx(metal, 0, y, -0.95 + k * 0.38, 1.05 - k * 0.1, 0.025, 0.025, PAINT.steel);
    }
    blob(glow, 0, 5.25, 0, 0.07, 0.07, 0.07, TOY.lampRed);
  },
};

const tripodDish: Recipe = {
  range: "mid",
  build: ({ metal }) => {
    for (let k = 0; k < 3; k += 1) {
      const a = (k / 3) * Math.PI * 2;
      bar(metal, [Math.cos(a) * 0.7, 0, Math.sin(a) * 0.7], [0, 1.2, 0], 0.05, PAINT.steelDark);
    }
    metal.add(cylinder(12, 1, 0.3), xf(I, { p: [0, 1.55, 0.1], r: [-0.9, 0, 0], s: [0.85, 0.28, 0.85] }), PAINT.white);
    bar(metal, [0, 1.55, 0.1], [0, 2.1, 0.55], 0.03, PAINT.steel);
    bx(metal, 0, 1.2, 0, 0.3, 0.3, 0.3, PAINT.steel);
  },
};

const junctionBox: Recipe = {
  range: "small",
  build: ({ metal, glow }) => {
    col(metal, 0, 0, 0, 0.5, 0.05, 0.05, 5, PAINT.steelDark);
    bx(metal, 0, 0.8, 0, 0.55, 0.65, 0.3, "#8796bc");
    bx(metal, 0, 1.16, 0.02, 0.6, 0.06, 0.36, PAINT.steel);
    blob(glow, 0.18, 1.0, 0.16, 0.025, 0.025, 0.02, TOY.ledGreen);
  },
};

const solarPanel: Recipe = {
  range: "mid",
  build: ({ metal }) => {
    for (const x of [-0.8, 0.8]) {
      col(metal, x, 0.3, 0, 0.75, 0.035, 0.035, 5, PAINT.steel);
      col(metal, x, -0.3, 0, 1.15, 0.035, 0.035, 5, PAINT.steel);
    }
    bx(metal, 0, 0.98, 0, 2.0, 0.05, 1.1, PAINT.steelDark, [0.55, 0, 0]);
    bx(metal, 0, 1.005, 0.012, 1.9, 0.02, 1.0, (p) => colourOf(Math.floor((p.x + 1) * 5) % 2 === 0 ? "#1d2f52" : "#22385f"), [0.55, 0, 0]);
  },
};


/* ------------------------------------------------------------------ the pump station */

const pipeRack: Recipe = {
  range: "mid",
  build: ({ metal }) => {
    for (const x of [-2.6, 0, 2.6]) {
      for (const z of [-0.45, 0.45]) bx(metal, x, 0.6, z, 0.1, 1.2, 0.1, PAINT.steelDark);
      bx(metal, x, 1.15, 0, 0.12, 0.1, 1.0, PAINT.steelDark);
      bx(metal, x, 0.02, 0, 0.3, 0.04, 1.1, PAINT.concreteDark);
    }
    const pipes: [number, string, number][] = [
      [-0.28, PAINT.steel, 0.16],
      [0.02, TOY.yellow, 0.11],
      [0.3, TOY.green, 0.13],
    ];
    for (const [z, paint, r] of pipes) tube(metal, [-3.2, 1.2 + r, z], [3.2, 1.2 + r, z], r, paint, 8);
    for (const x of [-3.0, 1.3]) col(metal, x, 0.3, 1.2, 1.2 + 0.32, 0.17, 0.17, 8, PAINT.steelDark);
  },
};

const valveStand: Recipe = {
  range: "small",
  build: ({ metal }) => {
    col(metal, 0, 0, 0, 0.9, 0.12, 0.12, 8, PAINT.steel);
    col(metal, 0, 0, 0.88, 1.0, 0.17, 0.17, 8, PAINT.steelDark);
    col(metal, 0, 0, 1.0, 1.25, 0.03, 0.03, 4, PAINT.steel);
    metal.add(torus(0.24, 0.025, 4, 12), xf(I, { p: [0, 1.25, 0], r: [Math.PI / 2, 0, 0] }), TOY.red);
    bar(metal, [-0.24, 1.25, 0], [0.24, 1.25, 0], 0.025, TOY.red);
    bar(metal, [0, 1.25, -0.24], [0, 1.25, 0.24], 0.025, TOY.red);
    tube(metal, [0, 0.35, 0], [0.9, 0.35, 0], 0.09, PAINT.steel);
  },
};

const puddle: Recipe = {
  range: "small",
  build: ({ wet }) => {
    disc(wet, 0, 0.018, 0, 1.1, 0.7, TOY.puddle, 10);
    disc(wet, 0.85, 0.019, 0.4, 0.5, 0.38, TOY.puddle, 8, 0.7);
    disc(wet, -0.8, 0.019, -0.3, 0.4, 0.3, TOY.puddle, 8, 1.4);
  },
};

const steamVent: Recipe = {
  range: "small",
  build: ({ metal }) => {
    bx(metal, 0, 0.12, 0, 1.1, 0.24, 1.1, PAINT.steelDark);
    for (let k = 0; k < 5; k += 1) bx(metal, -0.4 + k * 0.2, 0.25, 0, 0.06, 0.03, 0.95, PAINT.grating);
    tube(metal, [0.55, 0.12, 0], [1.3, 0.12, 0], 0.1, PAINT.steel);
  },
};

const pressureVessel: Recipe = {
  range: "mid",
  build: ({ metal }) => {
    tube(metal, [-1.4, 1.0, 0], [1.4, 1.0, 0], 0.62, "#c5cee4", 12);
    blob(metal, -1.4, 1.0, 0, 0.32, 0.62, 0.62, "#c5cee4", 1);
    blob(metal, 1.4, 1.0, 0, 0.32, 0.62, 0.62, "#c5cee4", 1);
    for (const x of [-0.9, 0.9]) bx(metal, x, 0.32, 0, 0.25, 0.64, 1.0, PAINT.steelDark);
    col(metal, 0.3, 0, 1.55, 1.85, 0.08, 0.08, 6, PAINT.steel);
    metal.add(torus(0.14, 0.02, 4, 10), xf(I, { p: [0.3, 1.9, 0], r: [Math.PI / 2, 0, 0] }), TOY.red);
  },
};

/* ------------------------------------------------------------------ the basalt coast */

function basalt(variant: number): Recipe {
  return {
    range: "mid",
    build: ({ matte }) => {
      const n = 6 + (variant % 3);
      for (let k = 0; k < n; k += 1) {
        const a = k * 2.2 + variant;
        const r = k === 0 ? 0 : 0.55 + 0.25 * (k % 3);
        const x = Math.cos(a) * r;
        const z = Math.sin(a) * r;
        const h = 0.5 + 1.6 * (((k * 5 + variant * 3) % 7) / 6) * (k === 0 ? 1.2 : 1);
        const top = h - 0.6;
        matte.add(cylinder(6), xf(I, { p: [x, top / 2 - 0.3 + 0.0, z], r: [0.04 * Math.sin(k), (k * 0.5) % 1, 0.04 * Math.cos(k)], s: [0.42, h, 0.42] }), (p) => colourOf(p.y > top - 0.35 ? TOY.basaltTop : TOY.basalt));
      }
    },
  };
}

const rockPool: Recipe = {
  range: "small",
  build: ({ matte, wet }) => {
    for (let k = 0; k < 7; k += 1) {
      const a = (k / 7) * Math.PI * 2;
      blob(matte, Math.cos(a) * 1.25, 0.08, Math.sin(a) * 0.95, 0.45, 0.28, 0.4, k % 2 ? TOY.basalt : PAINT.rockDark, 0, [0, a, 0]);
    }
    disc(wet, 0, 0.1, 0, 1.05, 0.78, "#202c55", 10);
    blob(matte, 0.3, 0.12, 0.2, 0.12, 0.05, 0.1, TOY.orange, 0);
  },
};

const kelp: Recipe = {
  range: "mid",
  build: ({ wet }) => {
    for (let k = 0; k < 5; k += 1) {
      const a = k * 1.9;
      disc(wet, Math.cos(a) * 1.1, 0.02, Math.sin(a) * 0.8, 0.9 - k * 0.1, 0.35, TOY.kelp, 7, a);
    }
    for (let k = 0; k < 6; k += 1) blob(wet, Math.cos(k * 1.3) * 0.8, 0.03, Math.sin(k * 1.3) * 0.6, 0.07, 0.05, 0.07, "#2f3d69", 0);
  },
};

/* ------------------------------------------------------------------ the launch plaza */

const jersey: Recipe = {
  range: "mid",
  build: ({ matte }) => {
    bx(matte, 0, 0.18, 0, 3.0, 0.36, 0.6, PAINT.concretePale);
    bx(matte, 0, 0.6, 0, 3.0, 0.5, 0.26, PAINT.concretePale);
    bx(matte, 0, 0.36, 0, 3.0, 0.2, 0.42, PAINT.concretePale);
    for (const x of [-1.0, 0, 1.0]) bx(matte, x, 0.62, 0.135, 0.42, 0.14, 0.01, x === 0 ? TOY.red : PAINT.white);
  },
};

const floodTower: Recipe = {
  range: "tall",
  build: ({ metal, matte, glow }) => {
    bx(matte, 0, 0.3, 0, 1.4, 0.6, 1.4, PAINT.concreteDark);
    // A tapering three-leg lattice to 14 m.
    const legs = [0, 1, 2].map((k) => (k / 3) * Math.PI * 2 + Math.PI / 2);
    const at = (a: number, y: number): [number, number, number] => {
      const r = 0.55 - 0.3 * (y / 14);
      return [Math.cos(a) * r, y, Math.sin(a) * r];
    };
    for (const a of legs) bar(metal, at(a, 0.6), at(a, 14), 0.09, PAINT.steel);
    for (let y = 1.6; y < 14; y += 1.7) {
      for (let k = 0; k < 3; k += 1) bar(metal, at(legs[k]!, y), at(legs[(k + 1) % 3]!, y + 0.85), 0.04, PAINT.steel);
    }
    bx(metal, 0, 14.1, 0.2, 2.0, 0.12, 1.0, PAINT.grating);
    for (let r = 0; r < 2; r += 1) {
      for (let c = 0; c < 3; c += 1) {
        const x = -0.66 + c * 0.66;
        const y = 14.65 + r * 0.6;
        bx(metal, x, y, 0.45, 0.58, 0.5, 0.28, PAINT.steelDark, [-0.25, 0, 0]);
        bx(glow, x, y - 0.01, 0.6, 0.48, 0.4, 0.02, TOY.warmHot, [-0.25, 0, 0]);
      }
    }
    blob(glow, 0, 15.6, -0.1, 0.09, 0.09, 0.09, TOY.lampRed);
  },
};

const workLamp: Recipe = {
  range: "tall",
  build: ({ metal, glow }) => {
    bx(metal, 0, 0, -0.1, 0.42, 0.3, 0.2, PAINT.steelDark);
    bx(glow, 0, 0, 0.01, 0.34, 0.22, 0.02, TOY.warmHot);
  },
};

const aviationLight: Recipe = {
  range: "tall",
  build: ({ metal, glow }) => {
    col(metal, 0, 0, -0.1, 0.1, 0.12, 0.12, 6, PAINT.steelDark);
    blob(glow, 0, 0.22, 0, 0.16, 0.16, 0.16, TOY.lampRed);
  },
};

const generator: Recipe = {
  range: "mid",
  build: ({ metal, matte, glow }) => {
    bx(matte, 0, 0.08, 0, 2.3, 0.16, 1.1, PAINT.steelDark);
    bx(metal, 0, 0.75, 0, 2.2, 1.2, 1.0, TOY.yellow);
    bx(metal, 1.11, 0.75, 0, 0.02, 0.9, 0.8, PAINT.steelDark);
    for (let k = 0; k < 6; k += 1) bx(metal, 1.12, 0.42 + k * 0.13, 0, 0.02, 0.04, 0.76, PAINT.steel);
    col(metal, -0.7, -0.25, 1.35, 2.0, 0.07, 0.07, 6, PAINT.steelDark);
    bx(metal, -0.2, 1.0, 0.505, 0.5, 0.36, 0.02, PAINT.steelDark);
    blob(glow, -0.32, 1.06, 0.52, 0.03, 0.03, 0.02, TOY.ledGreen);
    blob(glow, -0.12, 1.06, 0.52, 0.03, 0.03, 0.02, TOY.warm);
    for (const x of [-0.8, 0.8]) for (const z of [-0.55, 0.55]) col(matte, x, z, 0, 0.3, 0.15, 0.15, 8, TOY.rubber);
  },
};

const cableReel: Recipe = {
  range: "small",
  build: ({ matte }) => {
    for (const z of [-0.45, 0.45]) matte.add(cylinder(12), xf(I, { p: [0, 0.75, z], r: [Math.PI / 2, 0, 0], s: [0.75, 0.08, 0.75] }), PAINT.wood);
    matte.add(cylinder(10), xf(I, { p: [0, 0.75, 0], r: [Math.PI / 2, 0, 0], s: [0.55, 0.84, 0.55] }), TOY.rubber);
    matte.add(cylinder(8), xf(I, { p: [0, 0.75, 0], r: [Math.PI / 2, 0, 0], s: [0.12, 1.0, 0.12] }), PAINT.woodDark);
  },
};

const fuelCart: Recipe = {
  range: "mid",
  build: ({ metal, matte }) => {
    tube(metal, [0, 1.0, -1.4], [0, 1.0, 1.2], 0.62, PAINT.white, 12);
    blob(metal, 0, 1.0, -1.4, 0.62, 0.62, 0.25, PAINT.white, 1);
    blob(metal, 0, 1.0, 1.2, 0.62, 0.62, 0.25, PAINT.white, 1);
    tube(metal, [0, 1.0, -0.4], [0, 1.0, 0.2], 0.635, TOY.red, 12);
    bx(metal, 0, 0.35, 0, 1.0, 0.12, 2.8, PAINT.steelDark);
    bar(metal, [0, 0.35, 1.4], [0, 0.3, 2.3], 0.08, PAINT.steelDark);
    for (const x of [-0.72, 0.72]) metal.add(cylinder(10), xf(I, { p: [x, 0.36, -0.2], r: [0, 0, Math.PI / 2], s: [0.36, 0.22, 0.36] }), TOY.rubber);
    col(metal, 0, 0.6, 1.6, 1.78, 0.1, 0.1, 6, PAINT.steelDark);
    bx(matte, 0, 0.18, 2.3, 0.1, 0.36, 0.1, PAINT.steelDark);
  },
};

/* ------------------------------------------------------------------ the beacons and the roads */

const beaconKit: Recipe = {
  range: "mid",
  build: ({ matte, metal, glow }) => {
    // A pale pad round the mast with a red ring, the kit's cabinet and a solar panel.
    disc(matte, 0, 0.025, 0, 2.3, 2.3, PAINT.concretePale, 16);
    matte.add(torus(1.85, 0.09, 3, 24), xf(I, { p: [0, 0.03, 0], r: [Math.PI / 2, 0, 0], s: [1, 1, 0.15] }), TOY.coral);
    for (let k = 0; k < 8; k += 1) {
      const a = (k / 8) * Math.PI * 2;
      bx(matte, Math.cos(a) * 2.12, 0.035, Math.sin(a) * 2.12, 0.34, 0.02, 0.12, k % 2 ? TOY.yellow : PAINT.black, [0, -a, 0]);
    }
    // Cabinet (east), panel (west), a conduit between them under the pad's edge.
    bx(metal, 2.75, 0.5, 0, 0.5, 1.0, 0.75, "#c1cbe2");
    bx(metal, 2.75, 1.03, 0, 0.58, 0.06, 0.84, PAINT.steelDark);
    bx(metal, 2.505, 0.75, 0, 0.02, 0.12, 0.6, TOY.coral);
    blob(glow, 2.495, 0.9, 0.2, 0.03, 0.03, 0.03, TOY.ledGreen);
    blob(glow, 2.495, 0.9, -0.2, 0.03, 0.03, 0.03, TOY.coralLight);
    tube(metal, [2.5, 0.06, 0], [0.65, 0.06, 0], 0.05, PAINT.black);
    for (const z of [-0.5, 0.5]) col(metal, -2.9, z, 0, 0.9, 0.04, 0.04, 5, PAINT.steel);
    for (const z of [-0.5, 0.5]) col(metal, -2.5, z, 0, 0.55, 0.04, 0.04, 5, PAINT.steel);
    bx(metal, -2.7, 0.78, 0, 0.9, 0.04, 1.4, "#1d2f52", [0, 0, -0.6]);
  },
};

const streetLamp: Recipe = {
  range: "tall",
  build: ({ metal, matte, glow }) => {
    bx(matte, 0, 0.1, 0, 0.5, 0.2, 0.5, PAINT.concreteDark);
    col(metal, 0, 0, 0.2, 6.6, 0.09, 0.06, 6, "#394874");
    bar(metal, [0, 6.4, 0], [0, 6.75, 0.6], 0.06, "#394874");
    bar(metal, [0, 6.75, 0.6], [0, 6.78, 1.5], 0.06, "#394874");
    bx(metal, 0, 6.72, 1.55, 0.36, 0.14, 0.62, "#2c3965");
    bx(glow, 0, 6.64, 1.55, 0.26, 0.02, 0.48, TOY.warmHot);
  },
};

const bollard: Recipe = {
  range: "mid",
  build: ({ matte }) => {
    bx(matte, 0, 0.5, 0, 0.14, 1.0, 0.14, (p) => colourOf(p.y > 0.72 && p.y < 0.86 ? TOY.red : PAINT.white));
  },
};

/** The catalogue: every kind the dressing places. */
const PROPS = {
  ...CAMP,
  driftwood,
  buoy,
  planks,
  "tyre-stack": tyreStack,
  "tyre-pile": tyrePile,
  "drums-a": drums(0),
  "drums-b": drums(1),
  "drums-c": drums(2),
  "tool-cart": toolCart,
  "car-lift": carLift,
  "oil-stain": oilStain,
  "jerry-cans": jerryCans,
  workbench,
  cone: trafficCone,
  pallets,
  "picnic-table": picnicTable,
  "washing-line-a": washingLine(0),
  "washing-line-b": washingLine(1),
  "washing-line-c": washingLine(2),
  "bike-coral": bike(TOY.coral),
  "bike-teal": bike(TOY.teal),
  "bike-yellow": bike(TOY.yellow),
  "pot-green": pottedPlant(null),
  "pot-coral": pottedPlant(TOY.coralLight),
  "pot-yellow": pottedPlant(TOY.yellow),
  bench,
  bin,
  yagi,
  "tripod-dish": tripodDish,
  "junction-box": junctionBox,
  "solar-panel": solarPanel,
  "pipe-rack": pipeRack,
  "valve-stand": valveStand,
  puddle,
  "steam-vent": steamVent,
  "pressure-vessel": pressureVessel,
  "basalt-a": basalt(0),
  "basalt-b": basalt(1),
  "basalt-c": basalt(2),
  "rock-pool": rockPool,
  kelp,
  jersey,
  "flood-tower": floodTower,
  "work-lamp": workLamp,
  "aviation-light": aviationLight,
  generator,
  "cable-reel": cableReel,
  "fuel-cart": fuelCart,
  "beacon-kit": beaconKit,
  "street-lamp": streetLamp,
  bollard,
} satisfies Record<string, Recipe>;

export type PropKind = keyof typeof PROPS;
export const PROP_KINDS = Object.keys(PROPS) as PropKind[];

export function propRange(kind: PropKind): PropRange {
  return PROPS[kind].range;
}

/** Surfaces (roughness, metalness) by builder. */
const SURFACE = { matte: [0.86, 0], metal: [0.45, 0.45], wet: [0.16, 0] } as const;

export interface BuiltParts {
  /** The lit parts (position, normal, color, aSurface), or null. */
  solid: BufferGeometry | null;
  /** The unlit parts (position, normal, color), or null. */
  glow: BufferGeometry | null;
}

/** Merges a kit's builders: the lit parts with their surfaces, and the glow. */
export function buildKit(kit: Kit): BuiltParts {
  const parts: BufferGeometry[] = [];
  for (const key of ["matte", "metal", "wet"] as const) {
    if (kit[key].vertexCount === 0) continue;
    const [roughness, metalness] = SURFACE[key];
    parts.push(withSurface(kit[key].build(), roughness, metalness));
  }
  const solid = parts.length === 0 ? null : parts.length === 1 ? parts[0]! : mergeGeometries(parts, false);
  if (parts.length > 1) for (const p of parts) p.dispose();
  solid?.computeBoundingSphere();
  const glow = kit.glow.vertexCount > 0 ? kit.glow.build() : null;
  return { solid, glow };
}

/** A kind's geometry (built fresh: the caller owns it). */
export function buildProp(kind: PropKind): BuiltParts {
  const kit = newKit();
  PROPS[kind].build(kit);
  return buildKit(kit);
}
