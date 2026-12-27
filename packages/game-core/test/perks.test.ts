import { describe, expect, it } from "vitest";
import { strategyForRoles } from "../src/crews";
import { KITS, KIT_ROLES, KitError, assertKit, kitHash, kitsForRoles, type Kit, type KitRole } from "../src/kits";
import { createMatch, runMatch } from "../src/match";
import {
  PERKS,
  PERK_CHARACTER_IDS,
  applyPerk,
  isPerkCharacterId,
  kitForCharacter,
  kitsForCharacters,
  perkFor,
} from "../src/perks";
import { RULES } from "../src/rules";
import { fuelConserved } from "./selfplay";

const ids = PERK_CHARACTER_IDS;
/** Kit fields a perk may change; everything else must stay the role's. */
const TUNABLE: readonly (keyof Kit)[] = [
  "speedPermille",
  "carrySpeedPermille",
  "carryLimit",
  "depositPermille",
  "pulseCooldownPermille",
  "resistPermille",
  "guard",
];

describe("perks: the table", () => {
  it("gives each of the 15 characters one perk, two or three per role", () => {
    expect(ids).toHaveLength(15);
    expect(new Set(ids).size).toBe(15);
    expect(new Set(ids.map((id) => PERKS[id].name)).size).toBe(15);
    for (const role of KIT_ROLES) {
      const count = ids.filter((id) => PERKS[id].role === role).length;
      expect(count, role).toBeGreaterThanOrEqual(2);
      expect(count, role).toBeLessThanOrEqual(3);
    }
  });

  it("builds a valid kit for each character that differs from its role kit only in tunable fields", () => {
    for (const id of ids) {
      const perk = PERKS[id];
      const kit = kitForCharacter(id, perk.role);
      expect(() => assertKit(kit, RULES), id).not.toThrow();
      expect(kit, id).not.toEqual(KITS[perk.role]);
      for (const key of Object.keys(kit) as (keyof Kit)[]) {
        if (!TUNABLE.includes(key)) expect(kit[key], `${id}.${key}`).toEqual(KITS[perk.role][key]);
      }
      // Guards stay on the roles that have them.
      expect(kit.guard === null, id).toBe(KITS[perk.role].guard === null);
    }
  });

  it("makes every perk a side-grade: something better, something worse", () => {
    /** Fields where a higher number is better; the rest are times, where lower is. */
    const higher: readonly (keyof Kit)[] = ["speedPermille", "carrySpeedPermille", "carryLimit", "resistPermille"];
    for (const id of ids) {
      const role = KITS[PERKS[id].role];
      const kit = kitForCharacter(id, PERKS[id].role);
      const changes = TUNABLE.filter((key) => key !== "guard").map((key) => (Number(kit[key]) - Number(role[key])) * (higher.includes(key) ? 1 : -1));
      if (kit.guard && role.guard) {
        changes.push(kit.guard.radiusMilli - role.guard.radiusMilli, role.guard.cooldownSeconds - kit.guard.cooldownSeconds, kit.guard.counterStunSeconds - role.guard.counterStunSeconds);
      }
      expect(changes.some((change) => change > 0), id).toBe(true);
      expect(changes.some((change) => change < 0), id).toBe(true);
    }
  });
});

describe("perks: kits for characters", () => {
  it("gives unknown ids the plain role kit", () => {
    for (const [id, role] of [
      ["runner-x", "Runner"],
      ["guard-x", "Defender"],
      ["engineer-x", "Engineer"],
      ["disruptor-x", "Disruptor"],
      ["nobody", "Support"],
    ] as [string, KitRole][]) {
      expect(perkFor(id)).toBeNull();
      expect(isPerkCharacterId(id)).toBe(false);
      expect(kitForCharacter(id, role)).toBe(KITS[role]);
    }
    // Object prototype keys are not characters.
    expect(perkFor("toString")).toBeNull();
  });

  it("refuses a perk on the wrong role", () => {
    expect(() => kitForCharacter("drift", "Collector")).toThrow(KitError);
    expect(kitForCharacter("drift", "Runner")).toBe(kitForCharacter("drift", "Runner"));
  });

  it("builds team kits in slot order and hashes them apart from plain role kits", () => {
    const kits = kitsForCharacters([
      { id: "pema", role: "Collector" },
      { id: "boulder", role: "Defender" },
      { id: "shiver", role: "Disruptor" },
    ]);
    expect(kits).toEqual([kitForCharacter("pema", "Collector"), kitForCharacter("boulder", "Defender"), kitForCharacter("shiver", "Disruptor")]);
    expect(kitHash(kits)).not.toBe(kitHash(kitsForRoles(["Collector", "Defender", "Disruptor"])));
    const unknown = kitsForCharacters([
      { id: "runner-x", role: "Runner" },
      { id: "guard-x", role: "Defender" },
      { id: "disruptor-x", role: "Disruptor" },
    ]);
    expect(kitHash(unknown)).toBe(kitHash(kitsForRoles(["Runner", "Defender", "Disruptor"])));
  });

  it("applies relative speed and toughness, absolute everything else", () => {
    const kit = applyPerk(KITS.Runner, { speedScale: 1030, carrySpeedScale: 970, resistDelta: 150, depositPermille: 900 });
    expect(kit.speedPermille).toBe(Math.round((960 * 1030) / 1000));
    expect(kit.carrySpeedPermille).toBe(Math.round((1150 * 970) / 1000));
    expect(kit.resistPermille).toBe(-150);
    expect(kit.depositPermille).toBe(900);
    const guard = applyPerk(KITS.Support, { guardRadiusMilli: 7500, guardCooldownSeconds: 8, guardCounterStunSeconds: 0.5 });
    expect(guard.guard).toEqual({ radiusMilli: 7500, cooldownSeconds: 8, counterStunSeconds: 0.5 });
    // The role table itself is never mutated.
    expect(KITS.Support.guard).toEqual({ radiusMilli: 6000, cooldownSeconds: 7, counterStunSeconds: 0 });
  });

  it("rejects a guard change on a kit without a guard, and out-of-range results", () => {
    expect(() => applyPerk(KITS.Runner, { guardRadiusMilli: 7000 })).toThrow(KitError);
    expect(() => applyPerk(KITS.Collector, { depositPermille: 100 })).toThrow(KitError);
    expect(() => applyPerk(KITS.Defender, { guardCooldownSeconds: 3.2 })).toThrow(KitError);
    expect(() => applyPerk(KITS.Runner, { resistDelta: -300 })).toThrow(KitError);
  });

  it("plays full matches with every perk: deterministic, finished and fuel conserved", () => {
    const lineups: [string, KitRole][][] = [
      [["drift", "Runner"], ["boulder", "Defender"], ["shiver", "Disruptor"]],
      [["pema", "Collector"], ["howl", "Support"], ["static", "Disruptor"]],
      [["juniper", "Runner"], ["tashi", "Engineer"], ["dorje", "Defender"]],
      [["shade", "Collector"], ["lofi", "Support"], ["momo", "Engineer"]],
      [["nima", "Runner"], ["flint", "Defender"], ["echo", "Support"]],
    ];
    for (let i = 0; i < lineups.length; i += 1) {
      const home = lineups[i]!;
      const away = lineups[(i + 2) % lineups.length]!;
      const play = () =>
        runMatch(
          createMatch({
            seed: 900 + i,
            strategies: [
              strategyForRoles([home[0]![1], home[1]![1], home[2]![1]]),
              strategyForRoles([away[0]![1], away[1]![1], away[2]![1]]),
            ],
            kits: [
              kitsForCharacters([
                { id: home[0]![0], role: home[0]![1] },
                { id: home[1]![0], role: home[1]![1] },
                { id: home[2]![0], role: home[2]![1] },
              ]),
              kitsForCharacters([
                { id: away[0]![0], role: away[0]![1] },
                { id: away[1]![0], role: away[1]![1] },
                { id: away[2]![0], role: away[2]![1] },
              ]),
            ],
          }),
        );
      const a = play();
      const b = play();
      expect(a.phase).toBe("finished");
      expect(fuelConserved(a)).toBe(true);
      expect([a.tick, a.outcome, a.deposited, a.kitHashes]).toEqual([b.tick, b.outcome, b.deposited, b.kitHashes]);
    }
  });
});
