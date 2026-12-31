/**
 * Every state a deposit can be in. No React, no network, no clock: the page gives it what it knows,
 * and it says where the deposit is.
 *
 * Nothing is remembered between steps except `Known`, and every state is worked out from that, so a
 * closed tab, a dead phone or a day away comes back to the right place.
 */
import type { DepositAnswer, PaidOutput, ThawAnswer, ThawRules } from "./answer";

/** What the page knows. Plain data: `remember` and `recall` take it through storage. */
export interface Known {
  rules: ThawRules | null;
  /** They've said the coins are on the way. */
  sent: boolean;
  deposit: DepositAnswer | null;
}

export type ThawState =
  /** The address, the smallest amount and the fee. */
  | { at: "address" }
  /** Waiting for a transaction ID. */
  | { at: "looking" }
  /** Found on Bitcoin. Hashi doesn't watch Bitcoin by itself: the player's own wallet has to tell it. */
  | { at: "telling"; txid: string; sats: number; outputs: PaidOutput[]; again: boolean }
  | { at: "freezing"; txid: string; sats: number; blocks: number; needed: number }
  /** `readyAtMs` is null until the committee has agreed. */
  | { at: "handing"; txid: string; sats: number; readyAtMs: number | null }
  | { at: "thawed"; txid: string; sats: number | null }
  | { at: "tooSmall"; txid: string; sats: number }
  /** "unread": we can't see the networks. "missing": Bitcoin dropped the transaction. "paused": Hashi has stopped taking deposits. */
  | { at: "stuck"; txid: string; why: "unread" | "missing" | "paused" };

export type ThawEvent =
  | { type: "sent" }
  /** Back to the address. */
  | { type: "back" }
  /** The server answered. What it couldn't read stays as it was. */
  | { type: "answer"; answer: ThawAnswer }
  /** Done with this one, or it was the wrong transaction. */
  | { type: "restart" };

export const START: Known = { rules: null, sent: false, deposit: null };

const total = (outputs: readonly PaidOutput[]) => outputs.reduce((sum, output) => sum + output.sats, 0);

export function thawState({ rules, sent, deposit }: Known): ThawState {
  if (!deposit) return { at: sent ? "looking" : "address" };
  const { txid, bitcoin, hashi } = deposit;
  const paid = bitcoin && bitcoin !== "missing" ? bitcoin.outputs : null;
  if (hashi?.state === "minted") return { at: "thawed", txid, sats: paid && rules ? total(paid.filter((o) => o.sats >= rules.minSats)) || total(paid) : paid ? total(paid) : null };
  if (bitcoin === "missing") return { at: "stuck", txid, why: "missing" };
  if (!paid || !hashi || !rules) return { at: "stuck", txid, why: "unread" };
  // Hashi takes each output by itself, so small ones don't add up to a big one.
  const outputs = paid.filter((output) => output.sats >= rules.minSats);
  if (hashi.state === "none" || hashi.state === "expired") {
    if (outputs.length === 0) return { at: "tooSmall", txid, sats: total(paid) };
    if (rules.paused) return { at: "stuck", txid, why: "paused" };
    return { at: "telling", txid, sats: total(outputs), outputs, again: hashi.state === "expired" };
  }
  const sats = total(outputs) || total(paid);
  const { confirmations } = bitcoin as { confirmations: number };
  if (hashi.state === "asked" && confirmations < rules.confirmations) return { at: "freezing", txid, sats, blocks: confirmations, needed: rules.confirmations };
  return { at: "handing", txid, sats, readyAtMs: hashi.state === "approved" ? hashi.readyAtMs : null };
}

export function next(known: Known, event: ThawEvent): Known {
  switch (event.type) {
    case "sent":
      return { ...known, sent: true };
    case "back":
      return { ...known, sent: false };
    case "restart":
      return { ...START, rules: known.rules };
    case "answer": {
      const { rules, deposit } = event.answer;
      const before = known.deposit?.txid === deposit?.txid ? known.deposit : null;
      return {
        rules: rules ?? known.rules,
        sent: known.sent,
        deposit: deposit && { ...deposit, bitcoin: deposit.bitcoin ?? before?.bitcoin ?? null, hashi: deposit.hashi ?? before?.hashi ?? null },
      };
    }
  }
}

/** Whether there's anything left to watch for. */
export const moving = ({ at }: ThawState): boolean => at === "freezing" || at === "handing" || at === "stuck" || at === "telling";

export const remember = (known: Known): string => JSON.stringify({ v: 1, ...known });

/** What was remembered, or a fresh start from anything that isn't ours. */
export function recall(text: string | null): Known {
  try {
    const { v, rules, sent, deposit } = JSON.parse(text ?? "") as { v: unknown } & Known;
    if (v !== 1 || typeof sent !== "boolean" || (deposit !== null && !/^[0-9a-f]{64}$/.test(deposit.txid))) return START;
    return { rules, sent, deposit };
  } catch {
    return START;
  }
}

/* ------------------------------------------------------------------ words */

/** Sats as test Bitcoin: "1", "0.5", "0.00100719". */
export const inBitcoin = (sats: number): string => {
  const text = String(sats).padStart(9, "0");
  return `${text.slice(0, -8)}.${text.slice(-8)}`.replace(/\.?0+$/, "");
};

/** Signet, like Bitcoin, finds a block about every ten minutes. */
export const minutesLeft = (blocks: number, needed: number): number => Math.max(0, needed - blocks) * 10;
