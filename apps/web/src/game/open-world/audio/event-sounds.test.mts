import { campaign } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { landingId, soundsForEvent, type EventContext } from "./event-sounds";
import { ALL_SPEC_IDS } from "./spec-ids";

const ctx = (more: Partial<EventContext> = {}): EventContext => ({
  car: -1,
  heavy: false,
  vehicleKind: () => "sports",
  foeKind: () => "sentry",
  doorStyle: () => "door",
  interactableKind: () => "lever",
  ...more,
});
const ids = (e: campaign.WorldEvent, c = ctx()) => soundsForEvent(e, c).map((p) => p.id);

describe("the sim's events → sounds", () => {
  it("only ever names ids from the spec", () => {
    const kinds = ["sentry", "drone", "crusher", "haulback", "dockwarden"] as const;
    const styles = ["door", "gate", "blast-gate"] as const;
    const things = ["door", "lever", "valve", "cache", "log", "beacon"] as const;
    const vehicles = ["sports", "truck", "boat"];
    for (const kind of campaign.PLAYER_MODES.length ? (["land", "ladder-grab", "ladder-top", "ladder-bottom", "ladder-let-go", "ledge-grab", "ledge-drop", "mantle", "mantle-done", "zip-attach", "zip-end", "zip-let-go", "pad-launch", "lift-call", "lift-depart", "lift-arrive", "lift-blocked", "vehicle-enter", "vehicle-exit", "ram", "crash", "beach", "wreck", "interact", "door-open", "door-close", "flag", "cache", "beacon-lit", "rest", "strike", "crate-break", "barrel-ignite", "explode", "pickup", "fragment", "flask-start", "audio-log", "dodge", "perfect-dodge", "foe-hit", "foe-swing", "bolt", "reflect", "block", "guard-break", "boss-start", "boss-move", "boss-phase", "container-land", "boss-defeated", "seal-close", "seal-open"] as campaign.WorldEventKind[]) : []) {
      for (const foe of kinds)
        for (const style of styles)
          for (const thing of things)
            for (const v of vehicles)
              for (const text of ["vents", "sweep", "charge", "drop"]) {
                const c = ctx({ foeKind: () => foe, doorStyle: () => style, interactableKind: () => thing, vehicleKind: () => v });
                for (const p of soundsForEvent({ kind, index: 0, text, id: kind === "flag" ? "pier-lights" : "heavy", amount: 1, speed: 12000 }, c)) {
                  expect(ALL_SPEC_IDS.has(p.id), `${kind} → ${p.id}`).toBe(true);
                }
              }
    }
  });

  it("crashes light or heavy by speed, a boat slaps instead", () => {
    expect(ids({ kind: "crash", index: 0, speed: 5000 })).toEqual(["veh-crash-light"]);
    expect(ids({ kind: "ram", index: 0, speed: 15000 })).toEqual(["veh-crash-heavy"]);
    expect(ids({ kind: "ram", index: 0, speed: 15000 }, ctx({ vehicleKind: () => "boat" }))).toEqual(["boat-slap"]);
    expect(ids({ kind: "wreck", index: 0 })).toEqual(["veh-wreck-explode"]);
  });

  it("opens the door, shuts it and starts the engine getting in; a boat just starts", () => {
    const enter = soundsForEvent({ kind: "vehicle-enter", index: 2 }, ctx());
    expect(enter.map((p) => p.id)).toEqual(["veh-door-open", "veh-door-close", "veh-start"]);
    expect(enter[1]!.delay).toBeGreaterThan(enter[0]!.delay);
    expect(enter[2]!.delay).toBeGreaterThan(enter[1]!.delay);
    expect(enter.every((p) => p.at === "vehicle")).toBe(true);
    expect(ids({ kind: "vehicle-enter", index: 2 }, ctx({ vehicleKind: () => "boat" }))).toEqual(["veh-start"]);
    expect(ids({ kind: "vehicle-exit", index: 2 }, ctx({ vehicleKind: () => "boat" }))).toEqual([]);
  });

  it("sounds doors by their style", () => {
    expect(ids({ kind: "door-open", index: 0 })).toEqual(["door-metal-open"]);
    expect(ids({ kind: "door-close", index: 0 })).toEqual(["door-metal-close"]);
    expect(ids({ kind: "door-open", index: 0 }, ctx({ doorStyle: () => "gate" }))).toEqual(["gate-chain"]);
    expect(ids({ kind: "door-close", index: 0 }, ctx({ doorStyle: () => "blast-gate" }))).toEqual(["blast-gate-move"]);
  });

  it("swings your staff unpanned and lands its hits on the foe", () => {
    const swing = soundsForEvent({ kind: "strike", index: -1, id: "light" }, ctx());
    expect(swing[0]).toMatchObject({ id: "staff-swing-light", at: "own" });
    expect(ids({ kind: "strike", index: -1, id: "heavy" })).toEqual(["staff-swing-heavy"]);
    expect(soundsForEvent({ kind: "foe-hit", index: 3 }, ctx())[0]).toMatchObject({ id: "staff-hit-metal", at: "event" });
    expect(ids({ kind: "foe-hit", index: 3 }, ctx({ heavy: true }))).toEqual(["staff-hit-heavy"]);
    expect(ids({ kind: "dodge", index: -1 })).toEqual(["roll"]);
  });

  it("gives each foe its own: sentries, drones, the Bulwark, the Frostwarden's moves, the arena", () => {
    expect(ids({ kind: "foe-swing", index: 0 })).toEqual(["sentry-swing"]);
    expect(soundsForEvent({ kind: "bolt", index: 0 }, ctx({ foeKind: () => "drone" }))[0]).toMatchObject({ id: "drone-bolt", at: "foe" });
    expect(ids({ kind: "foe-swing", index: 0 }, ctx({ foeKind: () => "crusher" }))).toEqual(["crusher-charge"]);
    expect(ids({ kind: "block", index: 0 }, ctx({ foeKind: () => "crusher" }))).toEqual(["crusher-block"]);
    expect(ids({ kind: "foe-swing", index: 0, text: "vents" }, ctx({ foeKind: () => "dockwarden" }))).toEqual(["vent-erupt"]);
    expect(ids({ kind: "boss-move", index: 0, text: "vents" }, ctx({ foeKind: () => "dockwarden" }))).toEqual(["vent-rumble"]);
    expect(ids({ kind: "foe-swing", index: 0, text: "sweep" }, ctx({ foeKind: () => "dockwarden" }))).toEqual(["dockwarden-sweep"]);
    expect(ids({ kind: "container-land", index: 0, target: 1 }, ctx({ foeKind: () => "haulback" }))).toEqual(["container-drop"]);
    expect(ids({ kind: "seal-close", index: 0 })).toEqual(["shutter-slam"]);
    expect(ids({ kind: "seal-open", index: 0 })).toEqual(["shutter-open"]);
    expect(ids({ kind: "boss-defeated", index: 0 }, ctx({ foeKind: () => "haulback" }))).toEqual(["boss-collapse"]);
  });

  it("covers the world's objects and pickups", () => {
    expect(ids({ kind: "crate-break", index: 0 })).toEqual(["crate-break"]);
    expect(ids({ kind: "explode", index: 0 })).toEqual(["barrel-explode"]);
    expect(ids({ kind: "interact", index: 0 })).toEqual(["lever-pull"]);
    expect(ids({ kind: "interact", index: 0 }, ctx({ interactableKind: () => "door" }))).toEqual([]);
    expect(ids({ kind: "pickup", index: -1 })).toEqual(["scrap-pickup"]);
    expect(ids({ kind: "fragment", index: 0 })).toEqual(["fragment-pickup"]);
    expect(ids({ kind: "cache", index: 0 })).toEqual(["cache-open"]);
    expect(ids({ kind: "flask-start", index: -1 })).toEqual(["flask-drink"]);
    expect(ids({ kind: "audio-log", index: 0 })).toEqual(["log-static"]);
    expect(ids({ kind: "beacon-lit", index: 0 })).toEqual(["beacon-ignite"]);
    expect(ids({ kind: "rest", index: 0 })).toEqual(["beacon-rest"]);
    expect(ids({ kind: "flag", index: -1, id: "blast-gate-floodlights", amount: 1 })).toEqual(["floodlight-on"]);
    expect(ids({ kind: "flag", index: -1, id: "blast-gate-floodlights", amount: 0 })).toEqual([]);
    expect(ids({ kind: "pad-launch", index: 0 })).toEqual(["jump-pad"]);
    expect(ids({ kind: "zip-attach", index: 0 })).toEqual(["zipline-attach"]);
    expect(ids({ kind: "lift-arrive", index: 0 })).toEqual(["lift-arrive"]);
  });

  it("lands soft or hard by the fall", () => {
    expect(landingId(1)).toBe("land-soft");
    expect(landingId(5)).toBe("land-hard");
  });
});
