/**
 * The five kinds of car as drawn: which model each kind wears and where things sit in it. Pure
 * numbers, no three.js: open-world/open-vehicles.ts and vehicle-assets.tsx draw from them.
 *
 *   models   the realistic GLBs (public/models/world/car-<kind>.glb, and -far.glb: the
 *            same parts simplified, drawn with the near model's material). Each stands on y = 0,
 *            nose toward +z, at its real size (MODEL_SIZE, from world-models.json).
 *   fit      every model is scaled on each axis to its kind's size in the sim (vehicleSpec's
 *            length, width and height), so what you see is what the capsule collides with.
 *   layout   in the car's frame once fitted (metres; +z forward, +x the car's left, +y up, the
 *            origin on the ground under its centre): the driver's seat and how big a driver is
 *            drawn there, the steering wheel the hands reach for, the engine the smoke leaves,
 *            the tyres the dust comes off, the axle the body leans about, the glass cut out of
 *            the closed models' windows, and the blob shadow.
 *
 * The roster draws everyone 2.3 m tall (actors/tuning DISPLAY_HEIGHT), taller than these real
 * cars allow, so a driver is drawn smaller, sized to sit under the roof with the head and
 * shoulders in the side windows. Left-hand drive: the driver sits on the car's left.
 */
import { openWorld } from "@lofi/game-core";
import { asset } from "@/game/asset";

export type VehicleKind = Exclude<openWorld.VehicleKind, "boat">;

export const VEHICLE_KINDS: readonly VehicleKind[] = ["sports", "muscle", "suv", "pickup", "truck"];

/** Each kind's near model and its far copy. */
export const CAR_MODEL_URLS: Readonly<Record<VehicleKind, { near: string; far: string }>> = {
  sports: { near: asset("/models/world/car-sports.glb"), far: asset("/models/world/car-sports-far.glb") },
  muscle: { near: asset("/models/world/car-muscle.glb"), far: asset("/models/world/car-muscle-far.glb") },
  suv: { near: asset("/models/world/car-suv.glb"), far: asset("/models/world/car-suv-far.glb") },
  pickup: { near: asset("/models/world/car-pickup.glb"), far: asset("/models/world/car-pickup-far.glb") },
  truck: { near: asset("/models/world/car-truck.glb"), far: asset("/models/world/car-truck-far.glb") },
};

/** Each model's own size as built (m): w across (x), h tall (y), d long (z). world-models.json's `size`. */
const MODEL_SIZE: Readonly<Record<VehicleKind, { w: number; h: number; d: number }>> = {
  sports: { w: 2.07, h: 1.386, d: 4.5 },
  muscle: { w: 1.951, h: 1.441, d: 4.8 },
  suv: { w: 2.4, h: 2.417, d: 4.8 },
  pickup: { w: 2.374, h: 2.092, d: 5.4 },
  truck: { w: 3.0, h: 3.718, d: 8.5 },
};

/**
 * Where a seated driver's hips sit above its feet-origin at full size (m): the body is placed so
 * its hips land on the seat (actors/seat-rig.ts bends the legs and arms round them).
 */
const DRIVER_HIP_HEIGHT = 1.1;
/** The roster's display height (actors/tuning DISPLAY_HEIGHT), for the seat rig's shares. */
const DISPLAY_HEIGHT = 2.3;

/**
 * What a car window's glass looks like in its model's colour map (sRGB), for the models whose
 * windows are painted on a closed hull: inside `box` (model metres), a texel this far bluer and
 * greener than red, between these values and under this saturation is glass, cut out so you see
 * the driver (and the hull's darkened inside) through it.
 */
export interface GlassKey {
  box: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
  /** g − r and b − r at least these. */
  green: number;
  blue: number;
  /** max(r, g, b) within these. */
  minValue: number;
  maxValue: number;
  /** max − min under this. */
  saturation: number;
}

/** Points measured on each model (model metres, before the fit): see the file's header. */
interface ModelPoints {
  /** The driver's hips, on the seat. */
  seat: { x: number; y: number; z: number };
  /** The steering wheel's rim, where the hands go. */
  wheel: { y: number; z: number };
  /** The driver's scale (1: the roster's 2.3 m). */
  driverScale: number;
  /** The engine: where a hurt car's smoke leaves. */
  engine: { y: number; z: number };
  /** The tyres: their centre lines (± x), the rearmost axle (z), their radius. */
  tyreX: number;
  rearAxle: number;
  tyreRadius: number;
  /** The closed models' window glass (null: the model has open windows and a cabin inside). */
  glass: GlassKey | null;
}

const BLUE_GLASS = { green: 0.03, blue: 0.03, minValue: 0.12, maxValue: 0.6, saturation: 1 };

const POINTS: Readonly<Record<VehicleKind, ModelPoints>> = {
  // A low coupé with a modelled cabin and open windows.
  sports: {
    seat: { x: 0.37, y: 0.4, z: -0.3 },
    wheel: { y: 0.9, z: 0.31 },
    driverScale: 0.55,
    engine: { y: 0.85, z: 1.55 },
    tyreX: 0.85,
    rearAxle: -1.27,
    tyreRadius: 0.37,
    glass: null,
  },
  // A 70s coupé, open windows, a bench of a seat.
  muscle: {
    seat: { x: 0.38, y: 0.56, z: -0.2 },
    wheel: { y: 0.91, z: 0.33 },
    driverScale: 0.58,
    engine: { y: 0.95, z: 1.7 },
    tyreX: 0.8,
    rearAxle: -1.18,
    tyreRadius: 0.33,
    glass: null,
  },
  // An off-roader on big tyres with a roof rack: a closed hull, its windows painted on.
  suv: {
    seat: { x: 0.45, y: 0.99, z: -0.05 },
    wheel: { y: 1.55, z: 0.62 },
    driverScale: 0.68,
    engine: { y: 1.3, z: 1.75 },
    tyreX: 0.95,
    rearAxle: -1.44,
    tyreRadius: 0.5,
    glass: { ...BLUE_GLASS, box: { minX: -1.15, maxX: 1.15, minY: 1.42, maxY: 2.15, minZ: -2.3, maxZ: 1.35 } },
  },
  // A double-cab pickup with a load bed.
  pickup: {
    seat: { x: 0.45, y: 0.9, z: 0.42 },
    wheel: { y: 1.45, z: 1.0 },
    driverScale: 0.68,
    engine: { y: 1.15, z: 2.1 },
    tyreX: 0.95,
    rearAxle: -1.36,
    tyreRadius: 0.46,
    glass: { ...BLUE_GLASS, box: { minX: -1.12, maxX: 1.12, minY: 1.3, maxY: 1.97, minZ: -0.35, maxZ: 1.6 } },
  },
  // A 6x6 cargo truck: the cab high up front over the front axle, a tarp over the bed. Its
  // glass is grey, not blue: anything grey enough in the cab's window band (its mirrors stand
  // outside the box).
  truck: {
    seat: { x: 0.55, y: 1.94, z: 3.0 },
    wheel: { y: 2.55, z: 3.55 },
    driverScale: 0.85,
    engine: { y: 1.6, z: 3.6 },
    tyreX: 1.1,
    rearAxle: -2.52,
    tyreRadius: 0.74,
    glass: { box: { minX: -1.18, maxX: 1.18, minY: 2.4, maxY: 3.3, minZ: 2.6, maxZ: 4.25 }, green: -0.06, blue: -0.03, minValue: 0.2, maxValue: 0.8, saturation: 0.14 },
  },
};

/** A point in the car's frame (m). */
export interface CarPoint {
  x: number;
  y: number;
  z: number;
}

/** A kind of car as drawn, in its own frame once fitted to the sim's size (see the header). */
export interface CarLayout {
  kind: VehicleKind;
  /** The model's scale on each axis to the sim's size. */
  fit: CarPoint;
  /** The driver's feet-origin, under the hips on the seat (where the body is placed). */
  feet: CarPoint;
  driverScale: number;
  /** The seat rig's hand goal (shares of the scaled body's height from its feet-origin: up and forward). */
  hands: { y: number; z: number };
  engine: CarPoint;
  /** Where the dust leaves the back tyres (each side), on the ground. */
  dust: readonly CarPoint[];
  /** The body leans about this height: the axles. */
  pivot: number;
  /** The blob shadow's half width and half length. */
  shadow: { x: number; z: number };
  /** The glass key, its box fitted (null for the models with open windows). */
  glass: GlassKey | null;
}

const layouts = new WeakMap<object, Map<VehicleKind, CarLayout>>();

/** A kind's layout for these rules (cached per rules' kinds table). */
export function carLayout(rules: Readonly<openWorld.VehicleRules>, kind: VehicleKind): CarLayout {
  let byKind = layouts.get(rules.kinds);
  if (!byKind) {
    byKind = new Map();
    layouts.set(rules.kinds, byKind);
  }
  const cached = byKind.get(kind);
  if (cached) return cached;
  const spec = openWorld.vehicleSpec(rules, kind);
  const model = MODEL_SIZE[kind];
  const p = POINTS[kind];
  const length = spec.lengthMilli / 1000;
  const width = spec.widthMilli / 1000;
  const height = spec.heightMilli / 1000;
  const fit = { x: width / model.w, y: height / model.h, z: length / model.d };
  const s = p.driverScale;
  const seat = { x: p.seat.x * fit.x, y: p.seat.y * fit.y, z: p.seat.z * fit.z };
  const feet = { x: seat.x, y: seat.y - DRIVER_HIP_HEIGHT * s, z: seat.z };
  const span = s * DISPLAY_HEIGHT;
  const glass = p.glass
    ? {
        ...p.glass,
        box: {
          minX: p.glass.box.minX * fit.x,
          maxX: p.glass.box.maxX * fit.x,
          minY: p.glass.box.minY * fit.y,
          maxY: p.glass.box.maxY * fit.y,
          minZ: p.glass.box.minZ * fit.z,
          maxZ: p.glass.box.maxZ * fit.z,
        },
      }
    : null;
  const layout: CarLayout = {
    kind,
    fit,
    feet,
    driverScale: s,
    hands: { y: (p.wheel.y * fit.y - feet.y) / span, z: (p.wheel.z * fit.z - feet.z) / span },
    engine: { x: 0, y: p.engine.y * fit.y, z: p.engine.z * fit.z },
    dust: [
      { x: p.tyreX * fit.x, y: 0, z: p.rearAxle * fit.z },
      { x: -p.tyreX * fit.x, y: 0, z: p.rearAxle * fit.z },
    ],
    pivot: p.tyreRadius * fit.y,
    shadow: { x: width / 2 + 0.25, z: length / 2 + 0.35 },
    glass,
  };
  byKind.set(kind, layout);
  return layout;
}
