/**
 * Sends a referee testnet SUI for gas, into its address balance, where it pays from
 * (server/proof/referee.ts). A match costs 0.004 to 0.008 SUI:
 *
 *   node scripts/proof/top-up.mjs --config <client.yaml> --site https://www.playblastoff.fun --sui 0.5
 */
import { Transaction, adminKey, client, options, refereeAddress, send, stop } from "./testnet.mjs";

const values = options({ sui: { type: "string", default: "0.5" } }, "Needs --config <client.yaml>, --site <url> or --address <0x…>, and --sui <amount> (0.5).");
const mist = Math.round(Number(values.sui) * 1e9);
if (!(mist > 0 && mist <= 10e9)) stop("--sui takes an amount up to 10");
const key = adminKey(values.config);
const referee = await refereeAddress(values);
const tx = new Transaction();
tx.moveCall({ target: "0x2::balance::send_funds", typeArguments: ["0x2::sui::SUI"], arguments: [tx.balance({ balance: mist }), tx.pure.address(referee)] });
const digest = await send(tx, key);
const { balance } = await client.core.getBalance({ owner: referee });
console.log(`Sent ${values.sui} SUI to ${referee}: ${digest}. It has ${Number(balance.addressBalance) / 1e9} for gas.`);
