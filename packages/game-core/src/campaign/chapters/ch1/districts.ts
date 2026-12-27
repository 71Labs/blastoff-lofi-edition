/**
 * Chapter 1, "The Silent Beacon": the districts of the island. Each sits on a pad flattened at
 * an authored height (the terrain generator flattens it; the district's structures stand on it).
 * Coordinates in mm: origin at the island's centre, x east, -z north (toward the sea and the
 * rocket), y up; the water is at 0.
 */
import type { PadSpec } from "../../terrain-gen";

export type Ch1DistrictId =
  | "crash-beach"
  | "motor-pool"
  | "container-yard"
  | "crew-quarters"
  | "signal-hill"
  | "pump-station"
  | "launch-plaza"
  | "lighthouse";

export interface District {
  id: Ch1DistrictId;
  name: string;
  /** What it is, for the map and the briefing. */
  blurb: string;
  /** Its middle (mm) and how far it reaches (mm): "in the district" and the map's ring. */
  centre: { x: number; z: number };
  radius: number;
  /** The flattened pad it stands on (its height is the district's ground level). */
  pad: PadSpec;
  /** Where the map writes its name (mm). */
  label: { text: string; x: number; z: number };
}

/** A named place on the map that isn't a district (no pad). */
export interface Landmark {
  id: string;
  name: string;
  x: number;
  z: number;
}

const m = (metres: number): number => Math.round(metres * 1000);

function circlePad(id: Ch1DistrictId, x: number, z: number, radius: number, height: number, margin: number, ground: PadSpec["ground"]): PadSpec {
  return { id, shape: "circle", x: m(x), z: m(z), radius: m(radius), height: m(height), margin: m(margin), ground };
}

function rectPad(id: Ch1DistrictId, minX: number, maxX: number, minZ: number, maxZ: number, height: number, margin: number, ground: PadSpec["ground"]): PadSpec {
  return { id, shape: "rect", minX: m(minX), maxX: m(maxX), minZ: m(minZ), maxZ: m(maxZ), height: m(height), margin: m(margin), ground };
}

function district(id: Ch1DistrictId, name: string, blurb: string, x: number, z: number, radius: number, pad: PadSpec, label?: [number, number]): District {
  return { id, name, blurb, centre: { x: m(x), z: m(z) }, radius: m(radius), pad, label: { text: name, x: m(label?.[0] ?? x), z: m(label?.[1] ?? z) } };
}

export const CH1_DISTRICTS: readonly District[] = [
  district(
    "crash-beach",
    "Thaw Cove",
    "Where the ice let Lofi go: fishing huts on Meltwater Cove, with a pier.",
    300,
    360,
    60,
    circlePad("crash-beach", 300, 360, 28, 1.8, 20, "sand"),
    [300, 330],
  ),
  district(
    "motor-pool",
    "Motor Pool",
    "The island's garage: hangars, fuel and the vehicles, where the Coast Road and the Pipeline Road meet.",
    320,
    40,
    60,
    rectPad("motor-pool", 270, 370, 0, 80, 9, 25, "concrete"),
  ),
  district(
    "container-yard",
    "Container Yard",
    "Stacks of shipping containers under a crane, where Launch Avenue begins.",
    60,
    220,
    70,
    rectPad("container-yard", 0, 120, 175, 265, 6.5, 25, "concrete"),
  ),
  district(
    "crew-quarters",
    "Crew Quarters",
    "The launch crew's village, on Launch Avenue with the rocket ahead.",
    40,
    -20,
    65,
    circlePad("crew-quarters", 40, -20, 52, 13.5, 30, "dirt"),
  ),
  district(
    "signal-hill",
    "Signal Hill",
    "The island's peak and its relay mast, up a switchback road.",
    -240,
    -20,
    40,
    circlePad("signal-hill", -240, -20, 22, 58, 14, "concrete"),
    [-240, -50],
  ),
  district(
    "pump-station",
    "Pump Station",
    "The pumps that feed the launch site, on the pipeline track.",
    -150,
    -200,
    50,
    rectPad("pump-station", -185, -115, -235, -165, 19, 25, "concrete"),
  ),
  district(
    "launch-plaza",
    "Launch Plaza",
    "The headland: the Blast Gate, the sunken Rocket Dock and the rocket on its gantry.",
    0,
    -338,
    110,
    rectPad("launch-plaza", -60, 60, -438, -238, 25, 30, "concrete"),
  ),
  district(
    "lighthouse",
    "Lighthouse",
    "A lighthouse on the rocky north-east shore, sea stacks below.",
    330,
    -330,
    40,
    circlePad("lighthouse", 330, -330, 22, 22, 18, "concrete"),
  ),
];

export const CH1_LANDMARKS: readonly Landmark[] = [
  { id: "coconut-cove", name: "Meltwater Cove", x: m(378), z: m(412) },
  { id: "west-bay", name: "West Bay", x: m(-385), z: m(125) },
  { id: "sea-caves", name: "Sea Caves", x: m(-340), z: m(-360) },
  { id: "sea-stacks", name: "Sea Stacks", x: m(395), z: m(-320) },
  { id: "south-dunes", name: "South Dunes", x: m(-60), z: m(370) },
  { id: "blast-gate", name: "Blast Gate", x: m(0), z: m(-250) },
  { id: "rocket-dock", name: "Rocket Dock", x: m(0), z: m(-330) },
];

export function ch1District(id: Ch1DistrictId): District {
  const d = CH1_DISTRICTS.find((x) => x.id === id);
  if (!d) throw new Error(`chapter 1: no district ${id}`);
  return d;
}
