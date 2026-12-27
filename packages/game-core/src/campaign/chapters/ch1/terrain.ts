/**
 * Chapter 1, "The Silent Beacon": the terrain as control data for terrain-gen.ts.
 *
 * A 1024 x 1024 m field of 2 m cells (512 x 512), centred on the origin; water at y = 0. The
 * island fills about ±450 m:
 *
 *   north      basalt cliffs, 25-35 m, and the headland (to z ≈ -455) holding Launch Plaza on
 *              a 25 m plateau: Blast Gate (0, -250), the sunken Rocket Dock (0, -330), the
 *              rocket and its gantry (0, -410)
 *   interior   a plateau tilting up from the south and east lowlands (2-8 m) to the north
 *              (20-30 m), with low hills; Signal Hill (peak 58 m) at (-240, -20)
 *   south-east Thaw Cove on Meltwater Cove's wadeable lagoon (300, 360), a spit to its east
 *   west       West Bay's beach (~(-355, 120)); rocky bluffs north of it
 *   north-east a rocky shore below the lighthouse (330, -330), sea stacks on islets offshore
 *   north-west cliffs cut by three sea-cave coves (-340, -360)
 *   south      dunes behind the beach
 *
 * Roads (roads.ts), all flattened ~9 m wide: the Coast Road, Launch Avenue and the Pipeline
 * Road are paved (12% at most); the lighthouse spur, the pipeline track, the beach track and
 * the Signal Hill switchback are dirt (the switchback 18%).
 */
import type { RoadSpec } from "../../roads";
import type { SunkenSpec, TerrainSpec } from "../../terrain-gen";
import { CH1_DISTRICTS } from "./districts";

const m = (metres: number): number => Math.round(metres * 1000);
const c = (x: number, z: number, r: number) => ({ x: m(x), z: m(z), r: m(r) });
const pts = (list: readonly (readonly [number, number])[]) => list.map(([x, z]) => ({ x: m(x), z: m(z) }));

/** The field: 512 x 512 cells of 2 m, from -512 m to +512 m on both axes. */
export const CH1_CELL_MILLI = 2000;
export const CH1_CELLS = 512;
export const CH1_ORIGIN_MILLI = -(CH1_CELLS * CH1_CELL_MILLI) / 2;
export const CH1_WATER_MILLI = 0;

/** The Rocket Dock: a sunken bay 34 m across in the plaza, 4 m deep, a ramp down from the south and the north. */
export const CH1_ROCKET_DOCK: SunkenSpec = {
  id: "rocket-dock",
  minX: m(-17),
  maxX: m(17),
  minZ: m(-347),
  maxZ: m(-313),
  floor: m(21),
  ramps: [
    { a: { x: 0, z: m(-313) }, b: { x: 0, z: m(-295) }, halfWidth: m(4) },
    { a: { x: 0, z: m(-347) }, b: { x: 0, z: m(-365) }, halfWidth: m(4) },
  ],
};

const paved = (id: string, name: string, points: readonly (readonly [number, number])[]): RoadSpec => ({
  id,
  name,
  surface: "asphalt",
  halfWidthMilli: m(4.5),
  shoulderMilli: m(8),
  maxGradePermille: 120,
  points: pts(points),
});

const dirt = (id: string, name: string, points: readonly (readonly [number, number])[], grade = 120): RoadSpec => ({
  id,
  name,
  surface: "dirt",
  halfWidthMilli: m(4),
  shoulderMilli: m(7),
  maxGradePermille: grade,
  points: pts(points),
});

/** The roads, in the order they're laid (a later one meets an earlier one at its height). */
export const CH1_ROADS: readonly RoadSpec[] = [
  paved("launch-avenue", "Launch Avenue", [
    [60, 222],
    [57, 120],
    [40, -20],
    [20, -130],
    [5, -200],
    [0, -252],
  ]),
  paved("coast-road", "Coast Road", [
    [292, 352],
    [322, 270],
    [338, 160],
    [325, 40],
    [312, -70],
    [282, -168],
    [235, -225],
    [150, -262],
    [70, -264],
    [22, -256],
  ]),
  paved("pipeline-road", "Pipeline Road", [
    [282, 36],
    [200, 24],
    [120, 4],
    [40, -20],
    [-40, -30],
    [-100, -24],
    [-125, -20],
  ]),
  dirt("lighthouse-spur", "Lighthouse Spur", [
    [235, -225],
    [282, -268],
    [322, -318],
  ]),
  // Up Signal Hill's east face in three legs, the two hairpins true U-turns (11 m and 9 m round).
  dirt(
    "signal-hill-road",
    "Signal Hill Road",
    [
      [-125, -20],
      [-165, -100],
      [-171.3, -105.5],
      [-179.7, -104.9],
      [-185.2, -98.6],
      [-184.6, -90.2],
      [-192, -5],
      [-195.2, 1.1],
      [-201.7, 3.2],
      [-207.8, 0],
      [-209.9, -6.6],
      [-225, -35],
    ],
    180,
  ),
  dirt("pipeline-track", "Pipeline Track", [
    [-330, 185],
    [-230, 150],
    [-132, 96],
    [-92, 10],
    [-96, -90],
    [-130, -160],
    [-150, -200],
    [-122, -262],
    [-82, -300],
    [-50, -300],
  ]),
  dirt("beach-track", "Beach Track", [
    [285, 366],
    [220, 362],
    [130, 378],
    [20, 395],
    [-100, 385],
    [-210, 340],
    [-290, 265],
    [-330, 185],
  ]),
];

export const CH1_TERRAIN: TerrainSpec = {
  cellMilli: CH1_CELL_MILLI,
  cellsX: CH1_CELLS,
  cellsZ: CH1_CELLS,
  originXMilli: CH1_ORIGIN_MILLI,
  originZMilli: CH1_ORIGIN_MILLI,
  waterMilli: CH1_WATER_MILLI,
  seaFloorMilli: m(-14),
  maxHeightMilli: m(90),
  coast: {
    lobes: [
      c(0, 20, 400), // the main body
      c(300, -250, 110), // north-east (the lighthouse)
      c(-300, -260, 115), // north-west (the sea caves)
      c(290, 290, 125), // south-east (Thaw Cove)
      c(415, 350, 40), // the spit east of Meltwater Cove
      c(325, 425, 30), // the spit south-west of it
      c(-290, 300, 120), // south-west
      c(370, 40, 65), // the east bulge (Motor Pool's shore)
      c(-40, -385, 75), // the headland
      c(40, -385, 75),
      c(0, -400, 60),
    ],
    bays: [
      c(375, 400, 45), // Meltwater Cove
      c(-440, 120, 90), // West Bay
      c(-330, -388, 15), // sea-cave coves
      c(-397, -332, 14),
      c(-276, -382, 13),
    ],
    noise: [
      { wavelength: m(150), amplitude: m(12), salt: 201 },
      { wavelength: m(60), amplitude: m(6), salt: 206 },
      { wavelength: m(23), amplitude: m(3), salt: 202 },
    ],
  },
  inland: {
    base: m(13),
    tiltX: 0,
    tiltZ: -30,
    patches: [
      // The east lowlands, south of the Coast Road's climb.
      { x: [m(150), m(400)], z: [m(-200), m(100)], h: m(-3) },
    ],
    bumps: [
      { ...c(-240, -20, 140), h: m(45) }, // Signal Hill
      { ...c(0, -380, 120), h: m(3) }, // the headland's rise
      { ...c(-300, -320, 130), h: m(9) }, // the north-west heights over the sea caves
      { ...c(150, -120, 90), h: m(5) },
      { ...c(-60, 180, 80), h: m(4) },
      { ...c(200, 200, 70), h: m(3) },
      { ...c(-200, 250, 80), h: m(3) },
      { ...c(130, -330, 70), h: m(3) },
    ],
    rolling: { wavelength: m(90), amplitude: m(2.5), salt: 203, fromCoast: m(30), toCoast: m(120) },
    dunes: { wavelength: m(26), amplitude: m(4), salt: 204, zone: { z: [m(250), m(330)], x: [m(330), m(260)], h: 0 }, fromCoast: m(8), toCoast: m(30), fadeCoast: m(110) },
  },
  profile: {
    shelfOut: m(70),
    shallowOut: m(18),
    shallowDepth: m(2.5),
    beachTop: m(1.8),
    beachWidth: m(25),
    blendTo: m(90),
    cliffFoot: m(-2),
    cliffWidth: m(10),
  },
  cliffs: [
    { z: [m(-200), m(-290)], weight: 1000 }, // the north coast
    { x: [m(-330), m(-395)], z: [m(90), m(30)], weight: 700 }, // the west bluffs
  ],
  beaches: [c(-400, 120, 60)],
  lagoons: [{ x: m(375), z: m(400), inner: m(26), outer: m(46), floor: -600, deep: m(-2.6) }],
  islets: [
    { ...c(398, -362, 8), top: m(2.5), skirt: m(6) },
    { ...c(418, -298, 7), top: m(2.5), skirt: m(6) },
    { ...c(362, -394, 9), top: m(2.5), skirt: m(6) },
    { ...c(436, -240, 7), top: m(2.2), skirt: m(6) },
  ],
  pads: CH1_DISTRICTS.map((d) => d.pad),
  roads: CH1_ROADS,
  sunken: [CH1_ROCKET_DOCK],
  dirt: { wavelength: m(60), amplitude: 1000, salt: 205, threshold: 350 },
};
