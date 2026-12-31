/**
 * The proof-of-play board on Sui's testnet (contracts/lofi_proof): where it is, and reading a match
 * from it. The browser, the server and the command line all read it this way, straight from Sui.
 */
import { bcs } from "@mysten/sui/bcs";
import { ObjectError } from "@mysten/sui/client";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { fromHex, toHex } from "@mysten/sui/utils";
import CONTRACT from "../../../../../contracts/lofi_proof/testnet.json";
import type { RankedMode } from "../ranked/play-again";

export { CONTRACT };
/** As the contract numbers them. */
export const MODE_NUMBER: Record<RankedMode, number> = { battle: 0, royale: 1 };

const MatchRecord = bcs.struct("MatchRecord", {
  mode: bcs.u8(),
  player: bcs.byteVector(),
  seed: bcs.u64(),
  rules: bcs.u32(),
  place: bcs.u8(),
  knockouts: bcs.u16(),
  ticks: bcs.u32(),
  logHash: bcs.byteVector(),
  setupHash: bcs.byteVector(),
  /** Kept for a replay held somewhere else. Nothing sets it yet. */
  bundle: bcs.option(bcs.string()),
  referee: bcs.Address,
  recordedAtMs: bcs.u64(),
});

export interface ChainMatch {
  mode: RankedMode;
  seed: number;
  rules: number;
  place: number;
  knockouts: number;
  ticks: number;
  /** sha256, in hex. */
  logHash: string;
  setupHash: string;
  referee: string;
  recordedAtMs: number;
  /** The transaction that wrote it. */
  tx: string | null;
}

export const testnet = () => new SuiGrpcClient({ network: "testnet", baseUrl: "https://fullnode.testnet.sui.io:443" });

/** A match as Sui has it, or null when it isn't there. */
export async function readChainMatch(client: SuiGrpcClient, id: string, signal?: AbortSignal): Promise<ChainMatch | null> {
  let field;
  try {
    field = (await client.core.getDynamicField({ parentId: CONTRACT.matchesTableId, name: { type: "vector<u8>", bcs: bcs.byteVector().serialize(fromHex(id)).toBytes() }, signal })).dynamicField;
  } catch (error) {
    if (error instanceof ObjectError && error.reason === "notFound") return null;
    throw error;
  }
  const record = MatchRecord.parse(field.value.bcs);
  const mode = (Object.keys(MODE_NUMBER) as RankedMode[]).find((name) => MODE_NUMBER[name] === record.mode);
  if (!mode) throw new Error(`The board has a mode this game doesn't: ${record.mode}`);
  return {
    mode,
    seed: Number(record.seed),
    rules: record.rules,
    place: record.place,
    knockouts: record.knockouts,
    ticks: record.ticks,
    logHash: toHex(record.logHash),
    setupHash: toHex(record.setupHash),
    referee: record.referee,
    recordedAtMs: Number(record.recordedAtMs),
    // A record is never written again, so the last transaction to touch it is the one that made it.
    tx: field.previousTransaction,
  };
}
