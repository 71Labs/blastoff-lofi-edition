import { describe, expect, it } from "vitest";
import { ByteLru } from "./lru";
import { EMPTY_MANIFEST, parseManifest, pickVariant, variantUrl } from "./manifest";

describe("the manifest", () => {
  it("parses the contract and drops what doesn't fit it", () => {
    const m = parseManifest({
      version: 1,
      sounds: {
        "veh-skid": { group: "vehicle", base: "/audio/open-world/vehicle/veh-skid", loop: true, loopStart: 0.5, loopEnd: 9.5, duration: 10, gainDb: -3 },
        "step-sand": { group: "foley", base: "/audio/open-world/foley/step-sand.m4a", variants: 4 },
        bad: { group: "nope", base: "/x" },
        alsoBad: { group: "foley" },
        "amb-gull": "nope",
      },
    });
    expect(Object.keys(m.sounds).sort()).toEqual(["step-sand", "veh-skid"]);
    expect(m.sounds["veh-skid"]).toMatchObject({ loop: true, loopStart: 0.5, loopEnd: 9.5, variants: 1, gainDb: -3, rpmRef: 0 });
    expect(m.sounds["step-sand"]!.base).toBe("/audio/open-world/foley/step-sand");
    expect(parseManifest(null)).toBe(EMPTY_MANIFEST);
    expect(parseManifest({ sounds: 4 })).toBe(EMPTY_MANIFEST);
  });

  it("resolves an alias to its target's files at a scaled rate", () => {
    const sports = { group: "vehicle", base: "/v/veh-sports-drive", loop: true, loopStart: 0.25, loopEnd: 8.26, duration: 8.5, gainDb: 0, rpmRef: 4500 };
    const m = parseManifest({
      sounds: {
        "veh-sports-drive": sports,
        "veh-muscle-drive": { ...sports, gainDb: -2, rpmRef: 4500, alias: "veh-sports-drive", rateScale: 0.85 },
        "no-base": { group: "vehicle", alias: "veh-sports-drive", rateScale: 2 },
        "missing-target": { group: "vehicle", base: "/v/own", alias: "nope", rateScale: 0.5 },
        chained: { group: "vehicle", base: "/v/x", alias: "veh-muscle-drive" },
        self: { group: "vehicle", base: "/v/self", alias: "self" },
      },
    });
    const muscle = m.sounds["veh-muscle-drive"]!;
    expect(muscle).toMatchObject({ base: "/v/veh-sports-drive", loop: true, loopStart: 0.25, loopEnd: 8.26, gainDb: -2, alias: "veh-sports-drive", rateScale: 0.85 });
    // rate = rpm / rpmRef: 3500 rpm plays the 4500 rpm loop at 3500 / 4500 × 0.85.
    expect(3500 / muscle.rpmRef).toBeCloseTo((3500 / 4500) * 0.85, 10);
    expect(m.sounds["no-base"]).toMatchObject({ base: "/v/veh-sports-drive", rateScale: 2, rpmRef: 2250 });
    expect(m.sounds["missing-target"]).toMatchObject({ base: "/v/own", rpmRef: 0 });
    expect(m.sounds["missing-target"]!.alias).toBeUndefined();
    expect(m.sounds.chained).toMatchObject({ base: "/v/x" });
    expect(m.sounds.chained!.alias).toBeUndefined();
    expect(m.sounds.self!.alias).toBeUndefined();
    expect(m.sounds["veh-sports-drive"]!.rateScale).toBeUndefined();
  });

  it("names variants' files and picks one without repeating the last", () => {
    expect(variantUrl({ base: "/a/step", variants: 4 }, 2)).toBe("/a/step-2.m4a");
    expect(variantUrl({ base: "/a/skid", variants: 1 }, 3)).toBe("/a/skid.m4a");
    for (let i = 0; i < 50; i += 1) {
      const v = pickVariant(3, 2, () => i / 50);
      expect(v).not.toBe(2);
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(3);
    }
    expect(pickVariant(1, 1)).toBe(1);
  });
});

describe("the decoded LRU", () => {
  it("evicts the least recently used over its cap, never a pinned one", () => {
    const lru = new ByteLru<string, number>(100);
    lru.put("a", 1, 40);
    lru.put("b", 2, 40);
    lru.use("a");
    expect(lru.put("c", 3, 40)).toEqual(["b"]);
    expect(lru.has("a")).toBe(true);
    expect(lru.put("d", 4, 40, (k) => k === "a")).toEqual(["c"]);
    expect(lru.bytes).toBe(80);
    lru.delete("a");
    expect(lru.bytes).toBe(40);
  });
});
