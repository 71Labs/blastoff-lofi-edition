/**
 * Which one-shot a royale event plays (hud/royale-sounds.ts): yours loud, rivals' by distance,
 * the storm's warnings and the end stings. Every cue is one the audio engine ships.
 */
import type { royale } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { SFX_ASSETS } from "../../audio/audio-manifest";
import { gunCues } from "./gun-sounds";
import { DROP_WHOOSH, RIVAL_EARSHOT, STORM_ENTER, earshot, endSting, impactStrength, royaleCues, stormWarning, type SoundContext } from "./royale-sounds";

const ctx = (far = 10): SoundContext => ({ you: 0, distance: () => far });
const names = (event: royale.RoyaleEvent, c = ctx()) => royaleCues(event, c).map((play) => play.cue);

describe("royale sounds", () => {
  it("leaves your shots to the gun synth (gun-sounds.ts), and plays a confirm when they land", () => {
    expect(names({ kind: "shot", who: 0, weapon: 2, pellet: 0, snow: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 })).toEqual([]);
    const hit = royaleCues({ kind: "hit", who: 0, target: 3, shield: 0, health: 7 }, ctx());
    expect(hit.map((p) => p.cue)).toEqual(["shot.confirm"]);
    expect(hit[0]!.delay).toBeGreaterThan(0);
    const shield = royaleCues({ kind: "hit", who: 0, target: 3, shield: 7, health: 0 }, ctx());
    expect(shield[0]!.rate).toBeGreaterThan(hit[0]!.rate);
  });

  it("plays a hit on you", () => {
    expect(names({ kind: "hit", who: 4, target: 0, shield: 0, health: 8 })).toEqual(["agent.hit"]);
    expect(names({ kind: "hit", who: 4, target: 5, shield: 0, health: 8 })).toEqual([]);
  });

  it("clangs a shot a car soaks, yours and your car's; thunks in and out; crunches a wreck by how near", () => {
    // Your car takes it: a clang, not a hit on your body.
    expect(names({ kind: "hit", who: 4, target: 0, shield: 0, health: 0, vehicle: 2, vehicleDamage: 12 })).toEqual(["shot.deflect"]);
    // Your shot on a car (driven or empty): a clang, just after the shot.
    const yours = royaleCues({ kind: "hit", who: 0, target: -1, shield: 0, health: 0, vehicle: 2, vehicleDamage: 12 }, ctx());
    expect(yours.map((p) => p.cue)).toEqual(["shot.deflect"]);
    expect(yours[0]!.delay).toBeGreaterThan(0);
    // Someone else's car, someone else's shot: nothing.
    expect(names({ kind: "hit", who: 4, target: 5, shield: 0, health: 0, vehicle: 2, vehicleDamage: 12 })).toEqual([]);
    expect(names({ kind: "vehicle", who: 0, vehicle: 1, action: "enter" })).toEqual(["move.jump"]);
    expect(names({ kind: "vehicle", who: 0, vehicle: 1, action: "exit" })).toEqual(["move.jump"]);
    expect(names({ kind: "vehicle", who: 6, vehicle: 1, action: "enter" })).toEqual([]);
    const near: SoundContext = { ...ctx(), carDistance: () => 6 };
    const far: SoundContext = { ...ctx(), carDistance: () => RIVAL_EARSHOT + 5 };
    expect(royaleCues({ kind: "vehicle", who: 6, vehicle: 1, action: "wreck" }, near).map((p) => p.cue)).toEqual(["agent.knockdown", "shot.deflect"]);
    expect(royaleCues({ kind: "vehicle", who: 6, vehicle: 1, action: "wreck" }, far)).toEqual([]);
    expect(royaleCues({ kind: "vehicle", who: 0, vehicle: 1, action: "wreck" }, far).map((p) => p.cue)).toEqual(["agent.knockdown", "shot.deflect"]);
    for (const play of royaleCues({ kind: "vehicle", who: 0, vehicle: 1, action: "wreck" }, near)) expect(SFX_ASSETS[play.cue]).toBeDefined();
  });

  it("thuds a ram and crunches a crash: full when it's you, by earshot otherwise, louder the harder", () => {
    const ram = (who: number, target: number, speed = 400): royale.RoyaleEvent => ({ kind: "ram", who, target, vehicle: 2, damage: 30, vehicleDamage: 3, speed, x: 0, y: 1000, z: 0 });
    const crash = (who: number, other: number, speed = 400): royale.RoyaleEvent => ({ kind: "crash", who, vehicle: 2, other, vehicleDamage: 10, otherDamage: 20, speed, x: 0, y: 900, z: 0 });
    const far: SoundContext = { ...ctx(), pointDistance: () => RIVAL_EARSHOT + 5, driverOf: (v) => (v === 7 ? 0 : -1) };
    const near: SoundContext = { ...far, pointDistance: () => 8 };
    // Your ram, or one on you: a heavy thud with a knock of metal, wherever it is.
    const yours = royaleCues(ram(0, 4), far);
    expect(yours.map((p) => p.cue)).toEqual(["agent.knockdown", "shot.deflect"]);
    expect(royaleCues(ram(4, 0), far).map((p) => p.cue)).toEqual(["agent.knockdown", "shot.deflect"]);
    // A rival's: by how near, and silent out of earshot.
    expect(royaleCues(ram(3, 4), near).length).toBe(2);
    expect(royaleCues(ram(3, 4), near)[0]!.volume).toBeLessThan(yours[0]!.volume);
    expect(royaleCues(ram(3, 4), far)).toEqual([]);
    // Harder is louder.
    expect(royaleCues(ram(0, 4, 600), far)[0]!.volume).toBeGreaterThan(royaleCues(ram(0, 4, 140), far)[0]!.volume);
    expect(impactStrength(130)).toBe(0);
    expect(impactStrength(520)).toBe(1);
    // A crash: a metal crunch, full when you drove into it or it hit your car (7 is yours).
    expect(royaleCues(crash(0, 3), far).map((p) => p.cue)).toEqual(["shot.deflect", "agent.knockdown", "shot.deflect"]);
    expect(royaleCues(crash(5, 7), far).length).toBe(3);
    expect(royaleCues(crash(5, 3), far)).toEqual([]);
    expect(royaleCues(crash(5, 3), near).length).toBe(3);
    for (const play of [...yours, ...royaleCues(crash(0, 3), far)]) expect(SFX_ASSETS[play.cue]).toBeDefined();
  });

  it("leaves rivals' shots to the gun synth too, and fades by earshot", () => {
    expect(royaleCues({ kind: "shot", who: 5, weapon: 4, pellet: 0, snow: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0 }, ctx(5))).toEqual([]);
    expect(earshot(0)).toBe(1);
    expect(earshot(RIVAL_EARSHOT / 2)).toBeCloseTo(0.25);
    expect(earshot(RIVAL_EARSHOT)).toBe(0);
  });

  it("plays your pickups (a weapon higher by rarity) and your abilities", () => {
    const common = royaleCues({ kind: "pickup", who: 0, loot: "weapon", tier: 0, gun: 2, amount: 60 }, ctx());
    const legendary = royaleCues({ kind: "pickup", who: 0, loot: "weapon", tier: 3, gun: 2, amount: 60 }, ctx());
    expect(common[0]!.cue).toBe("fuel.pickup");
    expect(legendary[0]!.rate).toBeGreaterThan(common[0]!.rate);
    expect(names({ kind: "pickup", who: 0, loot: "ammo", tier: 1, gun: -1, amount: 30 })).toEqual(["fuel.pickup"]);
    expect(names({ kind: "pickup", who: 2, loot: "fizz", tier: -1, gun: -1, amount: 0 })).toEqual([]);
    expect(names({ kind: "ability", who: 0, ability: "magnet", target: null })).toEqual(["ability.magnet"]);
    expect(names({ kind: "ability", who: 0, ability: "freeze", target: 4 })).toEqual(["ability.freeze"]);
    expect(names({ kind: "ability", who: 1, ability: "fly", target: null })).toEqual([]);
  });

  it("plays knockouts: yours, on you, and rivals' only near you", () => {
    expect(names({ kind: "knockout", victim: 3, by: 0, placement: 10 })).toEqual(["agent.knockdown"]);
    expect(names({ kind: "knockout", victim: 0, by: 3, placement: 10 })).toEqual(["agent.knockdown"]);
    expect(names({ kind: "knockout", victim: 3, by: 4, placement: 10 }, ctx(RIVAL_EARSHOT * 2))).toEqual([]);
  });

  it("beeps twice as the storm starts closing, and on its last three seconds", () => {
    expect(names({ kind: "storm", phase: 2, stage: "shrink" })).toEqual(["timer.warning", "timer.warning"]);
    expect(names({ kind: "storm", phase: 2, stage: "wait" })).toEqual([]);
    const at = (secondsLeft: number, stage = "wait", phase = 1) => ({ stage, phase, secondsLeft });
    expect(stormWarning(at(5), at(4))).toBe(false);
    expect(stormWarning(at(4), at(3))).toBe(true);
    expect(stormWarning(at(2), at(1))).toBe(true);
    expect(stormWarning(at(3), at(3))).toBe(false);
    expect(stormWarning(at(1, "wait", 1), at(20, "shrink", 1))).toBe(false);
    expect(stormWarning(null, at(2))).toBe(false);
  });

  it("whooshes on the drop, thuds on landing, and stings at the end", () => {
    expect(DROP_WHOOSH.every((play) => play.cue === "move.dash" && play.rate < 1)).toBe(true);
    expect(gunCues({ kind: "land", who: 0, speed: 420 }, ctx())).toMatchObject([{ sound: "landing", volume: 1 }]);
    expect(names({ kind: "land", who: 1 })).toEqual([]);
    expect(endSting(true).cue).toBe("battle.win");
    expect(endSting(false).cue).toBe("battle.lose");
  });

  it("only uses cues the audio engine ships", () => {
    const all = [
      ...DROP_WHOOSH,
      STORM_ENTER,
      endSting(true),
      endSting(false),
      ...royaleCues({ kind: "storm", phase: 1, stage: "shrink" }, ctx()),
      ...royaleCues({ kind: "knockout", victim: 2, by: 3, placement: 4 }, ctx(1)),
    ];
    for (const play of all) expect(SFX_ASSETS[play.cue]).toBeDefined();
  });
});
