import type { NodeId } from "./arena";

export const SIM_HZ = 30;

/**
 * Orders: three of them, layered on the plan. None sets a route and none sends anyone to
 * stand somewhere. Each window starts when the order lands and is long enough to survive a
 * human's 300-400 ms reaction.
 * - Rush: for `bankTicks`, every own carrier holding `bankMinCells`+ cells heads home to bank,
 *   and the team's AI agents sprint (BalanceRules.rushSprintPermille).
 * - Regroup: the anchor is the richest carrier at the moment of the order. For `rallyTicks`
 *   it heads home to bank while it holds `rallyMinCells`+ cells; for `shieldTicks`, it and
 *   every teammate within `shieldRadiusMilli` of it block pulses (`shieldBlocks` 1: the shield
 *   drops after the first pulse it blocks; 0: it blocks every pulse while up).
 * - Defend: for `strikeTicks`, own disruptors and empty-handed escorts may pulse a rival
 *   carrier within `strikeRangeMilli` (escorts only while it runs, and only carriers). A
 *   striker never swings at someone a guard or a Regroup shield would block.
 * Each order recharges in its own `rechargeTicks`; any order also starts the shared lockout
 * (`Ruleset.commandCooldownSeconds`).
 * Integers only: ticks at `simHz`, milli-metres, cells.
 */
export interface OrderRules {
  rush: { rechargeTicks: number; bankTicks: number; bankMinCells: number };
  regroup: {
    rechargeTicks: number;
    shieldTicks: number;
    shieldRadiusMilli: number;
    shieldBlocks: number;
    rallyTicks: number;
    rallyMinCells: number;
  };
  defend: { rechargeTicks: number; strikeTicks: number; strikeRangeMilli: number };
}

/**
 * Manual control: a player drives one agent per manual team with a `ManualInput` per tick
 * (input.ts) while everyone else stays an AI agent.
 * Integers only: milli-metres, ticks at `simHz` (30), permille, and AIM steps (256 a turn).
 */
export interface ManualRules {
  /** Speed while sprinting, as permille of the kit's speed. */
  sprintPermille: number;
  /** Speed during a dash, as permille of the kit's speed (≤ 1900: a tick's move stays < 2× speedMilli). */
  dashPermille: number;
  /** Ticks a dash lasts. */
  dashTicks: number;
  /** Ticks after a dash before the next one. */
  dashCooldownTicks: number;
  /** A jump's initial vertical speed, mm per tick. */
  jumpVelocityMilli: number;
  /** Subtracted from the vertical speed each tick while airborne, mm per tick². */
  gravityMilli: number;
  /** How far an aimed pulse reaches, mm. */
  pulseRangeMilli: number;
  /** Half-angle of an aimed pulse's hit cone, in AIM steps (256 per turn). */
  pulseConeSteps: number;
  /** The aimed pulse's cooldown, as permille of the kit's pulse cooldown. */
  pulseCooldownPermille: number;
  /** A loose cell is picked up automatically within this distance of its node, mm. */
  pickupRadiusMilli: number;
  /** Carried cells are deposited automatically within this distance of the base node, mm. */
  depositRadiusMilli: number;
  /** An AI pulse reaches a manual victim within this distance (instead of on the same node), mm. */
  aiReachMilli: number;
  /** Ticks between switches of the controlled character. */
  switchCooldownTicks: number;
  /**
   * How far a driven agent's centre keeps from a railed edge, mm. The renderer insets each
   * railing 0.18 m from its slab's edge, so without it a body could stand on the rail or on
   * the rim outside it. The deck's open front over the gap keeps no clearance (you can still
   * walk off it and fall), and a flight ignores it.
   */
  edgeClearanceMilli: number;
  /** Sprint draws on a stamina tank. */
  stamina: StaminaRules;
}

/**
 * Sprint stamina for the agent a player drives.
 * One tank per manual team (ManualTeamState.stamina, 0 to `max`), so a switch doesn't refill
 * it. Integers: stamina units and ticks at `simHz`.
 *
 * - Each tick the driven agent sprints (sprint held, the stick off centre, not dashing) it
 *   spends `drain`; with less than `drain` left it runs at normal pace instead.
 * - Starting a sprint needs `minToStart` (so an empty tank can't stutter-sprint a tick at a
 *   time); keeping one going only needs `drain`.
 * - `regenDelayTicks` after the last sprinting tick the tank refills `regen` a tick.
 */
export interface StaminaRules {
  max: number;
  drain: number;
  regen: number;
  regenDelayTicks: number;
  minToStart: number;
}

/**
 * Balance: what makes a player-vs-AI battle a contest. Every field is an integer (mm, ticks at
 * `simHz`, permille, cells), so it stays deterministic. The numbers were tuned against
 * scripted players (manual-balance.ts); test/balance.test.ts keeps crews and roles in range.
 */
export interface BalanceRules {
  /**
   * AI agents pick up a loose cell within this distance of its node, on the way or standing
   * (a driven agent's pickupRadiusMilli), instead of only on the node itself, mm.
   */
  aiPickupRadiusMilli: number;
  /** AI agents bank once within this distance of their base node (a driven agent's depositRadiusMilli), mm. */
  aiDepositRadiusMilli: number;
  /**
   * Catch-up pace for AI agents in a match a player drives in, as permille of their speed.
   * A house crew (an AI team facing a player's) runs at opponentSpeedPermille with the scores
   * level, plus opponentPressPermille for each cell it trails by past the first
   * opponentPressGrace, and less opponentEasePermille for each cell it leads by, clamped to
   * [opponentMinPermille, opponentMaxPermille]: it presses when behind and eases off ahead. A player's AI
   * teammates run at allySpeedPermille, plus allyPressPermille for each cell their team trails by, up to allyMaxPermille (they
   * never slow down).
   */
  opponentSpeedPermille: number;
  opponentPressPermille: number;
  opponentPressGrace: number;
  opponentEasePermille: number;
  opponentMinPermille: number;
  opponentMaxPermille: number;
  allySpeedPermille: number;
  allyPressPermille: number;
  allyMaxPermille: number;
  /**
   * While a team's Rush is open (orders.rush.bankTicks from the order), its AI agents run at
   * this permille of their speed (on top of opponentSpeedPermille): the house crew's sprint.
   * 1000 for none. An AI step never passes maxManualStepMilli.
   */
  rushSprintPermille: number;
  /**
   * A disruptor whose quarry is a player-driven carrier more than this far away heads for the
   * carrier's home pocket (or its base, once the carrier is past the pocket) to cut it off,
   * instead of trailing the node it stands on, mm. 0: always trail.
   */
  interceptBeyondMilli: number;
  /**
   * An AI disruptor whose pulse has more than this many ticks of cooldown left plays collector
   * (it can't pulse anyway), then goes back to hunting with its cell banked. 0: never.
   */
  disruptorCollectTicks: number;
  /**
   * A ground pulse knocks loose at least this permille of the victim's cells, rounded up
   * (500: half), and never fewer than the attacker kit's pulseDrop.
   */
  hitDropPermille: number;
  /** A ground pulse on a player-driven agent shoves it this far from the attacker, mm (spread over knockbackTicks). */
  knockbackMilli: number;
  /** Ticks the shove is spread over (each step stays under the web loop's teleport snap). */
  knockbackTicks: number;
  /**
   * Late in a match (the last lateTackleTicks of regulation, overtime, or once either team has
   * banked lateTackleScore) an AI escort with empty hands pulses a player-driven rival carrier
   * that comes within aiReachMilli. It never chases one, and leaves AI carriers alone: a
   * passive late tackle that teaches a player to watch the escorts. 0 turns either trigger off.
   */
  lateTackleTicks: number;
  lateTackleScore: number;
  /**
   * Side-lane fuel: every `sideEveryTicks` (from a seeded offset) a mirrored pair of cells
   * lands on one of `sidePairs`, picked from the seed, when both nodes are free and fewer
   * than `sideLooseCap` cells lie loose. 0: none.
   */
  sideEveryTicks: number;
  sidePairs: readonly (readonly [NodeId, NodeId])[];
  sideLooseCap: number;
  /**
   * Fuel crates: when regulation has each of these many ticks left, `crateCells` cells land
   * together on one of the centre spawns (FUEL_SPAWNS), picked from the seed.
   */
  crateTicksLeft: readonly number[];
  crateCells: number;
}

/** The three abilities, in code order: input code = index + 1. */
export const ABILITY_KINDS = ["fly", "magnet", "freeze"] as const;
export type AbilityKind = (typeof ABILITY_KINDS)[number];

/**
 * The abilities. Only the character a player drives uses them,
 * and only the ones its team brought (MatchConfig.abilities). Integers: ticks, mm, AIM
 * steps (256 a turn).
 */
export interface AbilityRules {
  /** Uses per battle of each ability brought. */
  uses: Record<AbilityKind, number>;
  /** Ticks after an ability's effect ends before the same ability can be used again. */
  cooldownTicks: number;
  /** Fly: ticks of flight. */
  flyTicks: number;
  /** Fly: cruise height above the surface it took off from, mm... */
  flyLiftMilli: number;
  /** ...but never lower than this above the ground, so a flight from the yard clears the deck's edge. */
  flyCeilingMilli: number;
  /** Fly: climb (and descent to cruise) per tick, mm. */
  flyClimbMilli: number;
  /** Fly: horizontal pace, permille of the kit's speed. */
  flyPermille: number;
  /** Magnet: ticks it pulls for. */
  magnetTicks: number;
  /** Magnet: loose cells within this ground distance are pulled in and picked up, mm. */
  magnetRadiusMilli: number;
  /** Freeze: ticks the target stays frozen. */
  freezeTicks: number;
  /** Freeze: reach along the aim, mm. */
  freezeRangeMilli: number;
  /** Freeze: half-angle of its cone, in AIM steps. */
  freezeConeSteps: number;
}

export interface Ruleset {
  regulationSeconds: number;
  overtimeSeconds: number;
  fuelToWin: number;
  depositSeconds: number;
  carryLimit: number;
  /** The lockout any order starts for its whole team. */
  commandCooldownSeconds: number;
  recoverySeconds: number;
  spawnProtectionSeconds: number;
  simHz: number;
  decisionHz: number;
  /** Milli-units traveled per simulation tick. */
  speedMilli: number;
  disruptCooldownSeconds: number;
  knockbackSeconds: number;
  orders: OrderRules;
  manual: ManualRules;
  abilities: AbilityRules;
  balance: BalanceRules;
}

/**
 * Sprint stamina at 30 Hz: a full tank is 3 s of sprint, it refills in about
 * 8 s once 0.5 s have passed without sprinting, and a fresh sprint needs a quarter tank.
 */
const STAMINA_RULES: StaminaRules = {
  max: 1000,
  drain: 11,
  regen: 4,
  regenDelayTicks: 15,
  minToStart: 250,
};

/**
 * Manual control at 30 Hz. A jump (210 mm/tick up, 28 mm/tick² down) is a hop of
 * about 0.8 m that lands after 15 ticks (0.5 s). The cone is ±12 of 256 steps (about ±17°).
 */
export const MANUAL_RULES: ManualRules = {
  sprintPermille: 1350,
  dashPermille: 1800,
  dashTicks: 6,
  dashCooldownTicks: 90,
  jumpVelocityMilli: 210,
  gravityMilli: 28,
  pulseRangeMilli: 6000,
  pulseConeSteps: 12,
  pulseCooldownPermille: 600,
  pickupRadiusMilli: 900,
  depositRadiusMilli: 1500,
  aiReachMilli: 2500,
  switchCooldownTicks: 30,
  edgeClearanceMilli: 600,
  stamina: STAMINA_RULES,
};

/**
 * The abilities at 30 Hz: Fly 3 s at sprint pace, 3.6 m up from the yard (over the
 * deck's 3.2 m edge) or 1.4 m over the deck; Magnet 6 s over 4.5 m; Freeze 3 s at 9 m, ±24
 * steps (about ±34°); 5 s before the same ability again.
 */
const ABILITY_RULES: AbilityRules = {
  uses: { fly: 3, magnet: 2, freeze: 2 },
  cooldownTicks: 150,
  flyTicks: 90,
  flyLiftMilli: 1400,
  flyCeilingMilli: 3600,
  flyClimbMilli: 240,
  flyPermille: 1350,
  magnetTicks: 180,
  magnetRadiusMilli: 4500,
  freezeTicks: 90,
  freezeRangeMilli: 9000,
  freezeConeSteps: 24,
};

/**
 * The balance at 30 Hz, tuned against scripted players: a competent one beats the
 * easiest crew most of the time and the hardest about half, and an idle one loses. In order:
 * - the AI picks up within 0.9 m and banks within 1.5 m, as a driven agent does;
 * - a house crew runs at 1.05× with the scores level, +0.14× a cell past the first it trails
 *   by (up to 1.5×), -0.08× a cell it leads by (down to 0.85×); a player's AI teammates press
 *   +0.08× a cell their team trails by (up to 1.4×);
 * - Rush sprints the rushing team's AI at 1.5× for its 10 s window (how often is the
 *   rival crew's own order policy);
 * - a disruptor cuts a driven carrier more than 4 m away off at its pocket (or base), and
 *   collects while more than 160 ticks of its pulse cooldown are left;
 * - escorts assigned to the player guard an AI collector (or collect), and AI teammates leave
 *   the player the cell nearest it;
 * - a hit knocks loose half the victim's cells (rounded up) and shoves a driven victim 1.2 m;
 * - escorts tackle a driven carrier in reach once either team has 14 or in the last 30 s;
 * - a mirrored side-lane pair every 10 s, and 3-cell fuel crates at 0:45 and 0:20.
 */
const BALANCE_RULES: BalanceRules = {
  aiPickupRadiusMilli: 900,
  aiDepositRadiusMilli: 1500,
  opponentSpeedPermille: 1050,
  opponentPressPermille: 140,
  opponentPressGrace: 1,
  opponentEasePermille: 80,
  opponentMinPermille: 850,
  opponentMaxPermille: 1500,
  allySpeedPermille: 1000,
  allyPressPermille: 80,
  allyMaxPermille: 1400,
  rushSprintPermille: 1500,
  interceptBeyondMilli: 4000,
  disruptorCollectTicks: 160,
  hitDropPermille: 500,
  knockbackMilli: 1200,
  knockbackTicks: 6,
  lateTackleTicks: 900,
  lateTackleScore: 14,
  sideEveryTicks: 300,
  sidePairs: [
    ["aLower", "bLower"],
    ["aUpper", "bUpper"],
  ],
  sideLooseCap: 8,
  crateTicksLeft: [1350, 600],
  crateCells: 3,
};

/** The rules every battle plays. A match uses abilities only when its setup names a loadout (MatchConfig.abilities). */
export const RULES: Ruleset = {
  regulationSeconds: 90,
  overtimeSeconds: 20,
  fuelToWin: 20,
  depositSeconds: 1,
  carryLimit: 3,
  commandCooldownSeconds: 2,
  recoverySeconds: 2,
  spawnProtectionSeconds: 1,
  simHz: SIM_HZ,
  decisionHz: 5,
  speedMilli: 280,
  disruptCooldownSeconds: 8,
  knockbackSeconds: 0.4,
  orders: {
    rush: { rechargeTicks: 450, bankTicks: 300, bankMinCells: 2 },
    regroup: { rechargeTicks: 450, shieldTicks: 90, shieldRadiusMilli: 6000, shieldBlocks: 1, rallyTicks: 180, rallyMinCells: 1 },
    defend: { rechargeTicks: 450, strikeTicks: 90, strikeRangeMilli: 3000 },
  },
  manual: MANUAL_RULES,
  abilities: ABILITY_RULES,
  balance: BALANCE_RULES,
};

export function ticks(seconds: number, hz = SIM_HZ): number {
  return Math.round(seconds * hz);
}
