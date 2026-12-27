/**
 * The open world's sim events → a gamepad rumble (game/input/haptics.ts presets). Pure: OpenPlay
 * passes how far the event was, whether your strike was a heavy, the vehicle you drive and how
 * far you just fell, and plays what this returns.
 */
import type { campaign } from "@lofi/game-core";
import type { RumblePreset } from "@/game/input/haptics";
import { bossShake } from "./boss-view";
import { crashShake } from "./drive-view";

export interface OpenFeel {
  /** Metres from you to where it happened (0: on you, or nowhere in particular). */
  distance: number;
  /** Your strike that landed was a heavy. */
  heavy: boolean;
  /** The vehicle you drive (-1: on foot). */
  car: number;
  /** For a landing: metres dropped since the top of the jump or fall. */
  fall: number;
}

export interface Rumble {
  preset: RumblePreset;
  amount: number;
}

/** A fall this far (m) lands hard; HARD_LANDING_M + 8 m is the hardest. */
const HARD_LANDING_M = 3.5;
/** Your hits on a foe further than this (m) aren't yours to feel (a blast's far off). */
const HIT_FELT_M = 10;
/** A player-hurt of this much is the full thump (the player has 100 hp). */
const HURT_FULL = 40;

export function openRumble(e: campaign.WorldEvent, f: OpenFeel): Rumble | null {
  switch (e.kind) {
    case "foe-hit":
      return f.distance < HIT_FELT_M ? { preset: f.heavy ? "heavy-hit-dealt" : "light-hit-dealt", amount: 1 } : null;
    case "foe-stagger":
    case "weak-spot":
      return f.distance < HIT_FELT_M ? { preset: "heavy-hit-dealt", amount: 1 } : null;
    case "player-hurt":
      return { preset: "hurt", amount: (e.amount ?? HURT_FULL / 2) / HURT_FULL };
    case "perfect-dodge":
      return { preset: "perfect-dodge", amount: 1 };
    case "block":
      return { preset: "block", amount: 1 };
    case "guard-break":
      return { preset: "guard-break", amount: 1 };
    case "explode":
      return { preset: "explosion", amount: f.distance };
    case "crash":
    case "ram":
      return e.index === f.car && f.car >= 0 ? { preset: "car-crash", amount: crashShake(e.speed ?? 0) } : null;
    case "wreck":
      return e.index === f.car && f.car >= 0 ? { preset: "car-crash", amount: 1 } : null;
    case "land":
      return f.fall >= HARD_LANDING_M ? { preset: "landing-hard", amount: (f.fall - HARD_LANDING_M) / 8 } : null;
    case "container-land":
    case "seal-close": {
      const k = bossShake(e, f.distance);
      return k > 0.05 ? { preset: "boss-slam", amount: k } : null;
    }
    case "boss-phase":
    case "boss-defeated":
      return { preset: "boss-phase", amount: 1 };
    case "player-dead":
      return { preset: "death", amount: 1 };
    case "pickup":
    case "fragment":
    case "cache":
    case "trial-checkpoint":
      return { preset: "pickup-tick", amount: 1 };
    // Fishing: the bite tugs (felt before it's seen), the hook bites back, a run pulls, a snap jolts.
    case "fish-bite":
      return { preset: "block", amount: 1 };
    case "fish-hook":
      return { preset: "light-hit-dealt", amount: 1 };
    case "fish-run":
      return { preset: "hurt", amount: 0.1 };
    case "fish-catch":
      return { preset: "heavy-hit-dealt", amount: 1 };
    case "fish-lost":
      return e.text === "snap" ? { preset: "guard-break", amount: 1 } : null;
    case "trial-medal":
      return { preset: "boss-phase", amount: 1 };
    default:
      return null;
  }
}
