/**
 * Character kits: per-agent modifiers that give the six plan roles their feel on top of
 * the sim's three behaviours (collect, escort, disrupt).
 *
 * A kit only changes numbers the sim already has (speed empty and loaded, carry limit,
 * deposit time, pulse cooldown, how hard a pulse lands on you) and switches on at most a
 * few small traits:
 * - guard: the strategy's `protect_carrier` ability. A guarding escort blocks one pulse
 *   aimed at a teammate carrying fuel within its reach, optionally stuns the attacker,
 *   then cools down. It only works when the slot's strategy asks for protect_carrier.
 * - siphon: a ground pulse hands one of the victim's cells straight to the attacker,
 *   who then runs it home.
 * - scavenge: an escort picks up loose cells near the teammate it shadows, even though
 *   it isn't a collector, and runs them home.
 *
 * A match with kits also plays a little more fairly than one without (see match.ts): agents finish the edge they're on before re-routing, the team that
 * acts first each tick comes from the seed, and path ties break toward each team's own
 * half. Kitted escorts shadow the node their target is heading to.
 *
 * Everything is integers (milli-units, permille, ticks), so kits keep the sim deterministic.
 */
import { ticks, type Ruleset } from "./rules";
import { fnv1aHex, stableStringify } from "./strategy";

/** The table's name, part of every kit hash. Bump it when a kit number or trait rule changes. */
export const KITS_VERSION = "kits-v3";

/** The six roles a character can have. */
export const KIT_ROLES = ["Runner", "Collector", "Engineer", "Defender", "Support", "Disruptor"] as const;
export type KitRole = (typeof KIT_ROLES)[number];

/** protect_carrier: blocks one pulse on a teammate carrying fuel within `radiusMilli`. */
export interface GuardTrait {
  /** Straight-line reach from the guard to the teammate, in milli-metres. */
  radiusMilli: number;
  /** Cooldown after a block, in whole or half seconds. */
  cooldownSeconds: number;
  /** Stun put on the blocked attacker (0 for none), in whole or half seconds. */
  counterStunSeconds: number;
}

export interface Kit {
  role: KitRole;
  /** Movement per tick with empty hands, as permille of rules.speedMilli (1000 = the base 8.4 m/s). */
  speedPermille: number;
  /** Movement per tick while carrying at least one cell, as permille of rules.speedMilli. */
  carrySpeedPermille: number;
  /** Most cells carried at once (1 to rules.carryLimit). Collectors head home at min(returnAtFuel, carryLimit). */
  carryLimit: number;
  /** Time to deposit one cell, as permille of rules.depositSeconds. */
  depositPermille: number;
  /** This agent's pulse cooldown, as permille of rules.disruptCooldownSeconds. */
  pulseCooldownPermille: number;
  /**
   * Knockback resistance: permille cut from the stun of a ground pulse and from knockdown
   * recovery (negative makes an agent easier to knock around, down to -500).
   */
  resistPermille: number;
  /** Cells this agent's ground pulse knocks loose (the base rule is 1). */
  pulseDrop: number;
  guard: GuardTrait | null;
  siphon: boolean;
  scavenge: boolean;
}

/** Kits for one team, in slot order (index 0 is slot 0). */
export type TeamKits = readonly [Kit, Kit, Kit];

/**
 * The launch kit table, tuned with the self-play harness (src/selfplay.ts, run by
 * test/balance.test.ts). Design intent, a counter triangle:
 * - greedy crews (Runner / Collector / Engineer) out-collect guard-heavy crews,
 * - disruptors (siphon) rob greedy crews that have nobody guarding the carriers,
 * - guards (Defender, Support) blank disruptors and still scavenge a few cells.
 * In a symmetric map any raw speed edge wins every race to a spawn, so the Runner is
 * quick only on the way home with a cell, not on the way out.
 */
export const KITS: Readonly<Record<KitRole, Kit>> = {
  /** Jogs out, grabs one cell and sprints home (+15% while carrying). Easy to knock around. */
  Runner: {
    role: "Runner",
    speedPermille: 960,
    carrySpeedPermille: 1150,
    carryLimit: 1,
    depositPermille: 1000,
    pulseCooldownPermille: 1000,
    resistPermille: -300,
    pulseDrop: 1,
    guard: null,
    siphon: false,
    scavenge: false,
  },
  /** The hauler: carries three, unloads each in 0.4 s and shrugs off 40% of a pulse. */
  Collector: {
    role: "Collector",
    speedPermille: 1000,
    carrySpeedPermille: 1000,
    carryLimit: 3,
    depositPermille: 400,
    pulseCooldownPermille: 1000,
    resistPermille: 400,
    pulseDrop: 1,
    guard: null,
    siphon: false,
    scavenge: false,
  },
  /** Steady two-cell runs with a quick 0.55 s unload. */
  Engineer: {
    role: "Engineer",
    speedPermille: 1000,
    carrySpeedPermille: 1000,
    carryLimit: 2,
    depositPermille: 550,
    pulseCooldownPermille: 1000,
    resistPermille: 200,
    pulseDrop: 1,
    guard: null,
    siphon: false,
    scavenge: false,
  },
  /**
   * Bodyguard: blocks a pulse on a carrier within 6 m every 3.5 s and stuns the attacker
   * for 1 s. Heavy (60% resist) but keeps pace (+4%). Picks up a stray cell near its carrier.
   */
  Defender: {
    role: "Defender",
    speedPermille: 1040,
    carrySpeedPermille: 1040,
    carryLimit: 1,
    depositPermille: 1000,
    pulseCooldownPermille: 1000,
    resistPermille: 600,
    pulseDrop: 1,
    guard: { radiusMilli: 6000, cooldownSeconds: 3.5, counterStunSeconds: 1 },
    siphon: false,
    scavenge: true,
  },
  /** Quick helper: scavenges up to three loose cells near its collector; a slower 7 s guard. */
  Support: {
    role: "Support",
    speedPermille: 1080,
    carrySpeedPermille: 1080,
    carryLimit: 3,
    depositPermille: 1000,
    pulseCooldownPermille: 1000,
    resistPermille: 200,
    pulseDrop: 1,
    guard: { radiusMilli: 6000, cooldownSeconds: 7, counterStunSeconds: 0 },
    siphon: false,
    scavenge: true,
  },
  /** Hunter: pulses every 7.2 s; each ground pulse steals a cell (siphon), which it runs home. */
  Disruptor: {
    role: "Disruptor",
    speedPermille: 1000,
    carrySpeedPermille: 1000,
    carryLimit: 1,
    depositPermille: 1000,
    pulseCooldownPermille: 900,
    resistPermille: 0,
    pulseDrop: 1,
    guard: null,
    siphon: true,
    scavenge: false,
  },
};

export class KitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KitError";
  }
}

export function isKitRole(value: unknown): value is KitRole {
  return typeof value === "string" && (KIT_ROLES as readonly string[]).includes(value);
}

/** The kit for each role, in slot order. */
export function kitsForRoles(roles: readonly [KitRole, KitRole, KitRole]): TeamKits {
  return [KITS[roles[0]], KITS[roles[1]], KITS[roles[2]]];
}

const intIn = (value: number, min: number, max: number): boolean => Number.isInteger(value) && value >= min && value <= max;

/**
 * Throws KitError unless every number is an integer in range. createMatch calls this for
 * every kit it is given, so a bad kit can't put NaN into positions.
 */
export function assertKit(kit: Kit, rules?: Ruleset): void {
  const fail = (field: string): never => {
    throw new KitError(`kit ${String(kit.role)}: invalid ${field}`);
  };
  if (!isKitRole(kit.role)) fail("role");
  // The web loop snaps any move longer than two base ticks, so stay well under 2x.
  if (!intIn(kit.speedPermille, 500, 1500)) fail("speedPermille");
  if (!intIn(kit.carrySpeedPermille, 500, 1500)) fail("carrySpeedPermille");
  if (!intIn(kit.carryLimit, 1, rules?.carryLimit ?? 3)) fail("carryLimit");
  if (!intIn(kit.depositPermille, 250, 2000)) fail("depositPermille");
  if (!intIn(kit.pulseCooldownPermille, 250, 2000)) fail("pulseCooldownPermille");
  if (!intIn(kit.resistPermille, -500, 900)) fail("resistPermille");
  if (!intIn(kit.pulseDrop, 1, 3)) fail("pulseDrop");
  if (typeof kit.siphon !== "boolean") fail("siphon");
  if (typeof kit.scavenge !== "boolean") fail("scavenge");
  if (kit.guard !== null) {
    if (!intIn(kit.guard.radiusMilli, 0, 10_000)) fail("guard.radiusMilli");
    // Whole or half seconds, so the cooldown is an exact tick count at 30 Hz.
    if (!intIn(kit.guard.cooldownSeconds * 2, 1, 60)) fail("guard.cooldownSeconds");
    if (!intIn(kit.guard.counterStunSeconds * 2, 0, 10)) fail("guard.counterStunSeconds");
  }
}

/**
 * Stable 8-hex hash of a team's kits, for replay identity next to strategyHash. It folds in
 * the kits version, so the same numbers hash differently under a new table; pass an older
 * `version` to check a hash recorded under it.
 */
export function kitHash(kits: TeamKits, version: string = KITS_VERSION): string {
  return fnv1aHex(`${version}|${stableStringify(kits)}`);
}

/* ---------------------------------------------------------------- resolvers */
// Each takes the rules and an agent's kit (or null) and returns the value the sim uses.
// With a null kit every one returns exactly what the original rules use.

const permille = (value: number, scale: number): number => Math.round((value * scale) / 1000);

/** Milli-metres moved per tick, given whether the agent is carrying fuel. */
export function kitSpeedMilli(rules: Ruleset, kit: Kit | null, carrying = false): number {
  if (!kit) return rules.speedMilli;
  return Math.max(1, permille(rules.speedMilli, carrying ? kit.carrySpeedPermille : kit.speedPermille));
}

export function kitCarryLimit(rules: Ruleset, kit: Kit | null): number {
  return kit ? Math.min(kit.carryLimit, rules.carryLimit) : rules.carryLimit;
}

/** Ticks standing on the base to deposit one cell. */
export function kitDepositTicks(rules: Ruleset, kit: Kit | null): number {
  const base = ticks(rules.depositSeconds, rules.simHz);
  return kit ? Math.max(1, permille(base, kit.depositPermille)) : base;
}

/** Cooldown after this agent pulses (or has a pulse blocked). */
export function kitPulseCooldownTicks(rules: Ruleset, kit: Kit | null): number {
  const base = ticks(rules.disruptCooldownSeconds, rules.simHz);
  return kit ? Math.max(1, permille(base, kit.pulseCooldownPermille)) : base;
}

/** Stun a ground pulse puts on an agent with this kit. Never below one tick. */
export function kitStunTicks(rules: Ruleset, kit: Kit | null): number {
  const base = ticks(rules.knockbackSeconds, rules.simHz);
  return kit ? Math.max(1, permille(base, 1000 - kit.resistPermille)) : base;
}

/** Recovery after a knockdown for an agent with this kit. Never below one tick. */
export function kitRecoveryTicks(rules: Ruleset, kit: Kit | null): number {
  const base = ticks(rules.recoverySeconds, rules.simHz);
  return kit ? Math.max(1, permille(base, 1000 - kit.resistPermille)) : base;
}

/** Stun a guard's block puts on the attacker, in ticks (0 for none). */
export function kitCounterStunTicks(rules: Ruleset, kit: Kit | null): number {
  return kit?.guard ? ticks(kit.guard.counterStunSeconds, rules.simHz) : 0;
}

/** Guard cooldown in ticks, or 0 for a kit without a guard. */
export function kitGuardCooldownTicks(rules: Ruleset, kit: Kit | null): number {
  return kit?.guard ? ticks(kit.guard.cooldownSeconds, rules.simHz) : 0;
}
