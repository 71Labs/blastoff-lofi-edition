/**
 * Your linked Sui wallet, as the server tells it (app/api/wallet/route.ts), and what Lofi wears
 * because of it. The part that talks to wallets (connect.ts) loads only when you press Link.
 */
import { useEffect } from "react";
import { create } from "zustand";
import { ApiError } from "../account/api";
import { useAccount } from "../account/use-account";
import { useLookStore } from "../look/look-store";
import { walletApi, type WalletAnswer } from "./wallet-api";

interface WalletState {
  /** Null until asked. */
  answer: WalletAnswer | null;
  /** Linking isn't switched on here. */
  off: boolean;
  /** We couldn't ask just now. */
  failed: boolean;
  /** Whose answer it is, and when it came. */
  accountId: string | null;
  atMs: number;
}

const EMPTY: WalletState = { answer: null, off: false, failed: false, accountId: null, atMs: 0 };
export const useWalletStore = create<WalletState>(() => EMPTY);

/** As long as the server keeps what it read. */
const FRESH_MS = 10 * 60_000;

function keep(accountId: string, answer: WalletAnswer): void {
  useWalletStore.setState({ answer, off: false, failed: false, accountId, atMs: Date.now() });
  useLookStore.setState({ dress: answer.wearing ? "miner" : null });
}

function forget(): void {
  useWalletStore.setState(EMPTY);
  useLookStore.setState({ dress: null });
}

let asking: { accountId: string; done: Promise<void> } | null = null;

/** Asks once, and again when the answer is ten minutes old. Never throws: a game doesn't wait on it. */
export function loadWallet(accountId: string): Promise<void> {
  const state = useWalletStore.getState();
  if (state.accountId === accountId && Date.now() - state.atMs < FRESH_MS) return Promise.resolve();
  if (asking?.accountId === accountId) return asking.done;
  const done = walletApi
    .read()
    .then(
      (answer) => void (current === accountId && keep(accountId, answer)),
      (error: unknown) => {
        if (current !== accountId) return;
        // Off here, or the server can't say: Lofi is himself.
        useLookStore.setState({ dress: null });
        if (error instanceof ApiError && error.status === 404) useWalletStore.setState({ ...EMPTY, off: true, accountId, atMs: Date.now() });
        else useWalletStore.setState({ ...EMPTY, failed: true });
      },
    )
    .finally(() => (asking = asking?.accountId === accountId ? null : asking));
  asking = { accountId, done };
  return done;
}

/** Who is signed in now: an answer for anyone else is dropped. */
let current: string | null = null;

/** Keeps the wallet and Lofi's look in step with who's signed in. For the hub's sheet and each game's page. */
export function useWallet(): WalletState {
  const { status, account } = useAccount();
  const id = account?.id ?? null;
  useEffect(() => {
    if (status === "unknown") return;
    current = id;
    if (id === null) forget();
    else void loadWallet(id);
  }, [status, id]);
  return useWalletStore();
}

/** Runs a change and keeps what the server answers. Throws ApiError in words to show. */
export async function changeWallet(change: () => Promise<WalletAnswer>): Promise<WalletAnswer> {
  const accountId = current;
  const answer = await change();
  if (accountId !== null && accountId === current) keep(accountId, answer);
  return answer;
}
