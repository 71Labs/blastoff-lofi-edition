import { describe, expect, it } from "vitest";
import { requireFeature, settingsFromEnv } from "../../../server/settings";

describe("what's switched on", () => {
  it("is what's live in production, whatever else a variable says but off", () => {
    expect(settingsFromEnv({ VERCEL: "1" })).toEqual({ calls: true, miner: true, thaw: true, secondLock: true, proof: true });
    for (const value of ["", " ", "on", "ON"]) expect(settingsFromEnv({ NODE_ENV: "production", SECOND_LOCK: value }).secondLock).toBe(true);
  });

  it("lets a variable turn off what's live", () => {
    for (const value of ["off", "OFF", "0", "false"]) expect(settingsFromEnv({ VERCEL: "1", STORM_CALLS: value })).toEqual({ calls: false, miner: true, thaw: true, secondLock: true, proof: true });
  });

  it("is everything on a dev server, unless one is turned off", () => {
    expect(settingsFromEnv({})).toEqual({ calls: true, miner: true, thaw: true, secondLock: true, proof: true });
    expect(settingsFromEnv({ HASHI_THAW: "off" }).thaw).toBe(false);
  });

  it("answers 404 for a feature that's off", () => {
    expect(() => requireFeature("secondLock", { VERCEL: "1", SECOND_LOCK: "off" })).toThrow(expect.objectContaining({ status: 404, code: "off" }));
    expect(() => requireFeature("secondLock", { VERCEL: "1", SECOND_LOCK: "ON" })).not.toThrow();
  });
});
