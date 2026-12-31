/**
 * The deposit an account is following in the Thaw. We keep which transaction it is and nothing more:
 * how it's doing is read from Bitcoin and Hashi each time, so it's right after any gap.
 *
 *   thaw/<account id>   { txid, owner, digest, digestAtMs }
 */
import type { DepositAnswer, HashiSide, ThawAnswer } from "@/game/thaw/answer";
import { HttpError, badRequest } from "../http";
import type { KeyValueStore } from "../store";
import { testDepositAddress } from "./deposit-address";
import { hashiReader, type HashiState } from "./hashi";

interface SavedDeposit {
  txid: string;
  owner: string;
  digest: string | null;
  digestAtMs: number | null;
}

/** Sui can take a little while to show a transaction it has just run. */
const SETTLING_MS = 3 * 60_000;
const thawKey = (accountId: string) => `thaw/${accountId}`;

/** An answer, or null when the network can't be read: the page says so and keeps what it had. */
async function attempt<T>(what: string, work: () => Promise<T>): Promise<T | null> {
  try {
    return await work();
  } catch (error) {
    console.error(`[thaw] ${what}: ${error instanceof Error ? error.message : "unknown"}`);
    return null;
  }
}

const readState = () => attempt("Hashi’s state", () => hashiReader().state());

async function follow(store: KeyValueStore, accountId: string, saved: SavedDeposit, state: HashiState | null, nowMs: number): Promise<DepositAnswer> {
  const { txid, owner } = saved;
  const bitcoin = state && (await attempt("Bitcoin", () => hashiReader().bitcoin(txid, testDepositAddress(state.keys, owner))));
  const outputs = bitcoin && bitcoin !== "missing" ? bitcoin.outputs.filter((output) => output.sats >= state!.rules.minSats) : [];
  const read = await attempt("a deposit", () => hashiReader().deposit(owner, txid, outputs, saved.digest));
  if (!read) return { txid, owner, bitcoin, hashi: null };
  const { digest, ...hashi } = read;
  if (digest && digest !== saved.digest) await store.put(thawKey(accountId), { ...saved, digest, digestAtMs: nowMs } satisfies SavedDeposit);
  const settling = hashi.state === "none" && saved.digestAtMs !== null && nowMs - saved.digestAtMs < SETTLING_MS;
  return { txid, owner, bitcoin, hashi: settling ? ({ ...hashi, state: "asked", askedAtMs: saved.digestAtMs } satisfies HashiSide) : hashi };
}

export async function readThaw(store: KeyValueStore, accountId: string, wallet: string | null, nowMs: number): Promise<ThawAnswer> {
  const [state, saved] = await Promise.all([readState(), store.get<SavedDeposit>(thawKey(accountId))]);
  return {
    rules: state?.rules ?? null,
    wallet,
    address: state && wallet ? testDepositAddress(state.keys, wallet) : null,
    deposit: saved ? await follow(store, accountId, saved, state, nowMs) : null,
  };
}

/** Follows a transaction once Bitcoin shows it paying the player's address, or notes that Hashi was told about it. */
export async function saveThaw(store: KeyValueStore, accountId: string, wallet: string | null, input: { txid: unknown; digest: unknown }, nowMs: number): Promise<void> {
  const txid = typeof input.txid === "string" ? input.txid.trim().toLowerCase() : "";
  if (!/^[0-9a-f]{64}$/.test(txid)) throw badRequest("That isn’t a whole transaction ID. It’s 64 letters and numbers.");
  const { digest = null } = input;
  if (digest !== null && !(typeof digest === "string" && /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(digest))) throw badRequest("That isn’t a Sui transaction.");

  const saved = await store.get<SavedDeposit>(thawKey(accountId));
  if (saved?.txid === txid) {
    if (digest) await store.put(thawKey(accountId), { ...saved, digest, digestAtMs: nowMs } satisfies SavedDeposit);
    return;
  }
  if (!wallet) throw new HttpError(409, "no_wallet", "Link a wallet first.");
  const state = await readState();
  const bitcoin = state && (await attempt("Bitcoin", () => hashiReader().bitcoin(txid, testDepositAddress(state.keys, wallet))));
  if (!bitcoin) throw new HttpError(503, "chain_down", "We can’t read the test networks right now. Your coins don’t depend on us. Try again in a few minutes.");
  if (bitcoin === "missing") throw new HttpError(404, "not_found", "Bitcoin’s test network doesn’t have that transaction yet. New ones can take a minute, so check the ID and try again.");
  if (bitcoin.outputs.length === 0) throw new HttpError(422, "pays_elsewhere", "That transaction doesn’t pay your address. Check you copied the right one.");
  await store.put(thawKey(accountId), { txid, owner: wallet, digest, digestAtMs: digest ? nowMs : null } satisfies SavedDeposit);
}

/** Stops following it. The deposit itself carries on without us. */
export const clearThaw = (store: KeyValueStore, accountId: string): Promise<void> => store.delete(thawKey(accountId));
