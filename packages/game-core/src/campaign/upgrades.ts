/**
 * Campaign: the workbench's upgrades and the staff's cosmetics (state.story.upgrades,
 * state.story.cosmetics; saved). Scrap is found on the island and
 * buys nothing else; none of it reaches a 3v3 battle.
 *
 * | track   | tier 1        | tier 2        | tier 3                     |
 * | staff   | 50: x1.15 dmg | 100: x1.30    | 180: x1.50 (unlock staff-3) |
 * | rally   | 70: 9 s cd    | 140: 7 s      |                            |
 * | flask   | 40: +52 hp    | 90: +62       |                            |
 * | stamina | 40: 115 max   | 90: 130       |                            |
 *
 * (Base: lights 25 + 7 a combo step, the heavy 65 + 16 a point of pressure, Rally's cooldown
 * 11 s, a flask +42 hp, 100 stamina.) A tier with `unlock` needs that unlock first (an
 * unlockUpgrade effect: chapter 1's yard clear gives "staff-3"). The sim applies the levels to
 * the combat context the player's kit runs in (upgradedCombatRules), so a state without upgrades
 * fights exactly as before.
 *
 * Cosmetics are staff skins: an owned set and the one equipped; no gameplay effect at all.
 */
import type { CombatRules } from "./combat";
import type { CampaignWorldState } from "./sim";

export type UpgradeId = "staff" | "rally" | "flask" | "stamina";

export interface UpgradeTier {
  cost: number;
  /** Needs this unlock first. */
  unlock?: string;
  /** What it gives, for the workbench ("+15% staff damage"). */
  label: string;
}

export interface UpgradeDef {
  id: UpgradeId;
  name: string;
  blurb: string;
  tiers: UpgradeTier[];
}

export const UPGRADES_V1: readonly UpgradeDef[] = Object.freeze([
  {
    id: "staff",
    name: "Staff",
    blurb: "Harder hits with every light and heavy strike.",
    tiers: [
      { cost: 50, label: "+15% staff damage" },
      { cost: 100, label: "+30% staff damage" },
      { cost: 180, unlock: "staff-3", label: "+50% staff damage" },
    ],
  },
  {
    id: "rally",
    name: "Rally",
    blurb: "Rally comes back sooner.",
    tiers: [
      { cost: 70, label: "Rally every 9 s" },
      { cost: 140, label: "Rally every 7 s" },
    ],
  },
  {
    id: "flask",
    name: "Flask",
    blurb: "Each flask heals more.",
    tiers: [
      { cost: 40, label: "Flasks heal 52" },
      { cost: 90, label: "Flasks heal 62" },
    ],
  },
  {
    id: "stamina",
    name: "Stamina",
    blurb: "More stamina for strikes and dodges.",
    tiers: [
      { cost: 40, label: "115 stamina" },
      { cost: 90, label: "130 stamina" },
    ],
  },
] as UpgradeDef[]);

/** Per level (0 = none) of each track. */
export const STAFF_DAMAGE_PERMILLE: readonly number[] = [1000, 1150, 1300, 1500];
export const RALLY_COOLDOWN_MILLIS: readonly number[] = [11_000, 9000, 7000];
export const FLASK_HEAL: readonly number[] = [42, 52, 62];
export const STAMINA_MAX: readonly number[] = [100_000, 115_000, 130_000];

export interface UpgradeState {
  /** Per upgrade (story.upgrades order): its level, 0 none. */
  levels: number[];
  /** Unlocks given (sorted). */
  unlocked: string[];
}

export interface CosmeticDef {
  id: string;
  name: string;
  /** How you get it, for the workbench. */
  blurb: string;
}

export interface CosmeticState {
  owned: string[];
  equipped: string;
}

export function freshUpgrades(defs: readonly UpgradeDef[]): UpgradeState {
  return { levels: defs.map(() => 0), unlocked: [] };
}

/** The level of track `id` (0 none). */
export function upgradeLevel(defs: readonly UpgradeDef[], u: UpgradeState, id: UpgradeId): number {
  const k = defs.findIndex((d) => d.id === id);
  return k >= 0 ? (u.levels[k] ?? 0) : 0;
}

const at = (table: readonly number[], level: number): number => table[Math.max(0, Math.min(table.length - 1, level))]!;
const scaled = (x: number, permille: number): number => Math.floor((x * permille + 500) / 1000);

/** The combat rules with the upgrades' levels applied (the same object when none are). */
export function upgradedCombatRules(base: Readonly<CombatRules>, defs: readonly UpgradeDef[], u: UpgradeState): Readonly<CombatRules> {
  const staff = upgradeLevel(defs, u, "staff");
  const rally = upgradeLevel(defs, u, "rally");
  const flask = upgradeLevel(defs, u, "flask");
  const stamina = upgradeLevel(defs, u, "stamina");
  if (staff + rally + flask + stamina === 0) return base;
  const pm = at(STAFF_DAMAGE_PERMILLE, staff);
  return Object.freeze({
    ...base,
    lightDamage: scaled(base.lightDamage, pm),
    comboStepDamage: scaled(base.comboStepDamage, pm),
    heavyDamage: scaled(base.heavyDamage, pm),
    heavyPressureDamage: scaled(base.heavyPressureDamage, pm),
    rallyCooldownMillis: rally > 0 ? at(RALLY_COOLDOWN_MILLIS, rally) : base.rallyCooldownMillis,
    flaskHeal: flask > 0 ? at(FLASK_HEAL, flask) : base.flaskHeal,
    staminaMax: stamina > 0 ? at(STAMINA_MAX, stamina) : base.staminaMax,
  });
}

/** A key naming the levels (the sim caches a combat context per key). */
export const upgradeKey = (u: UpgradeState): string => u.levels.join(",");

export interface UpgradeOffer {
  id: UpgradeId;
  name: string;
  blurb: string;
  level: number;
  maxLevel: number;
  /** The next tier's cost and label, null at the top. */
  cost: number | null;
  label: string | null;
  /** It needs an unlock you haven't got (its id), null not. */
  locked: string | null;
  /** Buyable now: a next tier, unlocked, scrap enough. */
  affordable: boolean;
}

/** The workbench's list. */
export function upgradeOffers(defs: readonly UpgradeDef[], state: CampaignWorldState): UpgradeOffer[] {
  const u = state.story.upgrades;
  return defs.map((d, k) => {
    const level = u.levels[k] ?? 0;
    const tier = d.tiers[level];
    const locked = tier?.unlock !== undefined && !u.unlocked.includes(tier.unlock) ? tier.unlock : null;
    return {
      id: d.id,
      name: d.name,
      blurb: d.blurb,
      level,
      maxLevel: d.tiers.length,
      cost: tier?.cost ?? null,
      label: tier?.label ?? null,
      locked,
      affordable: tier !== undefined && locked === null && state.inventory.scrap >= tier.cost,
    };
  });
}

/**
 * Buys the next tier of track `id`: its scrap taken, the level up ("upgrade" event: id the track,
 * amount the level). A stamina tier tops the stamina up to the new maximum. False (nothing
 * changes) at the top, locked, or short of scrap.
 */
export function buyUpgrade(defs: readonly UpgradeDef[], state: CampaignWorldState, id: UpgradeId, base?: Readonly<CombatRules>): boolean {
  const k = defs.findIndex((d) => d.id === id);
  if (k < 0) return false;
  const offer = upgradeOffers(defs, state)[k]!;
  if (!offer.affordable || offer.cost === null) return false;
  const u = state.story.upgrades;
  state.inventory.scrap -= offer.cost;
  u.levels[k] = offer.level + 1;
  state.events.push({ kind: "item", index: -1, id: "scrap", amount: -offer.cost });
  state.events.push({ kind: "upgrade", index: k, id, amount: u.levels[k]! });
  if (id === "stamina" && base) {
    const c = state.player.combat;
    if (c.action === "idle") c.stamina = upgradedCombatRules(base, defs, u).staminaMax;
  }
  return true;
}

export function freshCosmetics(defaultId: string): CosmeticState {
  return { owned: [defaultId], equipped: defaultId };
}

/** Equips an owned cosmetic ("cosmetic-equip" event); false if it isn't owned. */
export function equipCosmetic(state: CampaignWorldState, id: string): boolean {
  const c = state.story.cosmetics;
  if (!c.owned.includes(id)) return false;
  if (c.equipped !== id) {
    c.equipped = id;
    state.events.push({ kind: "cosmetic-equip", index: -1, id });
  }
  return true;
}
