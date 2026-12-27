/**
 * Where you are, as sound (pure; zones.test.mts): the ambience beds' weights at a point (waves
 * along the beaches by the distance to the shoreline, the sea on the cliffs, the wind on Signal
 * Hill by height, the industrial hum round the Motor Pool and the Container Yard, the Pump
 * Station's pumps, the harbour by the piers, the caves, the plaza, insects in the palms), the
 * music's family by district, the districts to preload (yours and its neighbours), and the
 * footstep surface from the ground's class or the structure underfoot.
 */
import { campaign } from "@lofi/game-core";

type Chapter = Pick<campaign.ChapterWorld, "districts" | "landmarks" | "piers">;

export const AMBIENCE_BEDS = [
  "amb-beach-waves",
  "amb-sea-cliffs",
  "amb-wind-hill",
  "amb-palms-insects",
  "amb-industrial-hum",
  "amb-harbour",
  "amb-caves",
  "amb-launch-plaza",
  "amb-pump-station",
] as const;
export type AmbienceBed = (typeof AMBIENCE_BEDS)[number];
export type BedWeights = Record<AmbienceBed, number>;

export function zeroWeights(): BedWeights {
  return Object.fromEntries(AMBIENCE_BEDS.map((b) => [b, 0])) as BedWeights;
}

/** What the beds need to know about a point (m; coast: signed distance to the shoreline, + inland; ground: the GROUND class). */
export interface ZoneProbe {
  x: number;
  y: number;
  z: number;
  /** The terrain's height there (m). */
  ground: number;
  coast: number;
  groundClass: number;
}

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
/** 1 within `inner` m of a point, falling to 0 at `outer`. */
const near = (d: number, inner: number, outer: number): number => clamp01(1 - (d - inner) / Math.max(1e-6, outer - inner));

const MM = 0.001;
const INDUSTRIAL: readonly campaign.Ch1DistrictId[] = ["motor-pool", "container-yard"];

interface Centre {
  x: number;
  z: number;
  r: number;
}

/** The chapter's places the beds key on, in metres (looked up once). */
export interface ZoneMap {
  industrial: Centre[];
  pump: Centre | null;
  plaza: Centre | null;
  hill: Centre | null;
  caves: Centre | null;
  /** Pier midpoints. */
  piers: { x: number; z: number }[];
  /** Each district's middle and reach, for the music and the preload. */
  districts: { id: string; name: string; x: number; z: number; r: number }[];
}

export function zoneMap(chapter: Chapter): ZoneMap {
  const centre = (id: string): Centre | null => {
    const d = chapter.districts.find((x) => x.id === id);
    return d ? { x: d.centre.x * MM, z: d.centre.z * MM, r: d.radius * MM } : null;
  };
  const caves = chapter.landmarks.find((l) => l.id === "sea-caves");
  return {
    industrial: INDUSTRIAL.map(centre).filter((c): c is Centre => c !== null),
    pump: centre("pump-station"),
    plaza: centre("launch-plaza"),
    hill: centre("signal-hill"),
    caves: caves ? { x: caves.x * MM, z: caves.z * MM, r: 30 } : null,
    piers: chapter.piers.map((p) => ({ x: ((p.a.x + p.b.x) / 2) * MM, z: ((p.a.z + p.b.z) / 2) * MM })),
    districts: chapter.districts.map((d) => ({ id: d.id, name: d.name, x: d.centre.x * MM, z: d.centre.z * MM, r: d.radius * MM })),
  };
}

/** Under this height (m) the shore is a beach (waves wash in); over it, cliffs (the sea booms below). */
const CLIFF_HEIGHT = 5;

/** The beds' weights at a point (0..1 each; not normalised: each bed is its own layer). */
export function bedWeights(map: ZoneMap, p: ZoneProbe, out: BedWeights = zeroWeights()): BedWeights {
  const dist = (c: { x: number; z: number }) => Math.hypot(p.x - c.x, p.z - c.z);
  // The sea: loud at the waterline, still there 60 m up the beach, gone ~140 m inland; in the water, all round you.
  const shore = near(Math.max(0, p.coast), 8, 140) ** 0.8;
  const cliffy = clamp01((p.ground - CLIFF_HEIGHT) / 6);
  out["amb-beach-waves"] = shore * (1 - cliffy);
  out["amb-sea-cliffs"] = shore * cliffy * 0.9;
  // The wind: up high (by your height), strongest on Signal Hill's top.
  const hill = map.hill ? near(dist(map.hill), map.hill.r * 0.5, map.hill.r * 2.5) : 0;
  out["amb-wind-hill"] = Math.max(clamp01((p.y - 22) / 30), hill);
  let hum = 0;
  for (const c of map.industrial) hum = Math.max(hum, near(dist(c), c.r * 0.55, c.r * 1.6));
  out["amb-industrial-hum"] = hum;
  out["amb-pump-station"] = map.pump ? near(dist(map.pump), map.pump.r * 0.5, map.pump.r * 1.7) : 0;
  out["amb-launch-plaza"] = map.plaza ? near(dist(map.plaza), map.plaza.r * 0.45, map.plaza.r * 1.25) : 0;
  out["amb-caves"] = map.caves ? near(dist(map.caves), map.caves.r, map.caves.r * 3) : 0;
  let harbour = 0;
  for (const pier of map.piers) harbour = Math.max(harbour, near(dist(pier), 12, 70));
  out["amb-harbour"] = harbour * (1 - cliffy);
  // Insects in the palms: on soft ground, low, away from the machines and the open sea.
  const soft = p.groundClass === campaign.GROUND.grass || p.groundClass === campaign.GROUND.dirt || p.groundClass === campaign.GROUND.sand || p.groundClass === campaign.GROUND.dirtRoad;
  out["amb-palms-insects"] = (soft ? 0.85 : 0.35) * (1 - Math.max(hum, out["amb-pump-station"], out["amb-launch-plaza"] * 0.8)) * (1 - shore * 0.5) * (1 - clamp01((p.y - 30) / 20));
  return out;
}

/* ------------------------------------------------------------------ music and preload */

export type MusicFamily = "coast" | "industrial" | "hill" | "launch";

export const DISTRICT_FAMILY: Readonly<Record<string, MusicFamily>> = {
  "crash-beach": "coast",
  lighthouse: "coast",
  "motor-pool": "industrial",
  "container-yard": "industrial",
  "pump-station": "industrial",
  "signal-hill": "hill",
  "crew-quarters": "hill",
  "launch-plaza": "launch",
};

/** The district a point belongs to: within its reach (+15 m) the nearest; else null (open country). */
export function districtIdAt(map: ZoneMap, x: number, z: number): string | null {
  let best: string | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const d of map.districts) {
    const dist = Math.hypot(d.x - x, d.z - z);
    if (dist <= d.r + 15 && dist < bestD) {
      best = d.id;
      bestD = dist;
    }
  }
  return best;
}

/** The music's family at a point: its district's, else the nearest district's (by the edge of its reach), else the coast near the sea. */
export function musicFamilyAt(map: ZoneMap, x: number, z: number, coast: number): MusicFamily {
  const here = districtIdAt(map, x, z);
  if (here) return DISTRICT_FAMILY[here] ?? "hill";
  if (coast < 40) return "coast";
  let best: string | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const d of map.districts) {
    const edge = Math.hypot(d.x - x, d.z - z) - d.r;
    if (edge < bestD) {
      best = d.id;
      bestD = edge;
    }
  }
  return (best && DISTRICT_FAMILY[best]) || "hill";
}

/** The district you're in (or nearest) and any whose edge is within `reach` m (a car covers it in four seconds, a bed loads in one): what to preload. */
export function preloadDistricts(map: ZoneMap, x: number, z: number, reach = 130): string[] {
  const edge = (d: { x: number; z: number; r: number }) => Math.hypot(d.x - x, d.z - z) - d.r;
  const sorted = [...map.districts].sort((a, b) => edge(a) - edge(b));
  return sorted.filter((d, i) => i === 0 || edge(d) <= reach).map((d) => d.id);
}

/** The ambience beds a district needs (its own, and what its surroundings call for). */
export const DISTRICT_BEDS: Readonly<Record<string, readonly AmbienceBed[]>> = {
  "crash-beach": ["amb-beach-waves", "amb-harbour", "amb-palms-insects"],
  lighthouse: ["amb-sea-cliffs", "amb-wind-hill"],
  "motor-pool": ["amb-industrial-hum", "amb-palms-insects"],
  "container-yard": ["amb-industrial-hum", "amb-beach-waves"],
  "crew-quarters": ["amb-palms-insects", "amb-wind-hill"],
  "signal-hill": ["amb-wind-hill", "amb-palms-insects"],
  "pump-station": ["amb-pump-station", "amb-palms-insects"],
  "launch-plaza": ["amb-launch-plaza", "amb-sea-cliffs", "amb-wind-hill"],
};

/* ------------------------------------------------------------------ footsteps */

export type Surface = "sand" | "grass" | "concrete" | "metal" | "wood" | "water";

/** The footstep surface for a GROUND class. */
export function groundSurface(code: number): Surface {
  switch (code) {
    case campaign.GROUND.sand:
    case campaign.GROUND.wetSand:
    case campaign.GROUND.seabed:
      return "sand";
    case campaign.GROUND.grass:
      return "grass";
    case campaign.GROUND.dirt:
    case campaign.GROUND.dirtRoad:
      return "grass";
    default:
      return "concrete";
  }
}

/** The footstep surface on a structure of this kind (a greybox block by its block kind). */
export function structureSurface(kind: string, block: string | null): Surface {
  if (kind === "block") {
    switch (block) {
      case "containers":
      case "crane":
      case "crane-boom":
      case "relay-mast":
      case "antenna":
      case "fuel-pump":
      case "wreck":
      case "gate-beam":
        return "metal";
      case "debris":
        return "wood";
      default:
        return "concrete";
    }
  }
  switch (kind) {
    case "hut":
    case "lifeguard":
    case "lookout":
    case "stall":
    case "boat":
    case "crate":
    case "cairn":
      return "wood";
    case "tank":
    case "tower":
    case "gantry":
    case "hangar":
    case "pipe":
    case "stack":
    case "shed":
    case "plane":
    case "rocket":
    case "launch-pad":
    case "windsock":
      return "metal";
    default:
      return "concrete";
  }
}

/**
 * Distance (m) per footstep at a ground speed (m/s): a walk's long, easy stride to a sprint's
 * quick one. 1.5 m/s: ~0.95 m (a step every ~0.63 s); 6 m/s: ~1.6 m (~0.27 s).
 */
export function strideAt(speed: number): number {
  return 0.75 + Math.max(0, Math.min(8, speed)) * 0.14;
}
