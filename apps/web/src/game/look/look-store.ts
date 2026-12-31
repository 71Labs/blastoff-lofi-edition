/**
 * What Lofi is wearing on this screen. The server decides who has the Miner (server/bitcoin/holdings.ts);
 * wallet/wallet-store.ts puts its answer here, and everything that draws Lofi reads it.
 *
 * It's paint and a hat. No rule, setup or input log knows about it, so a match plays, is recorded
 * and is checked exactly the same with it on (look.test.mts).
 */
import { create } from "zustand";
import type { CharacterId } from "../contracts";

export type Dress = "miner";
/** Anybody there's a picture of. */
export type LookId = CharacterId | Dress;

export const useLookStore = create<{ dress: Dress | null }>(() => ({ dress: null }));

export const dressedAs = (id: CharacterId, dress: Dress | null): LookId => (id === "lofi" && dress ? dress : id);

/** Whose picture to show for a yeti. No rival crew has Lofi in it, so in a game he's always you. */
export const useLook = (id: CharacterId): LookId => dressedAs(id, useLookStore((s) => s.dress));
