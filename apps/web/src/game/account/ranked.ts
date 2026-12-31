/**
 * Ranked matches, from the browser (server/matches.ts). A match counts on the leaderboard when it
 * starts from a ticket: the server picks its seed, and afterwards plays it again from what you
 * pressed. Signed out, or with no ticket to hand, you play all the same and it isn't ranked.
 *
 * A ticket is fetched ahead (`prepareRanked`), so starting never waits for the network. A finished
 * match waits in localStorage until the server has answered, so a dropped connection or a closed
 * tab doesn't lose it.
 */
import { create } from "zustand";
import type { InputLog } from "../ranked/input-log";
import { ApiError, api } from "./api";
import { useAccountStore } from "./account-store";
import type { Mode, RecordStorage } from "./records";

/** How a match stands: "unranked" from the start, "checking", "waiting" for a connection, "counted", or "refused" (and why). */
export type RankedState = { is: "unranked" | "checking" | "waiting" } | { is: "counted"; /** Its page at /proof, where there is one. */ proof?: string } | { is: "refused"; why: string };

/** The state of each match by its seed, and how many have been counted since the page opened. */
export const useRankedStore = create<{ matches: Record<number, RankedState>; counted: number }>(() => ({ matches: {}, counted: 0 }));

interface Held {
  ticket: string;
  seed: number;
  account: string;
  atMs: number;
}
interface Waiting extends Held {
  setup: object;
  inputs: string;
}

const WAITING_KEY = "lofi.ranked.s1";
/** A ticket is good for a day (server): one is taken only with plenty of that left. */
const FRESH_MS = 6 * 3_600_000;
const KEEP_MS = 24 * 3_600_000;
/** About 100 KB each, of the 5 MB or so a site gets. */
const KEEP = 4;

const ready: Partial<Record<Mode, Held>> = {};
const asking: Partial<Record<Mode, Promise<void>>> = {};
/** Tickets of matches being played. */
const playing = new Map<number, Held>();

const accountId = () => useAccountStore.getState().account?.id ?? null;
const usable = (held: Held | undefined): held is Held => held !== undefined && held.account === accountId() && Date.now() - held.atMs < FRESH_MS;
const mark = (seed: number, state: RankedState) => useRankedStore.setState(({ matches, counted }) => ({ matches: { ...matches, [seed]: state }, counted: counted + (state.is === "counted" ? 1 : 0) }));

/** Has a ticket ready for the next match, if you're signed in. */
export function prepareRanked(mode: Mode): Promise<void> {
  const account = accountId();
  if (!account || usable(ready[mode])) return Promise.resolve();
  return (asking[mode] ??= (async () => {
    try {
      const { RULES_VERSION } = await import("../ranked/rules-version");
      const { ticket, seed } = await api.matchTicket(mode, RULES_VERSION);
      ready[mode] = { ticket, seed, account, atMs: Date.now() };
    } catch {
      // The next match isn't ranked, and says so.
    } finally {
      delete asking[mode];
    }
  })());
}

/** The seed of a ranked match, or null: play on one of your own. Each is given out once. */
export function takeRankedSeed(mode: Mode): number | null {
  const held = ready[mode];
  delete ready[mode];
  if (!usable(held)) return null;
  playing.set(held.seed, held);
  void prepareRanked(mode);
  return held.seed;
}

export const isRanked = (seed: number) => playing.has(seed);

function storage(): RecordStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readWaiting(): Waiting[] {
  try {
    const saved = JSON.parse(storage()?.getItem(WAITING_KEY) ?? "[]") as Waiting[];
    return Array.isArray(saved) ? saved.filter((match) => typeof match?.ticket === "string" && Date.now() - match.atMs < KEEP_MS) : [];
  } catch {
    return [];
  }
}

function writeWaiting(waiting: Waiting[]): void {
  try {
    if (waiting.length) storage()?.setItem(WAITING_KEY, JSON.stringify(waiting.slice(-KEEP)));
    else storage()?.removeItem(WAITING_KEY);
  } catch {
    // Storage is full or off: what's in hand still goes out now.
  }
}

function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8_192) text += String.fromCharCode(...bytes.subarray(i, i + 8_192));
  return btoa(text);
}

/** Sends a finished match to be checked. Safe to call twice for one seed. */
export function finishRanked(seed: number, setup: object, inputs: InputLog): void {
  if (useRankedStore.getState().matches[seed]) return;
  const held = playing.get(seed);
  playing.delete(seed);
  if (!held) return mark(seed, { is: "unranked" });
  mark(seed, { is: "checking" });
  const match: Waiting = { ...held, setup, inputs: toBase64(inputs.toBytes()) };
  writeWaiting([...readWaiting(), match]);
  void sendWaiting(match);
}

let sending: Promise<void> = Promise.resolve();

/** Sends what's waiting, oldest first; `also` is one storage may not have had room for. */
export function sendWaiting(also?: Waiting): Promise<void> {
  return (sending = sending.then(() => send(also)));
}

async function send(also: Waiting | undefined): Promise<void> {
  const account = accountId();
  if (!account) return;
  const waiting = readWaiting();
  if (also && !waiting.some((match) => match.ticket === also.ticket)) waiting.push(also);
  for (const match of waiting) {
    if (match.account !== account) continue;
    let state: RankedState;
    try {
      const { proof } = await api.finishMatch({ ticket: match.ticket, setup: match.setup, inputs: match.inputs });
      state = { is: "counted", ...(proof ? { proof } : {}) };
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      // It was read and turned down. Anything else is worth another try.
      state = [400, 413, 422].includes(status) ? { is: "refused", why: (error as Error).message } : { is: "waiting" };
    }
    if (state.is !== "waiting") writeWaiting(readWaiting().filter((other) => other.ticket !== match.ticket));
    mark(match.seed, state);
  }
}
