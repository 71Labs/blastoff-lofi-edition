/**
 * Chapter 1, "The Silent Beacon": where the crew starts, the six beacons it relights and where
 * the vehicles wait (the sim spawns them there: campaign/sim.ts). Structures keep clear of every
 * one of these points (structures.ts RESERVED_CLEAR_MILLI).
 *
 * `aim` is an aim step (input.ts AIM_VECTORS, 256 a turn) the spawn faces: the crew starts
 * looking at the rocket.
 */
import { aimToward } from "../../../open-world/imath";
import { type VehicleKind, headingAimStep } from "../../../open-world/vehicles";
import type { Ch1DistrictId } from "./districts";

const m = (metres: number): number => Math.round(metres * 1000);

/** The rocket on the headland: what the start looks toward. */
export const CH1_ROCKET_AT = { x: 0, z: m(-410) };

export interface Spawn {
  id: string;
  x: number;
  z: number;
  aim: number;
}

export interface Beacon {
  id: string;
  /** The district it stands in; the order is the story's. */
  district: Ch1DistrictId;
  name: string;
  x: number;
  z: number;
}

export type { VehicleKind } from "../../../open-world/vehicles";

export interface VehicleSpot {
  id: string;
  kind: VehicleKind;
  /** The district it waits in (null: out in the wild). */
  district: Ch1DistrictId | null;
  x: number;
  z: number;
  /** The way it faces: a vehicle heading (open-world/vehicles.ts: 4096 a turn, 0 faces +z, 1024 +x). */
  heading: number;
  /** The same as an aim step (256 a turn). */
  aim: number;
}

const toward = (x: number, z: number, tx: number, tz: number): number => aimToward(tx - x, tz - z);

export const CH1_START: Spawn = { id: "start", x: m(304), z: m(346), aim: toward(m(304), m(346), CH1_ROCKET_AT.x, CH1_ROCKET_AT.z) };

export const CH1_BEACONS: readonly Beacon[] = [
  { id: "beacon-crash-beach", district: "crash-beach", name: "Thaw Cove beacon", x: m(280), z: m(354) },
  { id: "beacon-motor-pool", district: "motor-pool", name: "Motor Pool beacon", x: m(306), z: m(66) },
  { id: "beacon-signal-hill", district: "signal-hill", name: "Signal Hill beacon", x: m(-238), z: m(-24) },
  { id: "beacon-crew-quarters", district: "crew-quarters", name: "Crew Quarters beacon", x: m(20), z: m(-8) },
  { id: "beacon-pump-station", district: "pump-station", name: "Pump Station beacon", x: m(-160), z: m(-200) },
  { id: "beacon-blast-gate", district: "launch-plaza", name: "Blast Gate beacon", x: m(0), z: m(-262) },
];

function spot(id: string, kind: VehicleKind, district: Ch1DistrictId | null, x: number, z: number, heading: number): VehicleSpot {
  return { id, kind, district, x: m(x), z: m(z), heading, aim: headingAimStep(heading) };
}

/**
 * Where the vehicles wait: 14 cars (2 sports, 3 muscle, 3 SUVs, 4 pickups, 2 trucks) parked on
 * the flat shoulders beside the roads (their sides clear of the carriageway), facing along them,
 * and 2 boats. Each is checked by the chapter's tests (test/campaign-vehicles.test.ts): it sits
 * on ground (or water) its kind can be on, can drive 25 m straight out, and stands 5 m clear of
 * every solid (structures.ts RESERVED_CLEAR_MILLI), so it changes nothing in the layout.
 *
 *   Motor Pool      a row of six on the Coast Road's west shoulder facing north, two trucks on
 *                   the east shoulder by the hangars
 *   Thaw Cove     at the foot of the Coast Road, a short walk from the start
 *   Crew Quarters   by the crossroads (Launch Avenue, the Pipeline Road)
 *   Pump Station    on the pipeline track (dirt): the SUV faces south, toward Signal Hill's road
 *   boats           alongside Meltwater Cove's pier (the lagoon is 0.6 m deep, the boat's least
 *                   depth 0.5 m), and in the westmost sea-cave cove under the north-west cliffs
 */
export const CH1_VEHICLE_SPOTS: readonly VehicleSpot[] = [
  spot("car-motor-pool-1", "sports", "motor-pool", 323.4, 79.7, 2144),
  spot("car-motor-pool-2", "muscle", "motor-pool", 322.2, 72.0, 2143),
  spot("car-motor-pool-3", "muscle", "motor-pool", 321.1, 64.2, 2140),
  spot("car-motor-pool-4", "suv", "motor-pool", 320.0, 56.4, 2135),
  spot("car-motor-pool-5", "pickup", "motor-pool", 319.0, 48.6, 2128),
  spot("car-motor-pool-6", "pickup", "motor-pool", 318.0, 40.8, 2120),
  spot("car-motor-pool-truck-1", "truck", "motor-pool", 336.7, 73.8, 2144),
  spot("car-motor-pool-truck-2", "truck", "motor-pool", 332.4, 43.1, 2124),
  spot("car-crash-beach-1", "sports", "crash-beach", 298.6, 354.4, 1816),
  spot("car-crash-beach-2", "pickup", "crash-beach", 286.8, 345.8, 1810),
  spot("car-crew-quarters-1", "muscle", "crew-quarters", 34.2, -11.2, 2143),
  spot("car-crew-quarters-2", "suv", "crew-quarters", 49.4, -25.0, 2919),
  spot("car-pump-station-1", "pickup", "pump-station", -141.6, -192.1, 2255),
  spot("car-pump-station-2", "suv", "pump-station", -142.2, -205.4, 3952),
  spot("boat-coconut-cove", "boat", "crash-beach", 351.9, 391.0, 683),
  spot("boat-sea-caves", "boat", null, -330, -382, 2048),
];
