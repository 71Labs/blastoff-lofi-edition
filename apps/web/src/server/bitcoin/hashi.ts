/**
 * Hashi and Bitcoin, read live, on their test networks and nowhere else. The network, the package
 * and the object are fixed here: there's no setting, argument or flag that points this at real
 * Bitcoin, and before it answers it checks that the chain it reached is the test one.
 */
import { hashi } from "@mysten/hashi";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import type { BitcoinSide, HashiSide, PaidOutput, ThawRules } from "@/game/thaw/answer";
import { within } from "./chain";
import type { HashiKeys } from "./deposit-address";

const TESTNET_CHAIN = "69WiPg3DAQiwdxfncX6wYQ2siKwAe6L9BZthQea3JNMD";
/** Signet's first block, as Hashi stores it. */
const SIGNET = "0xf61eee3b63a380a477a063af32b2bbc97c9ff9f01f2c4225e973988108000000";
const HASHI_OBJECT = "0x342e908043db6090558ed7766df95bfc3609881b2eac7edb5343dd5bb3ddd1bb";
const HASHI_PACKAGE = "0x5e0b99c31f691742acea5de4ca1bf53c398d5639fed6503a51ffe8035dc68485";
/** Public readers of Bitcoin's signet, in the order we ask. They get a transaction id and nothing about who's asking. */
const SIGNET_READERS = ["https://blockstream.info/signet/api", "https://mempool.space/signet/api"];

export interface HashiState {
  rules: ThawRules;
  keys: HashiKeys;
}

export interface HashiReader {
  state(): Promise<HashiState>;
  /** How a deposit is doing. `digest`: the Sui transaction that told Hashi, when we know it. */
  deposit(owner: string, txid: string, outputs: readonly PaidOutput[], digest: string | null): Promise<HashiSide & { digest: string | null }>;
  /** What a Bitcoin transaction pays to an address, or "missing". */
  bitcoin(txid: string, address: string): Promise<BitcoinSide | "missing">;
}

const connect = () => new SuiGrpcClient({ network: "testnet", baseUrl: "https://fullnode.testnet.sui.io:443" }).$extend(hashi());
let client: ReturnType<typeof connect> | null = null;
const testnet = () => (client ??= connect());

const WAIT_MS = 8_000;
const STATE_FRESH_MS = 30_000;
let kept: { atMs: number; state: HashiState } | null = null;

/** The two keys, read from the chain's own record of Hashi, not through the SDK. */
async function readKeys(): Promise<HashiKeys> {
  const { objects } = await testnet().core.getObjects({ objectIds: [HASHI_OBJECT], include: { json: true } });
  const found = objects[0];
  if (!found || found instanceof Error) throw new Error("No Hashi object");
  const json = found.json as { committee_set: { mpc_public_key: string }; config: { config: { contents: { key: string; value: { pos0: unknown } }[] } } };
  const guardian = json.config.config.contents.find((entry) => entry.key === "guardian_btc_public_key")?.value.pos0;
  if (typeof guardian !== "string") throw new Error("Hashi has no guardian key");
  return { committee: new Uint8Array(Buffer.from(json.committee_set.mpc_public_key, "base64")), guardian: new Uint8Array(Buffer.from(guardian, "base64")) };
}

async function readState(): Promise<HashiState> {
  if (kept && Date.now() - kept.atMs < STATE_FRESH_MS) return kept.state;
  const sui = testnet();
  const [{ chainIdentifier }, config, fees, keys] = await within(Promise.all([sui.core.getChainIdentifier(), sui.hashi.view.all(), sui.hashi.view.withdrawalFees(), readKeys()]), WAIT_MS);
  if (chainIdentifier !== TESTNET_CHAIN || config.bitcoinChainId !== SIGNET) throw new Error("This isn’t the test network");
  const rules: ThawRules = {
    minSats: Number(config.bitcoinDepositMinimum),
    withdrawMinSats: Number(fees.withdrawalMinimumSats),
    feeSats: Number(fees.worstCaseNetworkFeeSats),
    confirmations: Number(config.bitcoinConfirmationThreshold),
    delayMs: Number(config.bitcoinDepositTimeDelayMs),
    paused: config.paused,
  };
  kept = { atMs: Date.now(), state: { rules, keys } };
  return kept.state;
}

const REQUESTS = `query ($sender: SuiAddress!, $type: String!) {
  events(last: 50, filter: { sender: $sender, type: $type }) { nodes { transaction { digest } contents { json } } }
}`;

/**
 * The Sui transaction in which `owner` last told Hashi about `txid`, among their fifty newest. The
 * SDK's own history reads every request an address has ever made, which takes some of them minutes.
 */
async function findRequest(owner: string, txid: string): Promise<string | null> {
  const response = await fetch("https://graphql.testnet.sui.io/graphql", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: REQUESTS, variables: { sender: owner, type: `${HASHI_PACKAGE}::deposit::DepositRequested` } }),
    cache: "no-store",
    signal: AbortSignal.timeout(WAIT_MS),
  });
  const { data } = (await response.json()) as { data?: { events: { nodes: { transaction: { digest: string } | null; contents: { json: { utxo_id: { txid: string } } } }[] } } | null };
  if (!data) throw new Error("Sui’s index gave no answer");
  // Hashi keeps the id backwards, as Bitcoin does inside a block.
  const backwards = `0x${Buffer.from(txid, "hex").reverse().toString("hex")}`;
  return data.events.nodes.filter((event) => event.contents.json.utxo_id.txid === backwards).at(-1)?.transaction?.digest ?? null;
}

const millis = (at: bigint | null) => (at === null ? null : Number(at));

async function readDeposit(owner: string, txid: string, outputs: readonly PaidOutput[], digest: string | null): Promise<HashiSide & { digest: string | null }> {
  const { view } = testnet().hashi;
  // In Hashi's pool: finished, whoever asked for it.
  if (outputs.length > 0) {
    const used = await within(view.findUsedUtxos(outputs.map(({ vout }) => ({ txid: `0x${txid}`, vout }))), WAIT_MS);
    if (used.every((output) => output.isUsed)) return { state: "minted", askedAtMs: null, readyAtMs: null, digest };
  }
  const read = async (of: string) => {
    const info = await within(view.depositStatus(of), WAIT_MS);
    // Someone else's request, or another deposit's, says nothing about this one.
    return info && info.btcTxid.replace(/^0x/, "") === txid && info.recipient === owner ? info : null;
  };
  let found = digest ? await read(digest) : null;
  if (!found) {
    // The tab may have closed between the wallet sending it and us hearing.
    const theirs = await findRequest(owner, txid);
    if (theirs && theirs !== digest) found = await read(theirs);
  }
  if (!found) return { state: "none", askedAtMs: null, readyAtMs: null, digest };
  if (found.status === "unknown") throw new Error("Hashi’s answer isn’t clear");
  const state = found.status === "confirmed" ? "minted" : found.status === "expired" ? "expired" : found.approvalTimestampMs === null ? "asked" : "approved";
  return { state, askedAtMs: millis(found.timestampMs), readyAtMs: millis(found.confirmableAtMs), digest: found.suiTxDigest };
}

interface Esplora {
  vout: { scriptpubkey_address?: string; value: number }[];
  status: { confirmed: boolean; block_height?: number };
}

async function readBitcoin(txid: string, address: string): Promise<BitcoinSide | "missing"> {
  let failure: unknown = null;
  for (const reader of SIGNET_READERS) {
    try {
      const get = (path: string) => fetch(`${reader}${path}`, { cache: "no-store", signal: AbortSignal.timeout(WAIT_MS) });
      const [tx, tip] = await Promise.all([get(`/tx/${txid}`), get("/blocks/tip/height")]);
      if (tx.status === 404) return "missing";
      if (!tx.ok || !tip.ok) throw new Error(`${reader} answered ${tx.status} and ${tip.status}`);
      const { vout, status } = (await tx.json()) as Esplora;
      const height = Number(await tip.text());
      if (!Number.isSafeInteger(height)) throw new Error(`${reader} gave no height`);
      return {
        confirmations: status.confirmed && status.block_height ? Math.max(1, height - status.block_height + 1) : 0,
        outputs: vout.flatMap((output, i) => (output.scriptpubkey_address === address ? [{ vout: i, sats: output.value }] : [])),
      };
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

const live: HashiReader = { state: readState, deposit: readDeposit, bitcoin: readBitcoin };
let override: HashiReader | null = null;

/** Tests: what the networks answer (null goes back to the real ones). */
export function setHashiReader(reader: HashiReader | null): void {
  override = reader;
}

export const hashiReader = (): HashiReader => override ?? live;
