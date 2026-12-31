/**
 * The ML-DSA-65 we use, against NIST's published values (fixtures/ml-dsa-65-acvp.json says which), so a
 * library that changed would be noticed. Sui signs with an empty context; NIST's other contexts go to
 * the library Sui's SDK itself uses, found from there.
 */
import { readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { MLDSA65Keypair, MLDSA65PublicKey } from "@mysten/sui/keypairs/mldsa65";

interface Vector {
  tcId: number;
  pk: string;
  message: string;
  context: string;
  signature: string;
}
const nist = JSON.parse(readFileSync(new URL("./fixtures/ml-dsa-65-acvp.json", import.meta.url), "utf8")) as {
  keyGen: { tcId: number; seed: string; pk: string }[];
  sigVer: (Vector & { testPassed: boolean; reason: string })[];
  sigGen: Vector[];
};
const bytes = (hex: string) => new Uint8Array(Buffer.from(hex, "hex"));
const web = fileURLToPath(new URL("../../../../", import.meta.url));
const sdk = createRequire(path.join(realpathSync(path.join(web, "node_modules/@mysten/sui")), "package.json"));
const { ml_dsa65 } = (await import(/* @vite-ignore */ pathToFileURL(sdk.resolve("@noble/post-quantum/ml-dsa.js")).href)) as {
  ml_dsa65: { verify: (signature: Uint8Array, message: Uint8Array, publicKey: Uint8Array, options: { context: Uint8Array }) => boolean };
};

describe("ML-DSA-65 against NIST's values", () => {
  it.each(nist.keyGen)("makes the public key of seed $tcId", ({ seed, pk }) => {
    expect(Buffer.from(MLDSA65Keypair.fromSeed(bytes(seed)).getPublicKey().toRawBytes()).toString("hex").toUpperCase()).toBe(pk);
  });

  it.each(nist.sigGen)("accepts NIST's signature $tcId, and not with one bit changed", async ({ pk, message, signature }) => {
    const key = new MLDSA65PublicKey(bytes(pk));
    expect(await key.verify(bytes(message), bytes(signature))).toBe(true);
    for (const at of [0, 40, 3_308]) {
      const changed = bytes(signature);
      changed[at]! ^= 1;
      expect(await key.verify(bytes(message), changed)).toBe(false);
    }
    expect(await key.verify(new Uint8Array([...bytes(message), 0]), bytes(signature))).toBe(false);
  });

  it.each(nist.sigVer)("$tcId: $reason", ({ pk, message, context, signature, testPassed }) => {
    expect(ml_dsa65.verify(bytes(signature), bytes(message), bytes(pk), { context: bytes(context) })).toBe(testPassed);
  });
});
