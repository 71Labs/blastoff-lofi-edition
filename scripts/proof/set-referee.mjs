/**
 * Lets a server's referee record on the proof-of-play board, or stops it (docs/PROOF.md):
 *
 *   node scripts/proof/set-referee.mjs --config <admin's client.yaml> --site https://www.playblastoff.fun
 *   node scripts/proof/set-referee.mjs --config <admin's client.yaml> --address 0x… [--remove]
 */
import { CONTRACT, Transaction, adminKey, client, options, refereeAddress, send } from "./testnet.mjs";

const values = options({ remove: { type: "boolean", default: false } }, "Needs --config <client.yaml>, and --site <url> or --address <0x…>. --remove takes one off.");
const key = adminKey(values.config);
const referee = await refereeAddress(values);
const { object } = await client.core.getObject({ objectId: CONTRACT.boardId, include: { json: true } });
if (object.json.referees.contents.includes(referee) !== values.remove) {
  console.log(`${referee} is ${values.remove ? "not on" : "already on"} the list.`);
} else {
  const tx = new Transaction();
  tx.moveCall({
    target: `${CONTRACT.packageId}::board::${values.remove ? "remove_referee" : "add_referee"}`,
    arguments: [tx.object(CONTRACT.boardId), tx.object(CONTRACT.adminCapId), tx.pure.address(referee)],
  });
  console.log(`${values.remove ? "Removed" : "Added"} ${referee}: ${await send(tx, key)}`);
}
