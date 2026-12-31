/**
 * The referee: the server's own Sui address, which writes ranked matches on the proof-of-play board
 * (docs/PROOF.md). Testnet only.
 *
 * Its key is made from ACCOUNT_SESSION_SECRET with HKDF under its own label, so there's no new
 * secret to keep and the session secret can't be worked out from it. Never log it or send it
 * anywhere; only its address is public. A new session secret is a new referee, which has to be let
 * on the board again (scripts/proof/set-referee.mjs).
 */
import { hkdfSync } from "node:crypto";
import { bcs } from "@mysten/sui/bcs";
import { SimulationError, type SuiClientTypes } from "@mysten/sui/client";
import type { SuiGrpcClient } from "@mysten/sui/grpc";
import { Ed25519Keypair } from "@mysten/sui/keypairs/ed25519";
import { Transaction } from "@mysten/sui/transactions";
import { fromHex } from "@mysten/sui/utils";
import { CONTRACT, MODE_NUMBER, readChainMatch } from "../../game/proof/chain";
import type { RankedMode } from "../../game/ranked/play-again";

export interface MatchToRecord {
  id: string;
  mode: RankedMode;
  /** sha256 in hex, as the hashes are. */
  player: string;
  seed: number;
  rules: number;
  place: number;
  knockouts: number;
  ticks: number;
  logHash: string;
  setupHash: string;
  /** The player's own Sui address, when they sign in with a passkey: where a first win's badge goes. */
  badgeTo: string | null;
}

/**
 * Why a match isn't on the board yet. "gas", "not-allowed" and "paused" are ours to put right, and
 * hold for every match. "refused" is about this match and won't change. "unreachable" is anything
 * else, and worth another try.
 */
export type Why = "gas" | "not-allowed" | "paused" | "refused" | "unreachable";
export class NotRecorded extends Error {
  constructor(
    readonly why: Why,
    message: string,
  ) {
    super(message);
  }
}

export interface Referee {
  address: string;
  /** Records a match, or finds it already there. Its transaction. Throws NotRecorded. */
  record(match: MatchToRecord): Promise<string | null>;
  /** Whether it could record a match now. */
  health(): Promise<"ready" | "gas" | "not-allowed" | "paused">;
}

/** The most a record may cost, in MIST: a few times what a first win and its badge do. */
const GAS_BUDGET = 30_000_000n;
const WAIT_MS = 15_000;
/** As contracts/lofi_proof/sources/board.move numbers them. */
const ABORT = { wrongVersion: 0, paused: 1, notReferee: 2, alreadyRecorded: 3 };

export const refereeKey = (secret: string) => Ed25519Keypair.fromSecretKey(new Uint8Array(hkdfSync("sha256", secret, "", "lofi-proof-referee-v1", 32)));

function recordTransaction(sender: string, match: MatchToRecord): Transaction {
  const tx = new Transaction();
  const bytes = (hex: string) => tx.pure(bcs.byteVector().serialize(fromHex(hex)));
  tx.moveCall({
    target: `${CONTRACT.packageId}::board::record`,
    arguments: [
      tx.object(CONTRACT.boardId),
      bytes(match.id),
      tx.pure.u8(MODE_NUMBER[match.mode]),
      bytes(match.player),
      tx.pure.u64(match.seed),
      tx.pure.u32(match.rules),
      tx.pure.u8(match.place),
      tx.pure.u16(match.knockouts),
      tx.pure.u32(match.ticks),
      bytes(match.logHash),
      bytes(match.setupHash),
      tx.pure.option("string", null),
      tx.pure.option("address", match.badgeTo),
      tx.object.clock(),
    ],
  });
  tx.setSender(sender);
  // Gas comes from the address's balance, not a coin. With no owned object in the transaction, two
  // servers can send at the same moment without locking each other out.
  tx.setGasPayment([]);
  tx.setGasBudget(GAS_BUDGET);
  return tx;
}

/** What the chain said went wrong when it ran a transaction. */
class Failed extends Error {
  constructor(readonly execution: SuiClientTypes.ExecutionError | null) {
    super(execution?.message ?? "The transaction failed");
  }
}

/** The number the board aborted with, or null when it was something else. */
function abortCode(error: unknown): number | null {
  const execution = error instanceof Failed ? error.execution : error instanceof SimulationError ? error.executionError : null;
  return execution?.$kind === "MoveAbort" && execution.MoveAbort.location?.module === "board" ? Number(execution.MoveAbort.abortCode) : null;
}

export function suiReferee(secret: string, client: SuiGrpcClient): Referee {
  const key = refereeKey(secret);
  const address = key.toSuiAddress();
  const soon = () => AbortSignal.timeout(WAIT_MS);
  const hasGas = async () => BigInt((await client.core.getBalance({ owner: address, signal: soon() })).balance.addressBalance) >= GAS_BUDGET;

  async function send(match: MatchToRecord): Promise<string> {
    // Building tries it out on the network first, so one the board would turn down costs nothing.
    const transaction = await recordTransaction(address, match).build({ client });
    const { signature } = await key.signTransaction(transaction);
    const sent = await client.core.executeTransaction({ transaction, signatures: [signature], signal: soon() });
    if (sent.$kind === "FailedTransaction") throw new Failed(sent.FailedTransaction.status.error);
    return sent.Transaction.digest;
  }

  return {
    address,
    async record(match) {
      try {
        return await send(match);
      } catch (error) {
        const code = abortCode(error);
        const message = error instanceof Error ? error.message : String(error);
        if (code === ABORT.notReferee) throw new NotRecorded("not-allowed", message);
        if (code === ABORT.paused || code === ABORT.wrongVersion) throw new NotRecorded("paused", message);
        if (code !== null && code !== ABORT.alreadyRecorded) throw new NotRecorded("refused", message);
        // Perhaps it was sent before and got through, though we never heard back.
        const found = await readChainMatch(client, match.id, soon()).catch(() => null);
        if (found) return found.tx;
        if (!(await hasGas().catch(() => true))) throw new NotRecorded("gas", "The referee is out of testnet gas");
        throw new NotRecorded("unreachable", message);
      }
    },
    async health() {
      const [{ object }, gas] = await Promise.all([client.core.getObject({ objectId: CONTRACT.boardId, include: { json: true }, signal: soon() }), hasGas()]);
      const board = object.json as { paused?: boolean; referees?: { contents?: string[] } } | null;
      if (board?.paused) return "paused";
      if (!board?.referees?.contents?.includes(address)) return "not-allowed";
      return gas ? "ready" : "gas";
    },
  };
}
