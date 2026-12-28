/**
 * The royale's match events → a gamepad rumble (game/input/haptics.ts presets): your hits landing
 * (a headshot or a knockout heavier), hits on you by the damage, rams and crashes you're in by how
 * hard, a car wrecked near you as a blast by distance, your landing from the drop, being knocked
 * out, and your pickups. Pure; RoyaleAudio plays what it returns, with the sounds' context.
 */
import type { royale } from "@lofi/game-core";
import type { RumblePreset } from "../../input/haptics";
import { impactStrength, type SoundContext } from "./royale-sounds";

export interface RoyaleRumble {
  preset: RumblePreset;
  amount: number;
}

/** Shield and health lost in one hit that make the full thump (a body has 100 + 100). */
const HURT_FULL = 60;

export function royaleRumble(event: royale.RoyaleEvent, ctx: SoundContext): RoyaleRumble | null {
  switch (event.kind) {
    case "hit": {
      // A ram's hit comes with its own "ram" event, felt there.
      if (event.ram !== undefined) return null;
      if (event.vehicle !== undefined) {
        // Your shot on a car, or a shot your car soaked.
        if (event.who === ctx.you) return { preset: "light-hit-dealt", amount: 1 };
        if (event.target === ctx.you) return { preset: "hurt", amount: 0.15 };
        return null;
      }
      if (event.who === ctx.you) return { preset: event.head ? "heavy-hit-dealt" : "light-hit-dealt", amount: 1 };
      if (event.target === ctx.you) return { preset: "hurt", amount: (event.shield + event.health) / HURT_FULL };
      return null;
    }
    case "knockout":
      if (event.victim === ctx.you) return { preset: "death", amount: 1 };
      if (event.by === ctx.you) return { preset: "heavy-hit-dealt", amount: 1 };
      return null;
    case "ram":
      if (event.target === ctx.you) return { preset: "hurt", amount: event.damage / HURT_FULL };
      if (event.who === ctx.you) return { preset: "car-crash", amount: 0.3 + 0.7 * impactStrength(event.speed) };
      return null;
    case "crash": {
      const mine = event.who === ctx.you || ctx.driverOf?.(event.other) === ctx.you;
      return mine ? { preset: "car-crash", amount: impactStrength(event.speed) } : null;
    }
    case "vehicle":
      // A wreck goes up in a burst: a blast by how far it is (the one you're in, on you).
      return event.action === "wreck" ? { preset: "explosion", amount: ctx.carDistance?.(event.vehicle) ?? Number.POSITIVE_INFINITY } : null;
    case "land":
      return event.who === ctx.you ? { preset: "landing-hard", amount: 0.6 } : null;
    case "pickup":
      return event.who === ctx.you ? { preset: "pickup-tick", amount: 1 } : null;
    default:
      return null;
  }
}
