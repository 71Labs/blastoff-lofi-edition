/**
 * Who drops: you as any of the fifteen yetis (the one you picked last, on this device), and the
 * other nineteen drawn from the rest of the crew, so a match has every yeti in it.
 */
import type { CharacterId } from "../../contracts";
import { ROSTER, isCharacterId } from "../../data/roster";

/** The one you drop as until you pick: it's his game. */
export const DEFAULT_ROYALE_CHARACTER: CharacterId = "lofi";

/** The yeti each entrant is drawn as: yours first, then the others in turn. */
export function entrantCharacters(player: CharacterId, count: number): CharacterId[] {
  const others = ROSTER.map((c) => c.id).filter((id) => id !== player);
  return Array.from({ length: count }, (_, i) => (i === 0 ? player : others[(i - 1) % others.length]!));
}

type PickStorage = Pick<Storage, "getItem" | "setItem">;
const PICK_KEY = "lofi.royale.character";

function deviceStorage(): PickStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The yeti you dropped as last on this device (Lofi at first). */
export function readRoyalePick(storage: PickStorage | null = deviceStorage()): CharacterId {
  try {
    const value = storage?.getItem(PICK_KEY);
    return isCharacterId(value) ? value : DEFAULT_ROYALE_CHARACTER;
  } catch {
    return DEFAULT_ROYALE_CHARACTER;
  }
}

/** Remembers who you drop as. Best effort: a full or blocked storage just forgets. */
export function saveRoyalePick(id: CharacterId, storage: PickStorage | null = deviceStorage()): void {
  try {
    storage?.setItem(PICK_KEY, id);
  } catch {
    // Not remembered this session.
  }
}
