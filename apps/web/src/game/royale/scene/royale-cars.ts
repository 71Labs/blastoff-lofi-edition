/**
 * The match's cars as drawn: the open world's car models and layout (scene/vehicle-models.ts; both
 * games' cars are the same size) with what only the Royale asks for, the chase camera's arm and the
 * view test's sphere. Pure numbers, no three.js.
 */
import { openWorld, royale } from "@lofi/game-core";
import { carLayout, type CarLayout } from "../../scene/vehicle-models";

export type VehicleKind = royale.VehicleKind;
export const VEHICLE_KINDS: readonly VehicleKind[] = royale.VEHICLE_KIND_NAMES;

/** How far from the camera (m) a car is drawn with its near model, per tier; further, the far copy. */
export const CAR_NEAR_DISTANCE: Readonly<Record<"low" | "medium" | "high", number>> = { low: 30, medium: 45, high: 70 };

/** The chase camera at the wheel: its arm, and its lift over the shoulder line (m). */
const CHASE: Readonly<Record<VehicleKind, readonly [arm: number, lift: number]>> = {
  sports: [6.8, 1],
  muscle: [6.8, 1],
  suv: [7.4, 1.3],
  pickup: [7.4, 1.3],
  truck: [10.5, 2.4],
};

export interface RoyaleCar extends CarLayout {
  chaseArm: number;
  chaseLift: number;
  /** Its size (m). */
  length: number;
  height: number;
  /** The view test's sphere: its centre this high, its radius (m). */
  sphereY: number;
  radius: number;
}

const cars = new Map<VehicleKind, RoyaleCar>();

export function royaleCar(kind: VehicleKind): RoyaleCar {
  let car = cars.get(kind);
  if (!car) {
    const { lengthMilli, widthMilli, heightMilli } = royale.vehicleSpec(royale.ROYALE_RULES_V1, kind);
    const [chaseArm, chaseLift] = CHASE[kind];
    car = { ...carLayout(openWorld.OPEN_WORLD_VEHICLE_RULES_V1, kind), chaseArm, chaseLift, length: lengthMilli / 1000, height: heightMilli / 1000, sphereY: heightMilli / 2000, radius: Math.hypot(lengthMilli, widthMilli, heightMilli) / 2000 };
    cars.set(kind, car);
  }
  return car;
}

/** The car's turn rate (radians a second, + to the left, as three.js yaw) for the sim's speed and steer. */
export function turnRate(rules: royale.RoyaleRules, speed: number, steer: number, kind?: royale.VehicleKind): number {
  return (royale.vehicleTurn(rules, speed, steer, kind) * Math.PI * 2 * rules.simHz) / royale.VEHICLE_HEADING_STEPS;
}
