/** The deposit address, worked out twice: ours on the server, Hashi's SDK in the browser. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { arkworksToSec1Compressed, generateDepositAddress } from "@mysten/hashi";
import { describe, expect, it } from "vitest";
import { testDepositAddress } from "@/server/bitcoin/deposit-address";

interface Vector {
  mpc_public_key: string;
  guardian_btc_public_key: string;
  derivation_path: string;
  address: { signet: string };
}

/** From Hashi's own repository: crates/hashi-types/src/bitcoin/fixtures. */
const vectors = JSON.parse(readFileSync(new URL("./deposit-address-vectors.json", import.meta.url), "utf8")) as Vector[];
const bytes = (hex: string) => new Uint8Array(Buffer.from(hex, "hex"));
const keysOf = (vector: Vector) => ({ committee: bytes(vector.mpc_public_key), guardian: bytes(vector.guardian_btc_public_key) });

describe("the deposit address", () => {
  it("matches every one of Hashi's published examples", () => {
    expect(vectors.length).toBeGreaterThan(10);
    for (const vector of vectors) expect(testDepositAddress(keysOf(vector), vector.derivation_path)).toBe(vector.address.signet);
  });

  it("comes out the same from ours and the SDK's for 1,000 Sui addresses", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 1000; i += 1) {
      const keys = keysOf(vectors[i % vectors.length]!);
      const digest = createHash("sha256").update(`address ${i}`).digest();
      const ours = testDepositAddress(keys, `0x${digest.toString("hex")}`);
      const theirs = generateDepositAddress({ mpcMasterCompressed: arkworksToSec1Compressed(keys.committee), guardianBtcXOnly: keys.guardian, suiAddress: new Uint8Array(digest), network: "signet" });
      expect(ours).toBe(theirs);
      expect(ours).toMatch(/^tb1p[a-z0-9]{58}$/);
      seen.add(ours);
    }
    expect(seen.size).toBe(1000);
  }, 60_000);

  it("refuses keys and addresses of the wrong shape", () => {
    const keys = keysOf(vectors[0]!);
    const sui = vectors[0]!.derivation_path;
    expect(() => testDepositAddress({ ...keys, guardian: keys.guardian.slice(1) }, sui)).toThrow();
    expect(() => testDepositAddress({ ...keys, committee: keys.committee.slice(1) }, sui)).toThrow();
    expect(() => testDepositAddress(keys, "0x1")).toThrow();
  });
});
