/**
 * Ranked matches (docs/accounts.md): the only way onto the leaderboard.
 *
 * 1. `issueTicket`: a signed-in player asks for a match before it starts. The ticket has the seed,
 *    whose it is and when, under our HMAC, so nothing is kept until it comes back.
 * 2. `countMatch`: it comes back with what they pressed. The server plays the match again and counts
 *    what it finds; the browser's own idea of the result isn't even sent. Each ticket counts once,
 *    no sooner than the match takes to play, and an account can't have played longer than it has
 *    existed.
 *
 * What this proves is that those inputs earn that result under the game's rules. It can't tell a
 * person from a program that plays well.
 */
import { createHmac } from "node:crypto";
import { parseStrategy, royale } from "@lofi/game-core";
import type { CharacterId, Lineup } from "../game/contracts";
import { HOUSE_CREWS, getHouseCrew } from "../game/data/house-crews";
import { ROSTER } from "../game/data/roster";
import { readInputLog } from "../game/ranked/input-log";
import { RULES_VERSION } from "../game/ranked/rules-version";
import { replayBattle, replayRoyale, type Played } from "../game/ranked/replay";
import type { Account } from "./accounts/accounts";
import { randomToken, tokensMatch } from "./cookies";
import { HttpError, badRequest } from "./http";
import { MODES, addVerified, type Mode } from "./progress";
import type { KeyValueStore } from "./store";

/** A long Royale match is well under half of this. */
export const MATCH_MAX_BYTES = 512 * 1024;
/** How long a ticket is good for: a match can wait in the browser for a connection. */
export const TICKET_TTL_MS = 24 * 3_600_000;
const TICKS_PER_SECOND = 30;
const MAX_TICKS: Record<Mode, number> = { battle: 5 * 60 * TICKS_PER_SECOND, royale: 20 * 60 * TICKS_PER_SECOND };
/** Clocks and timers aren't exact. */
const PACE = 0.95;
const TICKET = /^([A-Za-z0-9_-]{20,400})\.([A-Za-z0-9_-]{43})$/;

interface Ticket {
  id: string;
  mode: Mode;
  seed: number;
  account: string;
  rules: number;
  atMs: number;
}

const sign = (secret: string, body: string) => createHmac("sha256", secret).update(`lofi-match-v1.${body}`).digest("base64url");
const refused = (why: string) => new HttpError(422, "not_counted", why);

export function parseMode(raw: unknown): Mode {
  if (!(MODES as readonly unknown[]).includes(raw)) throw badRequest("mode must be royale or battle");
  return raw as Mode;
}

export function issueTicket(secret: string, accountId: string, mode: Mode, rules: unknown, nowMs: number): { ticket: string; seed: number } {
  if (rules !== RULES_VERSION) throw new HttpError(409, "old_game", "The game has been updated. Reload the page to play ranked.");
  const id = randomToken(18);
  // 1..2^31-1, what both engines take.
  const seed = (Buffer.from(id, "base64url").readUInt32BE(0) % 0x7fffffff) + 1;
  const ticket: Ticket = { id, mode, seed, account: accountId, rules: RULES_VERSION, atMs: nowMs };
  const body = Buffer.from(JSON.stringify(ticket)).toString("base64url");
  return { ticket: `${body}.${sign(secret, body)}`, seed };
}

function readTicket(secret: string, raw: unknown, accountId: string, nowMs: number): Ticket {
  const [, body, mac] = (typeof raw === "string" ? TICKET.exec(raw) : null) ?? [];
  if (!body || !mac || !tokensMatch(mac, sign(secret, body))) throw refused("That isn’t a match we started.");
  const ticket = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Ticket;
  if (ticket.account !== accountId) throw refused("That match was started by someone else.");
  if (nowMs - ticket.atMs > TICKET_TTL_MS) throw refused("That match is too old to count.");
  if (ticket.rules !== RULES_VERSION) throw refused("The game was updated during that match, so it can’t be checked.");
  return ticket;
}

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

function replay(ticket: Ticket, setup: unknown, inputs: unknown): Played | null {
  if (!isObject(setup) || typeof inputs !== "string") throw badRequest("A match needs its setup and inputs");
  const frames = readInputLog(Buffer.from(inputs, "base64"), MAX_TICKS[ticket.mode]);
  if (!frames) throw badRequest("inputs isn’t a log this game wrote");
  if (ticket.mode === "royale") {
    const { drop } = setup;
    if (drop !== null && !(Number.isInteger(drop) && (drop as number) >= 0 && (drop as number) < royale.world().dropPoints.length)) throw badRequest("drop isn’t a place on the map");
    return replayRoyale(ticket.seed, drop as number | null, frames);
  }
  const { lineup, strategy, opponent } = setup;
  const known = (id: unknown): id is CharacterId => ROSTER.some((character) => character.id === id);
  if (!Array.isArray(lineup) || lineup.length !== 3 || !lineup.every(known) || new Set(lineup).size !== 3) throw badRequest("lineup must be three yetis");
  if (!HOUSE_CREWS.some((crew) => crew.id === opponent)) throw badRequest("opponent isn’t a crew in this game");
  let plan;
  try {
    plan = parseStrategy(strategy);
  } catch {
    throw badRequest("strategy isn’t one this game takes");
  }
  const squad = { id: "player", name: "Your crew", lineup: lineup as unknown as Lineup, strategy: plan };
  return replayBattle({ seed: ticket.seed, playerTeam: 0, squads: [squad, getHouseCrew(opponent as string)], manual: { slot: 0 } }, frames);
}

/** Checks a finished match and puts it on the board. A ticket sent again answers `again`. */
export async function countMatch(
  store: KeyValueStore,
  secret: string,
  account: Pick<Account, "id" | "createdAtMs">,
  body: Record<string, unknown>,
  nowMs: number,
): Promise<{ counted: Played } | { again: true }> {
  const ticket = readTicket(secret, body.ticket, account.id, nowMs);
  const used = `match-used/${Buffer.from(ticket.id).toString("hex")}`;
  if (!(await store.putIfAbsent(used, 1, { ttlSeconds: TICKET_TTL_MS / 1000 + 3_600 }))) return { again: true };
  let played: Played | null;
  try {
    played = replay(ticket, body.setup, body.inputs);
    if (!played) throw refused("That match wasn’t finished.");
    const ms = (played.ticks / TICKS_PER_SECOND) * 1000 * PACE;
    if (nowMs - ticket.atMs < ms) throw refused("That match was over sooner than it can be played.");
    await addVerified(store, account, ticket.mode, played, ms, nowMs);
  } catch (error) {
    // Ours to put right, so the same match can come again. One that was refused can't.
    if (!(error instanceof HttpError) || error.status === 409) await store.delete(used).catch(() => undefined);
    throw error;
  }
  return { counted: played };
}
