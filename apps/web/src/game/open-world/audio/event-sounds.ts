/**
 * The sim's events → the open world's sounds (pure; event-sounds.test.mts). Each play names its
 * id (the manifest's), its group, where it sounds (`at`: the hero's own sounds unpanned; the rest
 * where it happened: the event's place, a foe, a vehicle, an interactable, a jump pad, a lift),
 * its level and pitch, and a delay. The runtime plays the ones the manifest has and, when none
 * of an event's plays is there, the old placeholder cue (objects-view eventCue, foes-view
 * foeCue, boss-view bossCue), or a synth for the ones that matter (crashes).
 *
 * Loops that follow the state (a barrel's fuse, a valve turning, a lift's motor, the zipline, a
 * drone's rotor, the Frosttusk's engine, hoist and steam, other cars' engines) aren't here: the
 * runtime keeps them on while the state says so.
 */
import type { campaign } from "@lofi/game-core";
import type { MixGroup } from "./mix";

export type SoundAt = "own" | "event" | "foe" | "vehicle" | "interactable" | "pad" | "lift" | "beacon";

export interface SoundPlay {
  id: string;
  group: MixGroup;
  at: SoundAt;
  /** 0..1 before the group's level and the manifest's trim. */
  volume: number;
  rate: number;
  /** Seconds from now. */
  delay: number;
}

export interface EventContext {
  /** The vehicle you drive (-1 on foot). */
  car: number;
  /** The strike that landed this tick was a heavy. */
  heavy: boolean;
  vehicleKind(i: number): string | undefined;
  foeKind(i: number): campaign.FoeKind | undefined;
  doorStyle(i: number): campaign.DoorStyle | undefined;
  interactableKind(i: number): campaign.InteractableKind | undefined;
}

const play = (id: string, group: MixGroup, at: SoundAt, volume = 1, rate = 1, delay = 0): SoundPlay => ({ id, group, at, volume, rate, delay });

/** Light crashes under this (mm/s) for a ram or a crash; the heavy ones over it. */
const HEAVY_HIT_MILLI = 9000;

/** The flags that switch lights on (a floodlight's clunk and hum where it is). */
const LIGHT_FLAGS: ReadonlySet<string> = new Set(["blast-gate-floodlights", "lighthouse-lamp", "relay-mast-lights", "pier-lights", "undercroft-valve"]);

export function soundsForEvent(e: campaign.WorldEvent, c: EventContext): SoundPlay[] {
  switch (e.kind) {
    /* ---------------------------------------------------------------- vehicles */
    case "vehicle-enter": {
      if (c.vehicleKind(e.index) === "boat") return [play("veh-start", "vehicle", "vehicle", 0.7, 1.15, 0.2)];
      return [play("veh-door-open", "vehicle", "vehicle", 0.8), play("veh-door-close", "vehicle", "vehicle", 0.9, 1, 0.55), play("veh-start", "vehicle", "vehicle", 0.85, 1, 0.85)];
    }
    case "vehicle-exit":
      if (c.vehicleKind(e.index) === "boat") return [];
      return [play("veh-door-open", "vehicle", "vehicle", 0.8), play("veh-door-close", "vehicle", "vehicle", 0.9, 1, 0.5)];
    case "ram":
    case "crash": {
      const speed = e.speed ?? 0;
      const heavy = speed >= HEAVY_HIT_MILLI;
      const volume = Math.min(1, 0.4 + speed / 16000);
      if (c.vehicleKind(e.index) === "boat") return [play("boat-slap", "vehicle", "vehicle", volume, heavy ? 0.8 : 1)];
      return [play(heavy ? "veh-crash-heavy" : "veh-crash-light", "vehicle", "vehicle", volume, 1)];
    }
    case "beach":
      return [play("boat-slap", "vehicle", "vehicle", 0.9, 0.8), play("veh-land-thud", "vehicle", "vehicle", 0.6, 1.1)];
    case "wreck":
      return [play("veh-wreck-explode", "vehicle", "vehicle", 1, 1)];

    /* ---------------------------------------------------------------- traversal (yours) */
    case "land":
      // The drop is the runtime's to judge (soft or hard): it swaps the id.
      return [play("land-soft", "foley", "own", 0.8)];
    case "ladder-grab":
    case "ladder-top":
    case "ladder-bottom":
      return [play("ladder-step", "foley", "own", 0.75)];
    case "ledge-grab":
      return [play("ledge-grab", "foley", "own", 0.85)];
    case "mantle":
      return [play("mantle", "foley", "own", 0.8)];
    case "zip-attach":
      return [play("zipline-attach", "foley", "own", 0.9)];
    case "zip-end":
    case "zip-let-go":
      return [play("zipline-release", "foley", "own", 0.85)];
    case "pad-launch":
      return [play("jump-pad", "object", "pad", 1)];
    case "lift-arrive":
      return [play("lift-arrive", "object", "lift", 0.85)];

    /* ---------------------------------------------------------------- world objects */
    case "door-open":
    case "door-close": {
      const style = c.doorStyle(e.index);
      if (style === "blast-gate") return [play("blast-gate-move", "object", "event", 1)];
      // Cracked rock giving way: a deep crumble.
      if (style === "cracked") return e.kind === "door-open" ? [play("crate-break", "object", "event", 1, 0.55)] : [];
      if (style === "gate") return [play("gate-chain", "object", "event", 0.9, e.kind === "door-open" ? 1 : 0.92)];
      return [play(e.kind === "door-open" ? "door-metal-open" : "door-metal-close", "object", "event", 0.9)];
    }
    case "interact": {
      const kind = c.interactableKind(e.index);
      if (kind === "lever") return [play("lever-pull", "object", "interactable", 0.9)];
      if (kind === "valve") return [play("lever-pull", "object", "interactable", 0.7, 0.7)];
      return [];
    }
    case "flag":
      return e.amount === 1 && e.id && LIGHT_FLAGS.has(e.id) ? [play("floodlight-on", "object", "own", 0.8, 1, 0.25)] : [];
    case "crate-break":
      return [play("crate-break", "object", "event", 0.95)];
    case "explode":
      return [play("barrel-explode", "object", "event", 1)];
    case "pickup":
      return [play("scrap-pickup", "object", "own", 0.75)];
    case "fragment":
      return [play("fragment-pickup", "object", "own", 0.85)];
    case "cache":
      return [play("cache-open", "object", "interactable", 0.9)];
    case "tin":
      return [play("cache-open", "object", "interactable", 1, 0.85)];
    case "outpost":
      return [play("beacon-rest", "object", "interactable", 0.9, 1.2)];
    case "flask-start":
      return [play("flask-drink", "foley", "own", 0.85)];
    case "audio-log":
      return [play("log-static", "object", "interactable", 0.8)];
    case "beacon-lit":
      return [play("beacon-ignite", "object", "beacon", 1)];
    case "rest":
      return [play("beacon-rest", "object", "beacon", 0.85)];

    /* ---------------------------------------------------------------- your staff */
    case "strike":
      if (e.id === "heavy") return [play("staff-swing-heavy", "combat", "own", 0.85)];
      return [play("staff-swing-light", "combat", "own", 0.7)];
    case "foe-hit": {
      const kind = c.foeKind(e.index);
      const big = kind === "haulback" || kind === "dockwarden";
      return [play(c.heavy ? "staff-hit-heavy" : "staff-hit-metal", big ? "boss" : "combat", "event", 0.9, big ? 0.85 : 1)];
    }
    case "dodge":
      return [play("roll", "foley", "own", 0.75)];
    case "perfect-dodge":
      return [play("perfect-dodge", "combat", "own", 0.85)];
    case "reflect":
      return [play("bolt-reflect", "combat", "event", 0.95)];

    /* ---------------------------------------------------------------- the foes */
    case "foe-swing": {
      const kind = c.foeKind(e.index);
      if (kind === "sentry") return [play("sentry-swing", "combat", "foe", 0.85)];
      if (kind === "crusher") return [play("crusher-charge", "boss", "foe", 0.95)];
      if (kind === "dockwarden") {
        if (e.text === "vents") return [play("vent-erupt", "boss", "foe", 1)];
        return [play("dockwarden-sweep", "boss", "foe", 1, e.text === "charge" ? 0.85 : 1)];
      }
      return [];
    }
    case "bolt":
      return [play("drone-bolt", "combat", "foe", 0.85)];
    case "block":
      return [play("crusher-block", "boss", "foe", 0.95)];
    case "guard-break":
      return [play("crusher-guard-break", "boss", "foe", 1)];
    case "boss-start":
      return c.foeKind(e.index) === "dockwarden" ? [play("dockwarden-roar", "boss", "foe", 1)] : c.foeKind(e.index) === "haulback" ? [play("haulback-engine", "boss", "foe", 0.9, 1.25)] : [];
    case "boss-move":
      if (c.foeKind(e.index) === "dockwarden" && e.text === "vents") return [play("vent-rumble", "boss", "foe", 1)];
      if (c.foeKind(e.index) === "dockwarden" && e.text === "sweep") return [play("dockwarden-roar", "boss", "foe", 0.7, 1.15)];
      return [];
    case "boss-phase":
      return c.foeKind(e.index) === "dockwarden" ? [play("dockwarden-roar", "boss", "foe", 1, 0.9)] : [];
    case "container-land":
      return [play("container-drop", "boss", "event", 1)];
    case "boss-defeated":
      return [play("boss-collapse", "boss", "foe", 1, c.foeKind(e.index) === "crusher" ? 1.2 : 1)];
    case "seal-close":
      return [play("shutter-slam", "boss", "foe", 1)];
    case "seal-open":
      return [play("shutter-open", "boss", "foe", 0.9)];

    /* ---------------------------------------------------------------- trials and fishing (yours) */
    case "trial-start":
      return [play("fragment-pickup", "object", "own", 0.7, 0.8)];
    case "trial-checkpoint":
      return [play("fragment-pickup", "object", "own", 0.75, 1.2)];
    case "trial-reset":
    case "trial-quit":
      return [play("lever-pull", "object", "own", 0.5, 0.8)];
    case "fish-cast":
      return [play("staff-swing-light", "foley", "own", 0.6, 1.25)];
    case "fish-land":
      return [play("swim-stroke", "foley", "own", 0.45, 1.5)];
    case "fish-bite":
      // The bite: a splash at the float, loud enough to turn round for.
      return [play("splash-out", "foley", "own", 0.95, 1.25), play("swim-stroke", "foley", "own", 0.7, 1.1, 0.12)];
    case "fish-hook":
      return [play("zipline-attach", "foley", "own", 0.55, 1.4)];
    case "fish-run":
      return [play("swim-stroke", "foley", "own", 0.8, 0.85)];
    case "fish-catch":
      return [play("splash-out", "foley", "own", 0.8), play("scrap-pickup", "object", "own", 0.6, 1, 0.25)];
    case "fish-lost":
      return e.text === "snap" ? [play("staff-hit-metal", "foley", "own", 0.45, 1.6)] : e.text === "reeled-in" ? [] : [play("swim-stroke", "foley", "own", 0.5, 0.9)];
    default:
      return [];
  }
}

/** A landing's id by how far you fell (m). */
const HARD_LANDING = 3.5;
export function landingId(fall: number): string {
  return fall >= HARD_LANDING ? "land-hard" : "land-soft";
}
