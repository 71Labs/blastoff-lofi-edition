export const ROLES = ["collect", "escort", "disrupt"] as const;
export const ROUTES = ["safe", "fast"] as const;
export const COMMANDS = ["rush", "regroup", "defend"] as const;
export const FALLBACKS = ["regroup", "hold"] as const;
export const ABILITIES = ["protect_carrier", "none"] as const;
export const DISRUPT_TARGETS = ["highest_fuel_enemy"] as const;

export type Role = (typeof ROLES)[number];
export type Route = (typeof ROUTES)[number];
export type CommandKind = (typeof COMMANDS)[number];
export type Fallback = (typeof FALLBACKS)[number];

export interface StrategySlot {
  slot: 0 | 1 | 2;
  role: Role;
  route?: Route;
  returnAtFuel?: number;
  targetSlot?: 0 | 1 | 2;
  ability?: (typeof ABILITIES)[number];
  target?: (typeof DISRUPT_TARGETS)[number];
}

/** A crew's plan: what each slot does. */
export interface Strategy {
  schemaVersion: 1;
  slots: [StrategySlot, StrategySlot, StrategySlot];
  /** Part of the plan and its hash, but the sim doesn't act on it. */
  fallback: Fallback;
}

export class StrategyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StrategyError";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Checks a plan and fills in its defaults. Throws StrategyError when it isn't a plan the sim can play. */
export function parseStrategy(input: unknown): Strategy {
  if (!isRecord(input)) throw new StrategyError("strategy must be an object");
  if (input.schemaVersion !== 1) throw new StrategyError("unsupported schemaVersion");
  if (!FALLBACKS.includes(input.fallback as Fallback)) throw new StrategyError("invalid fallback");
  return { schemaVersion: 1, slots: parseSlots(input.slots), fallback: input.fallback as Fallback };
}

function parseSlots(raw: unknown): Strategy["slots"] {
  if (!Array.isArray(raw) || raw.length !== 3) {
    throw new StrategyError("strategy requires exactly 3 slots");
  }
  const slots = raw.map((item, index) => parseSlot(item, index)) as Strategy["slots"];
  const seen = new Set<number>();
  for (const slot of slots) {
    if (seen.has(slot.slot)) throw new StrategyError("duplicate slot");
    seen.add(slot.slot);
  }
  assertNoEscortCycle(slots);
  return orderSlots(slots);
}

function parseSlot(raw: unknown, index: number): StrategySlot {
  if (!isRecord(raw)) throw new StrategyError(`slot ${index} must be an object`);
  if (raw.slot !== 0 && raw.slot !== 1 && raw.slot !== 2) throw new StrategyError("slot out of range");
  if (!ROLES.includes(raw.role as Role)) throw new StrategyError("invalid role");
  const slot: StrategySlot = { slot: raw.slot, role: raw.role as Role };

  if (raw.route !== undefined) {
    if (!ROUTES.includes(raw.route as Route)) throw new StrategyError("invalid route");
    slot.route = raw.route as Route;
  }
  if (raw.returnAtFuel !== undefined) {
    if (typeof raw.returnAtFuel !== "number" || !Number.isInteger(raw.returnAtFuel)) {
      throw new StrategyError("returnAtFuel must be an integer");
    }
    if (raw.returnAtFuel < 1 || raw.returnAtFuel > 3) throw new StrategyError("returnAtFuel out of range");
    slot.returnAtFuel = raw.returnAtFuel;
  }
  if (raw.targetSlot !== undefined) {
    if (raw.targetSlot !== 0 && raw.targetSlot !== 1 && raw.targetSlot !== 2) {
      throw new StrategyError("targetSlot out of range");
    }
    if (raw.targetSlot === raw.slot) throw new StrategyError("escort target cannot be self");
    slot.targetSlot = raw.targetSlot;
  }
  if (raw.ability !== undefined) {
    if (raw.ability !== "protect_carrier" && raw.ability !== "none") throw new StrategyError("invalid ability");
    slot.ability = raw.ability;
  }
  if (raw.target !== undefined) {
    if (raw.target !== "highest_fuel_enemy") throw new StrategyError("invalid target");
    slot.target = raw.target;
  }
  if (slot.role === "escort" && slot.targetSlot === undefined) {
    throw new StrategyError("escort requires targetSlot");
  }
  if (slot.role === "collect" && slot.returnAtFuel === undefined) slot.returnAtFuel = 2;
  if (slot.role !== "escort") slot.route = slot.route ?? (slot.role === "disrupt" ? "fast" : "safe");
  return slot;
}

function assertNoEscortCycle(slots: StrategySlot[]): void {
  const escort = new Map<number, number>();
  for (const slot of slots) {
    if (slot.role === "escort" && slot.targetSlot !== undefined) escort.set(slot.slot, slot.targetSlot);
  }
  for (const start of escort.keys()) {
    let cursor: number | undefined = start;
    const seen = new Set<number>();
    while (cursor !== undefined) {
      if (seen.has(cursor)) throw new StrategyError("escort cycle");
      seen.add(cursor);
      cursor = escort.get(cursor);
    }
  }
}

function orderSlots(slots: StrategySlot[]): Strategy["slots"] {
  const ordered = [...slots].sort((a, b) => a.slot - b.slot);
  return [ordered[0]!, ordered[1]!, ordered[2]!];
}

/** JSON with object keys sorted by code unit (the same in every locale), so equal values always give equal text. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  if (isRecord(value)) {
    const keys = Object.keys(value).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${keys.map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

/** 32-bit FNV-1a over UTF-16 code units, as 8 hex digits. */
export function fnv1aHex(text: string): string {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}

/** Names the exact plan a battle played. */
export function strategyHash(strategy: Strategy): string {
  return fnv1aHex(stableStringify(strategy));
}

export const SAMPLE_STRATEGY: Strategy = parseStrategy({
  schemaVersion: 1,
  slots: [
    { slot: 0, role: "collect", route: "safe", returnAtFuel: 2 },
    { slot: 1, role: "escort", targetSlot: 0, ability: "protect_carrier" },
    { slot: 2, role: "disrupt", target: "highest_fuel_enemy", route: "fast" },
  ],
  fallback: "regroup",
});
