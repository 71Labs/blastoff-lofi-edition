/**
 * Checks a match's proof (docs/PROOF.md): reads the record from Sui, then hashes the replay and plays
 * it again. The page and `pnpm verify:match` both run this. The seed, rules, hashes and result all
 * come from Sui, so a replay our server had changed would fail.
 */
import type { Played } from "../ranked/replay";
import { playAgain, readSetup, type RankedMode } from "../ranked/play-again";
import { RULES_VERSION } from "../ranked/rules-version";
import type { ChainMatch } from "./chain";

export const PROOF_ID = /^[0-9a-f]{32}$/;

/** What a replay needs besides its seed: the setup's text, and the log of what was pressed in base64. */
export interface Bundle {
  setup: string;
  log: string;
}

/** A match and its proof, as GET /api/proof/<id> answers. */
export interface ProofAnswer {
  id: string;
  /** The player's name on the leaderboard. */
  name: string;
  mode: RankedMode;
  place: number;
  knockouts: number;
  ticks: number;
  playedAtMs: number;
  /** On Sui, on its way there, or turned down by the board. */
  state: "recorded" | "waiting" | "failed";
  tx: string | null;
  bundle: Bundle | null;
}

export type CheckKey = "sui" | "setup" | "inputs" | "replay";
export interface Check {
  key: CheckKey;
  /** "unknown": it couldn't be checked, which isn't the same as failing. */
  is: "pass" | "fail" | "unknown";
  detail: string;
}
export interface Verdict {
  is: Check["is"];
  checks: Check[];
  record: ChainMatch | null;
}

export interface VerifyTools {
  readChain: (id: string) => Promise<ChainMatch | null>;
  /** The page plays it in a worker. */
  replay?: (mode: RankedMode, seed: number, bundle: Bundle) => Promise<Played | null>;
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const sha256 = async (bytes: Uint8Array<ArrayBuffer>) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

/** Plays a bundle again, here and now. */
export const replayBundle = (mode: RankedMode, seed: number, bundle: Bundle): Played | null => playAgain(mode, seed, readSetup(mode, JSON.parse(bundle.setup)), fromBase64(bundle.log));

const PLACES = new Intl.PluralRules("en", { type: "ordinal" });
const SUFFIX: Partial<Record<Intl.LDMLPluralRule, string>> = { one: "st", two: "nd", few: "rd" };
export const ordinal = (place: number) => `${place}${SUFFIX[PLACES.select(place)] ?? "th"}`;
export const seconds = (ticks: number) => `${Math.floor(ticks / 1_800)}:${String(Math.floor(ticks / 30) % 60).padStart(2, "0")}`;

/** `exact`: with the ticks, for two that may be told apart by nothing else. */
const outcome = (mode: RankedMode, { place, knockouts, ticks }: Played, exact = false) =>
  `${mode === "battle" ? (place === 1 ? "a win" : "not a win") : `${ordinal(place)} place`}, ${knockouts} ${knockouts === 1 ? "knockout" : "knockouts"}, ${seconds(ticks)} long${exact ? ` (${ticks} ticks)` : ""}`;

/** `match`: what our own server says about it, held against Sui. */
export async function verifyMatch(match: Pick<ProofAnswer, "id" | "mode" | "place" | "knockouts" | "ticks" | "bundle">, tools: VerifyTools): Promise<Verdict> {
  const checks: Check[] = [];
  const add = (key: CheckKey, is: Check["is"], detail: string) => checks.push({ key, is, detail });
  const done = (record: ChainMatch | null): Verdict => ({
    is: checks.some((check) => check.is === "fail") ? "fail" : checks.every((check) => check.is === "pass") ? "pass" : "unknown",
    checks,
    record,
  });

  let record: ChainMatch | null;
  try {
    record = await tools.readChain(match.id);
  } catch {
    add("sui", "unknown", "We couldn’t reach Sui. Check your connection and try again.");
    return done(null);
  }
  if (!record) {
    add("sui", "fail", "Sui has no record of this match.");
    return done(null);
  }
  const same = match.mode === record.mode && match.place === record.place && match.knockouts === record.knockouts && match.ticks === record.ticks;
  add("sui", same ? "pass" : "fail", same ? `Recorded as ${outcome(record.mode, record)}.` : `Sui says ${outcome(record.mode, record, true)}. That isn’t what our server says.`);

  const { bundle } = match;
  if (!bundle) {
    add("replay", "unknown", "We no longer have this match’s replay, so it can’t be played again.");
    return done(record);
  }
  let logHash = "";
  try {
    logHash = await sha256(fromBase64(bundle.log));
  } catch {
    // Not even base64: it has no hash, so it can't match.
  }
  const setupOk = (await sha256(new TextEncoder().encode(bundle.setup))) === record.setupHash;
  const logOk = logHash === record.logHash;
  add("setup", setupOk ? "pass" : "fail", setupOk ? "Its fingerprint is the one on Sui." : "Its fingerprint isn’t the one on Sui. It has been changed.");
  add("inputs", logOk ? "pass" : "fail", logOk ? "Their fingerprint is the one on Sui." : "Their fingerprint isn’t the one on Sui. They’ve been changed.");

  if (record.rules !== RULES_VERSION) {
    add("replay", "unknown", `It was played under version ${record.rules} of the rules and this is version ${RULES_VERSION}, so it would play out differently here.`);
    return done(record);
  }
  let played: Played | null = null;
  try {
    played = tools.replay ? await tools.replay(record.mode, record.seed, bundle) : replayBundle(record.mode, record.seed, bundle);
  } catch {
    // A log or a setup the game couldn't have made.
  }
  const matches = played !== null && played.place === record.place && played.knockouts === record.knockouts && played.ticks === record.ticks;
  add("replay", matches ? "pass" : "fail", matches ? `It came out as ${outcome(record.mode, played!)}.` : played ? `It came out as ${outcome(record.mode, played, true)}. Sui says ${outcome(record.mode, record, true)}.` : "It doesn’t play through to the end.");
  return done(record);
}
