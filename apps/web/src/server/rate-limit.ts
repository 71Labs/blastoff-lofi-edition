/**
 * Rate limits, counted in the store so every server instance shares them: fixed windows under
 * `rate/<limit>/<keyed hash of who>/<window>`. The hash is keyed with the session secret, so no
 * address is kept anywhere.
 */
import { createHmac } from "node:crypto";
import { HttpError } from "./http";
import type { KeyValueStore } from "./store";

export interface Limit {
  name: string;
  max: number;
  windowSeconds: number;
}

const MINUTE = 60;
const DAY = 86_400;

export const LIMITS = {
  /** Starting or finishing a Google sign-in, per IP (a phone network shares one between many). */
  google: { name: "google", max: 60, windowSeconds: 10 * MINUTE },
  /** Three requests a sign-in with a second lock, two without. */
  passkey: { name: "passkey", max: 90, windowSeconds: 10 * MINUTE },
  /** Asking to turn the second lock on or off, and doing it, per account. */
  secondLock: { name: "second-lock", max: 40, windowSeconds: 10 * MINUTE },
  passkeyLookup: { name: "passkey-lookup", max: 60, windowSeconds: 10 * MINUTE },
  /** New accounts a day, per network (a /24, or a /48). */
  newAccounts: { name: "new-accounts", max: 60, windowSeconds: DAY },
  rename: { name: "rename", max: 20, windowSeconds: 10 * MINUTE },
  progressRead: { name: "progress-read", max: 120, windowSeconds: 10 * MINUTE },
  standings: { name: "standings", max: 120, windowSeconds: 10 * MINUTE },
  /** Asking for a match, and sending one back: the shortest takes longer than these allow for. */
  matchTicket: { name: "match-ticket", max: 60, windowSeconds: 10 * MINUTE },
  match: { name: "match", max: 60, windowSeconds: 10 * MINUTE },
  /** Your linked wallet, and a deposit you're following. */
  walletRead: { name: "wallet-read", max: 120, windowSeconds: 10 * MINUTE },
  walletWrite: { name: "wallet-write", max: 40, windowSeconds: 10 * MINUTE },
  thaw: { name: "thaw", max: 120, windowSeconds: 10 * MINUTE },
  /** Making a call, and seeing how yours went: the hub asks again while one settles. */
  call: { name: "call", max: 60, windowSeconds: 10 * MINUTE },
  callsRead: { name: "calls-read", max: 300, windowSeconds: 10 * MINUTE },
  progressWrite: { name: "progress-write", max: 120, windowSeconds: 10 * MINUTE },
} satisfies Record<string, Limit>;

/** The network an address is on: its /24, or its /48 for IPv6. */
export function networkOf(ip: string): string {
  const v4 = /^(?:::ffff:)?(\d{1,3}\.\d{1,3}\.\d{1,3})\.\d{1,3}$/i.exec(ip);
  if (v4) return v4[1]!;
  if (!ip.includes(":")) return ip;
  const [head = "", tail = ""] = ip.toLowerCase().split("::");
  const left = head.split(":").filter(Boolean);
  const right = tail.split(":").filter(Boolean);
  const groups = ip.includes("::") ? [...left, ...Array<string>(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return groups.slice(0, 3).map((group) => group.replace(/^0+(?=.)/, "")).join(":");
}

/** Counts one use; throws 429 past the limit. */
export async function enforceLimit(store: KeyValueStore, secret: string, limit: Limit, who: string, nowMs: number): Promise<void> {
  const window = Math.floor(nowMs / 1000 / limit.windowSeconds);
  const hash = createHmac("sha256", secret).update(`lofi-rate-v1|${limit.name}|${who}`).digest("hex").slice(0, 32);
  if ((await store.count(`rate/${limit.name}/${hash}/${window}`, limit.windowSeconds)) <= limit.max) return;
  const retryAfterSeconds = Math.max(1, Math.ceil((window + 1) * limit.windowSeconds - nowMs / 1000));
  throw new HttpError(429, "too_many", "That’s a lot of tries. Wait a little, then try again.", { retryAfterSeconds });
}
