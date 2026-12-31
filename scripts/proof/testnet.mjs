/**
 * What the proof-of-play scripts share: the contract's addresses, a testnet client, and the admin's
 * key from a Sui client config of its own (the one the contract was published with). The key is read
 * from that config's keystore and never printed. Testnet only: anything else is refused.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { parseArgs } from "node:util";

const root = path.join(import.meta.dirname, "../..");
const web = createRequire(path.join(root, "apps/web/package.json"));
const { SuiGrpcClient } = await import(web.resolve("@mysten/sui/grpc"));
const { Ed25519Keypair } = await import(web.resolve("@mysten/sui/keypairs/ed25519"));
const { isValidSuiAddress } = await import(web.resolve("@mysten/sui/utils"));
export const { Transaction } = await import(web.resolve("@mysten/sui/transactions"));

export const CONTRACT = JSON.parse(readFileSync(path.join(root, "contracts/lofi_proof/testnet.json"), "utf8"));
export const client = new SuiGrpcClient({ network: "testnet", baseUrl: "https://fullnode.testnet.sui.io:443" });

export function stop(message) {
  console.error(message);
  process.exit(1);
}

export function options(extra, usage) {
  try {
    const { values } = parseArgs({ options: { config: { type: "string" }, site: { type: "string" }, address: { type: "string" }, ...extra } });
    if (!values.config || !(values.site || values.address)) stop(usage);
    return values;
  } catch (error) {
    stop(`${error.message}\n${usage}`);
  }
}

/** The key of the config's active address. */
export function adminKey(config) {
  const text = readFileSync(config, "utf8");
  const [, keystore] = /^\s*File:\s*"?([^"\n]+)"?\s*$/m.exec(text) ?? [];
  const [, active] = /^active_address:\s*"?(0x[0-9a-f]{64})"?/m.exec(text) ?? [];
  if (!keystore || !active) stop("That isn't a Sui client config with an active address and a keystore file");
  for (const entry of JSON.parse(readFileSync(keystore, "utf8"))) {
    const bytes = Buffer.from(entry, "base64");
    if (bytes[0] !== 0) continue;
    const key = Ed25519Keypair.fromSecretKey(new Uint8Array(bytes.subarray(1)));
    if (key.toSuiAddress() === active) return key;
  }
  return stop("The keystore has no Ed25519 key for the active address");
}

/** The referee's address: given, or asked of the site it works for. */
export async function refereeAddress({ address, site }) {
  if (!address) {
    const answer = await fetch(new URL("/api/proof/referee", site));
    if (!answer.ok) stop(`${site} answered HTTP ${answer.status}: are proofs switched on there?`);
    ({ address } = await answer.json());
  }
  return isValidSuiAddress(address) ? address : stop("That isn't a Sui address");
}

export async function send(transaction, signer) {
  const { chainIdentifier } = await client.core.getChainIdentifier();
  if (chainIdentifier !== CONTRACT.chainId) stop("That isn't Sui's testnet");
  const result = await client.signAndExecuteTransaction({ transaction, signer });
  if (result.$kind === "FailedTransaction") stop(`It failed: ${result.FailedTransaction.status.error?.message}`);
  await client.waitForTransaction({ result });
  return result.Transaction.digest;
}
