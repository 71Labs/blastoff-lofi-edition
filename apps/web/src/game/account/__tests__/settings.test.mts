import { describe, expect, it } from "vitest";
import { requireFeature, settingsFromEnv } from "../../../server/settings";

describe("what's switched on", () => {
  it("is nothing in production until a variable says so", () => {
    expect(Object.values(settingsFromEnv({ VERCEL: "1" }))).toEqual([false, false, false, false]);
    expect(settingsFromEnv({ VERCEL: "1", STORM_CALLS: "on" })).toEqual({ calls: true, miner: false, thaw: false, secondLock: false });
    for (const value of ["", " ", "true", "1", "yes"]) expect(settingsFromEnv({ NODE_ENV: "production", STORM_CALLS: value }).calls).toBe(false);
  });

  it("is everything on a dev server, unless one is turned off", () => {
    expect(settingsFromEnv({})).toEqual({ calls: true, miner: true, thaw: true, secondLock: true });
    expect(settingsFromEnv({ HASHI_THAW: "off" }).thaw).toBe(false);
  });

  it("answers 404 for a feature that's off", () => {
    expect(() => requireFeature("thaw", { VERCEL: "1" })).toThrow(expect.objectContaining({ status: 404, code: "off" }));
    expect(() => requireFeature("thaw", { VERCEL: "1", HASHI_THAW: "ON" })).not.toThrow();
  });
});
