import { describe, expect, it } from "vitest";
import { KITS_VERSION, kitHash, kitsForRoles } from "../src/kits";
import { PERKS, kitsForCharacters } from "../src/perks";
import { RULES } from "../src/rules";
import { SAMPLE_STRATEGY, stableStringify, strategyHash } from "../src/strategy";

describe("replay identity", () => {
  it("sorts keys by code unit, not by locale", () => {
    // Locale collation would put "carryall" before "carryLimit" (case-insensitive primary order).
    expect(stableStringify({ carryall: 1, carryLimit: 2, B: 3, a: 4 })).toBe('{"B":3,"a":4,"carryLimit":2,"carryall":1}');
  });

  it("pins the sample strategy and kit hashes", () => {
    expect(strategyHash(SAMPLE_STRATEGY)).toBe("7f689d26");
    // The hash folds in the table's version, so the same kits hash apart under another label.
    expect(kitHash(kitsForRoles(["Collector", "Defender", "Disruptor"]), "kits-v2")).toBe("264c2686");
    expect(KITS_VERSION).toBe("kits-v3");
    expect(kitHash(kitsForRoles(["Collector", "Defender", "Disruptor"]))).toBe("e54921af");
    expect(
      kitHash(
        kitsForCharacters([
          { id: "pema", role: "Collector" },
          { id: "boulder", role: "Defender" },
          { id: "shiver", role: "Disruptor" },
        ]),
      ),
    ).toBe("39284368");
  });

  it("pins every number in the rules and the perks (sha256 of their canonical JSON)", async () => {
    const sha256 = async (value: unknown): Promise<string> => {
      const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(stableStringify(value)));
      return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    };
    expect(await sha256(RULES)).toBe("149afa2a531ade889ba19a75962aba29d70e50b4afd930ba56b00939a32db10d");
    expect(await sha256(PERKS)).toBe("6f77151a354fc4f34e048026f027b01b9fc3d101f20ba929d863c93efac94472");
  });
});
