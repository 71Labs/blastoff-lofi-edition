/**
 * Signature perks.
 *
 * Every character plays its role's kit with one side-grade on top: something
 * better and something worse, a few percent each. A perk only changes numbers a kit
 * already has (speed empty and loaded, carry limit, deposit time, pulse cooldown,
 * toughness, guard reach, guard cooldown, counter-stun), so the sim needs nothing new and
 * everything stays integer and deterministic.
 *
 * A character not listed here plays the plain role kit. The table is tuned so that every
 * character stays within 4 points of its role's plain win rate (AI crews, 588
 * games each). In this sim speed is the strongest knob by far and moves in steps
 * (a 1% change can swing a race to every spawn), so speed changes stay at 1-4% and are
 * paired with a real cost.
 */
import { KITS, KitError, assertKit, type Kit, type KitRole, type TeamKits } from "./kits";
import { RULES, type Ruleset } from "./rules";

/**
 * What a perk changes. Speeds and toughness are relative to the role kit; everything else
 * replaces the role kit's value outright.
 */
export interface PerkMods {
  /** Scales empty-handed speed, in permille (1040 = 4% faster). */
  speedScale?: number;
  /** Scales loaded speed, in permille. */
  carrySpeedScale?: number;
  /** Most cells carried at once. */
  carryLimit?: number;
  /** Time to deposit one cell, as permille of the base 1 s. */
  depositPermille?: number;
  /** Pulse cooldown, as permille of the base 8 s. */
  pulseCooldownPermille?: number;
  /** Added to the role kit's resistPermille (150 = 15 points tougher). */
  resistDelta?: number;
  /** Guard reach in milli-metres (guard kits only). */
  guardRadiusMilli?: number;
  /** Guard cooldown in whole or half seconds (guard kits only). */
  guardCooldownSeconds?: number;
  /** Stun a block puts on the attacker, in whole or half seconds (guard kits only). */
  guardCounterStunSeconds?: number;
}

export interface Perk {
  /** The perk's name, for example "Tailwind". */
  name: string;
  /** The role the perk is built on. A character's perk only applies to this role. */
  role: KitRole;
  mods: PerkMods;
}

/** The 15 characters, in roster order. */
export const PERK_CHARACTER_IDS = [
  "lofi",
  "tashi",
  "pema",
  "boulder",
  "drift",
  "shiver",
  "howl",
  "momo",
  "static",
  "juniper",
  "nima",
  "shade",
  "echo",
  "flint",
  "dorje",
] as const;
export type PerkCharacterId = (typeof PERK_CHARACTER_IDS)[number];

export const PERKS: Readonly<Record<PerkCharacterId, Perk>> = {
  drift: { name: "Tailwind", role: "Runner", mods: { carrySpeedScale: 1030, speedScale: 980 } },
  juniper: { name: "Sharp turns", role: "Runner", mods: { speedScale: 1010, depositPermille: 1200 } },
  nima: { name: "Snowball", role: "Runner", mods: { resistDelta: 150, carrySpeedScale: 970 } },
  boulder: { name: "Stonewall", role: "Defender", mods: { guardCooldownSeconds: 3, guardCounterStunSeconds: 0.5 } },
  flint: { name: "Thick hide", role: "Defender", mods: { resistDelta: 150, speedScale: 990, carrySpeedScale: 990 } },
  dorje: { name: "Captain’s call", role: "Defender", mods: { guardRadiusMilli: 7000, speedScale: 990, carrySpeedScale: 990 } },
  tashi: { name: "Ice builder", role: "Engineer", mods: { depositPermille: 450, resistDelta: -150 } },
  momo: { name: "Pack mule", role: "Engineer", mods: { carrySpeedScale: 1010, depositPermille: 650 } },
  shiver: { name: "Cold snap", role: "Disruptor", mods: { pulseCooldownPermille: 880, resistDelta: -100 } },
  static: { name: "Overclock", role: "Disruptor", mods: { speedScale: 1040, carrySpeedScale: 1040, pulseCooldownPermille: 960 } },
  lofi: { name: "Rally", role: "Support", mods: { guardCooldownSeconds: 6, carryLimit: 2 } },
  howl: { name: "Encore", role: "Support", mods: { guardCounterStunSeconds: 0.5, speedScale: 990 } },
  echo: { name: "Broadcast", role: "Support", mods: { guardRadiusMilli: 7500, guardCooldownSeconds: 8 } },
  pema: { name: "Steady hands", role: "Collector", mods: { depositPermille: 330, speedScale: 990 } },
  shade: { name: "Shadow step", role: "Collector", mods: { speedScale: 1010, carrySpeedScale: 1010, resistDelta: -150 } },
};

export function isPerkCharacterId(value: unknown): value is PerkCharacterId {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(PERKS, value);
}

/** The character's perk, or null for a character without one. */
export function perkFor(characterId: string): Perk | null {
  return isPerkCharacterId(characterId) ? PERKS[characterId] : null;
}

const scale = (value: number, permille: number | undefined): number =>
  permille === undefined ? value : Math.round((value * permille) / 1000);

/**
 * A kit with a perk's changes applied. Throws KitError if the result is out of range, or
 * if the perk changes a guard the kit doesn't have.
 */
export function applyPerk(kit: Kit, mods: PerkMods, rules: Ruleset = RULES): Kit {
  const touchesGuard =
    mods.guardRadiusMilli !== undefined || mods.guardCooldownSeconds !== undefined || mods.guardCounterStunSeconds !== undefined;
  if (touchesGuard && !kit.guard) throw new KitError(`kit ${kit.role}: perk changes a guard it doesn't have`);
  const out: Kit = {
    ...kit,
    speedPermille: scale(kit.speedPermille, mods.speedScale),
    carrySpeedPermille: scale(kit.carrySpeedPermille, mods.carrySpeedScale),
    carryLimit: mods.carryLimit ?? kit.carryLimit,
    depositPermille: mods.depositPermille ?? kit.depositPermille,
    pulseCooldownPermille: mods.pulseCooldownPermille ?? kit.pulseCooldownPermille,
    resistPermille: kit.resistPermille + (mods.resistDelta ?? 0),
    guard: kit.guard
      ? {
          radiusMilli: mods.guardRadiusMilli ?? kit.guard.radiusMilli,
          cooldownSeconds: mods.guardCooldownSeconds ?? kit.guard.cooldownSeconds,
          counterStunSeconds: mods.guardCounterStunSeconds ?? kit.guard.counterStunSeconds,
        }
      : null,
  };
  assertKit(out, rules);
  return out;
}

/** Built once: every character's effective kit (role kit plus perk). */
const CHARACTER_KITS: Readonly<Record<PerkCharacterId, Kit>> = Object.fromEntries(
  PERK_CHARACTER_IDS.map((id) => [id, applyPerk(KITS[PERKS[id].role], PERKS[id].mods)]),
) as Record<PerkCharacterId, Kit>;

/**
 * The kit a character plays with: its role kit plus its perk. A character without a perk
 * (an unknown id) gets the plain role kit. Throws KitError if the
 * character's perk belongs to a different role, so a roster mix-up can't go unnoticed.
 */
export function kitForCharacter(characterId: string, role: KitRole): Kit {
  const perk = perkFor(characterId);
  if (!perk) return KITS[role];
  if (perk.role !== role) throw new KitError(`character ${characterId}: perk ${perk.name} is for ${perk.role}, not ${role}`);
  return CHARACTER_KITS[characterId as PerkCharacterId];
}

/** Anything with a character id and a plan role, for example a web RosterCharacter. */
export interface CharacterRef {
  id: string;
  role: KitRole;
}

/** Kits for a lineup of characters, in slot order. */
export function kitsForCharacters(lineup: readonly [CharacterRef, CharacterRef, CharacterRef]): TeamKits {
  return [
    kitForCharacter(lineup[0].id, lineup[0].role),
    kitForCharacter(lineup[1].id, lineup[1].role),
    kitForCharacter(lineup[2].id, lineup[2].role),
  ];
}
