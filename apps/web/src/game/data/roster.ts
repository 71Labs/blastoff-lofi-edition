/**
 * Every playable character (data/crew.ts) with what the battle needs: its badge for the scene, its
 * crew's plan, and a check that everyone's perk is the one game-core gives them.
 */
import {
  PERK_CHARACTER_IDS,
  perkFor,
  strategyForRoles,
  type Strategy,
} from "@lofi/game-core";
import type {
  CharacterId,
  Lineup,
  RosterCharacter,
} from "../contracts";
import { ART } from "../ui/art-manifest";
import { getYeti, type Yeti } from "./crew";

export type RosterEntry = RosterCharacter & Pick<Yeti, "perk">;

/** Every character, in game-core's perk-table order. */
export const ROSTER: readonly RosterEntry[] = (PERK_CHARACTER_IDS as readonly CharacterId[]).map((id) => {
  const { name, role, accent, perk } = getYeti(id);
  const real = perkFor(id);
  if (real?.name !== perk.name || real.role !== role) throw new Error(`${id}'s perk or role isn't the one in game-core's PERKS`);
  return { id, name, role, accent, badgeUrl: ART.badges[id], perk };
});

const BY_ID = new Map<CharacterId, RosterEntry>(ROSTER.map((character) => [character.id, character]));

export function getCharacter(id: CharacterId): RosterEntry {
  const character = BY_ID.get(id);
  if (!character) throw new Error(`Unknown character ${id}`);
  return character;
}

export function isCharacterId(value: unknown): value is CharacterId {
  return typeof value === "string" && BY_ID.has(value as CharacterId);
}

/**
 * Builds a valid Strategy for a lineup from each character's plan role: game-core's
 * strategyForRoles, the same mapping the balance harness and house crews use.
 * - Escorts guard the first collector in the lineup.
 * - A lineup with no collector would never score, so its first slot collects (safe, 2).
 */
export function strategyForLineup(lineup: Lineup): Strategy {
  const [a, b, c] = lineup.map((id) => getCharacter(id).role);
  return strategyForRoles([a!, b!, c!]);
}

/** The crew you start with: Lofi in the lead (the one you drive), then Pema and Tashi. */
export const DEFAULT_LINEUP: Lineup = ["lofi", "pema", "tashi"];
