/**
 * Who's signed in, and keeping their progress in step (docs/accounts.md). Everything here is
 * optional: signed out, it only keeps your match records on this device and asks the server nothing.
 *
 * `startAccount` runs once a page. It asks who's signed in only when this browser has been before
 * (a hint in localStorage) or has just come back from Google. While you're signed in it syncs when
 * you arrive, every 45 seconds if something changed, and when you leave or come back to the page.
 */
import { create } from "zustand";
import { ApiError, api, type Account, type ProgressAnswer } from "./api";
import { hashText, ISLAND_KEY, planIsland, settleIsland } from "./island-sync";
import { afterSync, nextBatch, readRecords, withMatch, writeRecords, type Mode, type Outcome, type RecordStorage, type Records } from "./records";
import type { OnPrompt, StoredPasskey } from "./passkey";
import { islandTally, type IslandProgress } from "./standing";

export type AccountStatus = "unknown" | "signed-out" | "signed-in";
export type SyncState = "idle" | "saving" | "saved" | "failed";
/** What the player is waiting on: their device, or a page on its way. */
export type Busy = "create" | "sign" | "again" | "lock" | "lock-check" | "google" | "check" | null;

export interface AccountState {
  status: AccountStatus;
  account: Account | null;
  records: Records;
  sync: SyncState;
  sheetOpen: boolean;
  busy: Busy;
  error: string | null;
  /** The ways in that work here; null until asked. */
  methods: { google: boolean; passkey: boolean; secondLock: boolean } | null;
}

export const useAccountStore = create<AccountState>(() => ({
  status: "unknown",
  account: null,
  records: {},
  sync: "idle",
  sheetOpen: false,
  busy: null,
  error: null,
  methods: null,
}));

const set = useAccountStore.setState;
const get = useAccountStore.getState;

const HINT_KEY = "lofi.account.v1";
const SYNC_EVERY_MS = 45_000;

const GOOGLE_PROBLEMS: Record<string, string> = {
  denied: "You didn’t finish signing in with Google. Nothing changed.",
  expired: "That Google sign-in took too long. Try again.",
  unavailable: "Google sign-in isn’t switched on here yet.",
  busy: "That’s a lot of tries. Wait a little, then try again.",
  failed: "Google sign-in didn’t work. Try again.",
};

function storage(): RecordStorage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function setHint(account: Account | null): void {
  try {
    if (account) storage()?.setItem(HINT_KEY, "1");
    else storage()?.removeItem(HINT_KEY);
  } catch {
    // Storage is off: the next visit starts signed out until you open the sheet.
  }
}

const message = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong. Try again.");

function signedIn(account: Account): void {
  setHint(account);
  set({ status: "signed-in", account, error: null, busy: null });
  void syncProgress();
  void sendRanked();
}

function signedOut(): void {
  setHint(null);
  set({ status: "signed-out", account: null, sync: "idle" });
}

/** Asks who's signed in, and which ways in work here. */
async function checkAccount(): Promise<void> {
  try {
    const { account, google, passkey, secondLock } = await api.me();
    set({ methods: { google, passkey, secondLock } });
    if (account) signedIn(account);
    else signedOut();
  } catch (error) {
    // Can't tell: leave the hint, so the next visit asks again.
    set({ status: "signed-out", error: get().sheetOpen ? message(error) : null });
  }
}

let started = false;

export function startAccount(): void {
  if (started || typeof window === "undefined") return;
  started = true;
  set({ records: readRecords(storage()).total });

  const url = new URL(window.location.href);
  const outcome = url.searchParams.get("account");
  if (outcome) {
    url.searchParams.delete("account");
    window.history.replaceState(window.history.state, "", url);
    if (outcome !== "ok") set({ sheetOpen: true, error: GOOGLE_PROBLEMS[outcome] ?? GOOGLE_PROBLEMS.failed! });
  }
  let known = outcome !== null;
  try {
    known ||= storage()?.getItem(HINT_KEY) != null;
  } catch {
    // Storage is off.
  }
  if (known) void checkAccount();
  else set({ status: "signed-out" });

  setInterval(() => void (hasNews() && syncProgress()), SYNC_EVERY_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      void syncProgress();
      if (get().account) void sendRanked();
    }
    else if (hasNews()) void syncProgress(true);
  });
}

/** Matches still waiting to be checked for the leaderboard (ranked.ts, which needs this file). */
const sendRanked = () => import("./ranked").then(({ sendWaiting }) => sendWaiting());

/* ------------------------------------------------------------------- sync */

/** The save the account turned down (its own is further along) while the island was still open. */
let turnedDown: string | null = null;
const islandOpen = () => window.location.pathname === "/world";

function hasNews(): boolean {
  const account = get().account;
  if (!account) return false;
  const records = readRecords(storage());
  if (records.sending || Object.keys(records.pending).length > 0) return true;
  const plan = planIsland(storage(), account.id);
  return plan.send !== null && !(islandOpen() && turnedDown === hashText(plan.raw!));
}

let running: Promise<void> | null = null;

/** Sends what's new here and takes what's new there. One at a time. */
export function syncProgress(leaving = false): Promise<void> {
  running ??= sync(leaving).finally(() => (running = null));
  return running;
}

async function sync(leaving: boolean): Promise<void> {
  const account = get().account;
  if (!account) return;
  const here = storage();
  const plan = planIsland(here, account.id);
  const records = nextBatch(readRecords(here), () => crypto.randomUUID());
  const batch = records.sending;
  writeRecords(here, records);
  set({ sync: "saving" });
  try {
    const answer: ProgressAnswer = plan.send || batch ? await api.saveProgress({ ...plan.send, ...(batch ? { batch } : {}) }, leaving) : await api.progress();
    // Signed out, or in as someone else, while it was on its way.
    if (get().account?.id !== account.id) return;
    settleIsland(here, account.id, plan, answer, islandOpen());
    turnedDown = answer.kept === "account" ? hashText(plan.raw!) : null;
    const next = afterSync(readRecords(here), answer.records, batch?.id ?? null);
    writeRecords(here, next);
    set({ sync: "saved", records: next.total });
  } catch (error) {
    if (error instanceof ApiError && error.status === 401) signedOut();
    else set({ sync: "failed" });
  }
}

/** Counts a finished match, here and (signed in) in your account. Safe to call twice with one `seed`. */
export function recordMatch(mode: Mode, outcome: Outcome): void {
  if (typeof window === "undefined") return;
  startAccount();
  const before = readRecords(storage());
  const after = withMatch(before, mode, outcome);
  if (after === before) return;
  writeRecords(storage(), after);
  set({ records: after.total });
  void syncProgress();
}

/** Quests finished and things found in the island saved here, or null before you've been. */
export function savedIsland(): [quests: number, finds: number] | null {
  try {
    const save = JSON.parse(storage()?.getItem(ISLAND_KEY) ?? "null") as IslandProgress | null;
    return save && islandTally(save);
  } catch {
    return null;
  }
}

/* ---------------------------------------------------------------- sign in */

export function openSheet(): void {
  set({ sheetOpen: true, error: null });
  if (get().methods === null) void checkAccount();
}

export const closeSheet = () => set({ sheetOpen: false, error: null });

export async function continueWithGoogle(): Promise<void> {
  if (get().busy) return;
  set({ busy: "google", error: null });
  try {
    const { url } = await api.startGoogle(window.location.pathname);
    window.location.assign(url);
  } catch (error) {
    set({ busy: null, error: message(error) });
  }
}

const showPrompt: OnPrompt = (busy) => set({ busy });

function remember(key: string, passkey: StoredPasskey): void {
  try {
    storage()?.setItem(key, JSON.stringify(passkey));
  } catch {
    // Storage is off: the registry knows the passkey too.
  }
}

/** Signs in with a passkey: a new one, or one you have. */
export async function continueWithPasskey(kind: "create" | "use"): Promise<void> {
  if (get().busy) return;
  set({ busy: "check", error: null });
  try {
    const [passkeys, { message: challenge }] = await Promise.all([import("./passkey"), api.challenge()]);
    const here = storage();
    const key = passkeys.passkeyStorageKey(window.location.hostname);
    const device = passkeys.browserPasskeys();
    const proof =
      kind === "create"
        ? await passkeys.createPasskey(device, challenge, showPrompt)
        : await passkeys.signWithPasskey(device, challenge, { known: passkeys.readStoredPasskey(here, key), lookup: api.lookupPasskey, onPrompt: showPrompt });
    set({ busy: "check" });
    const { account } = await passkeys.withBothKeys(proof, api.passkey);
    remember(key, proof.stored);
    signedIn(account);
  } catch (error) {
    set({ busy: null, error: message(error) });
  }
}

/**
 * Whether this browser and your passkey can hold a second lock: false once either has said no, true
 * once the passkey has shown it can, null when only trying will tell.
 */
export async function canHoldLock(): Promise<boolean | null> {
  const passkeys = await import("./passkey");
  const said = passkeys.readStoredPasskey(storage(), passkeys.passkeyStorageKey(window.location.hostname))?.prf;
  const can = await window.PublicKeyCredential?.getClientCapabilities?.().catch(() => null);
  if (can?.["extension:prf"] === false) return false;
  return said ?? null;
}

/** Turns the second lock on or off. Null once it has, or why it hasn't. */
export async function changeSecondLock(on: boolean): Promise<string | null> {
  const { account, busy } = get();
  if (busy || !account) return "One moment, then try again.";
  set({ busy: "check", error: null });
  let key = "";
  let known: StoredPasskey | null = null;
  try {
    const [passkeys, { turnOnLock, turnOffLock }] = await Promise.all([import("./passkey"), import("./second-lock")]);
    key = passkeys.passkeyStorageKey(window.location.hostname);
    known = passkeys.readStoredPasskey(storage(), key);
    const change = { device: passkeys.browserPasskeys(), routes: { challenge: api.lockChallenge, change: api.changeLock }, known, lookup: api.lookupPasskey, onPrompt: showPrompt };
    const done = on ? await turnOnLock(account.id, change) : await turnOffLock(change);
    remember(key, done.stored);
    set({ account: done.account });
    return null;
  } catch (error) {
    const problem = (error as { problem?: unknown } | null)?.problem;
    if (problem === "no-lock" && known) remember(key, { ...known, prf: false });
    // It may have changed all the same, if only the answer was lost, or on another device: ask.
    if (error instanceof ApiError) void checkAccount();
    return problem === "cancelled" ? `No passkey was used. The second lock is still ${on ? "off" : "on"}.` : message(error);
  } finally {
    set({ busy: null });
  }
}

/** Changes your name; throws ApiError in words to show beside the field. */
export async function rename(name: string): Promise<void> {
  const { account } = await api.rename(name);
  set({ account });
}

/** Saves what's new, then signs out. This device keeps its copy. */
export async function signOut(): Promise<void> {
  if (get().busy) return;
  set({ busy: "check", error: null });
  try {
    if (hasNews()) await syncProgress();
    await api.signOut();
    signedOut();
  } catch (error) {
    set({ error: message(error) });
  } finally {
    set({ busy: null });
  }
}
