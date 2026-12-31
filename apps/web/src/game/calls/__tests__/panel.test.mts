/** What the Storm Calls panel makes of the server's answers. */
import type { Call, YourCalls } from "@/server/calls/calls";
import { CALLS_A_DAY, CLOSES_MS as SERVER_CLOSES_MS } from "@/server/calls/calls";
import type { Market, MarketsAnswer } from "@/server/calls/markets";
import * as panel from "../../ui/hub/storm-calls";

const T = Date.UTC(2027, 0, 1, 12, 3);
const market = (over: Partial<Market> = {}): Market => ({ id: "0x1", line: 50_000, expiryMs: T + 60_000, price: 50_010, up: 0.6, down: 0.4, asOfMs: T, low: 0.15, high: 0.85, paused: false, ...over });
const live = (...markets: Market[]): MarketsAnswer => ({ state: "live", markets, last: null });

describe("the panel", () => {
  it("has the server's numbers", () => {
    expect([panel.CLOSES_MS, panel.CALLS_A_DAY]).toEqual([SERVER_CLOSES_MS, CALLS_A_DAY]);
  });

  it("picks the next line, or the one on the five-minute mark", () => {
    const [one, five] = [market(), market({ id: "0x5", expiryMs: T + 120_000 })];
    expect(panel.lineFor([one, five], "one", T)).toBe(one);
    expect(panel.lineFor([one, five], "five", T)).toBe(five);
    expect(panel.lineFor([one, five], "one", T + 60_000)).toBe(five);
    expect(panel.lineFor([one], "five", T)).toBeNull();
  });

  it("keeps the newest line it has been told settled", () => {
    const [older, newer] = [{ id: "0x1", line: 1, expiryMs: T, price: 2 }, { id: "0x2", line: 2, expiryMs: T + 60_000, price: 3 }];
    expect(panel.newerOf(null, older)).toBe(older);
    expect(panel.newerOf(older, newer)).toBe(newer);
    expect(panel.newerOf(newer, older)).toBe(newer);
    expect(panel.newerOf(newer, null)).toBe(newer);
    expect(panel.newerOf(null, null)).toBeNull();
  });

  it("knows when a line can be called", () => {
    const at = (one: Market | null, nowMs = T, answer: MarketsAnswer | null = one ? live(one) : { state: "between", markets: [], last: null }) => panel.momentOf(answer, one, nowMs);
    expect(at(market())).toBe("open");
    expect(at(null, T, null)).toBe("loading");
    expect(at(null)).toBe("between");
    expect(at(null, T, { state: "unreachable", markets: [], last: null })).toBe("unreachable");
    expect(at(market({ asOfMs: T + 41_000 }), T + 40_001)).toBe("closed");
    expect(at(market({ up: 0.9, down: 0.1 }))).toBe("decided");
    expect(at(market({ paused: true }))).toBe("paused");
    // The page lost its connection with a price on screen.
    expect(at(market(), T + panel.STALE_MS + 1)).toBe("unreachable");
  });

  it("shows chances that add up and prices that never cross the line by rounding", () => {
    for (const up of [0.005, 0.145, 0.505, 0.995]) {
      const { up: a, down: b } = panel.percents({ up });
      expect(a + b).toBe(100);
      expect(Math.min(a, b)).toBeGreaterThan(0);
    }
    expect(panel.usd(50_891.56)).toBe("$50,891.56");
    expect(panel.usd(50_891.569999999)).toBe("$50,891.56");
    expect(panel.usd(1_000.29)).toBe("$1,000.29");
  });

  it("finds your call, your last result and what's still settling", () => {
    const call = (over: Partial<Call>): Call => ({ market: "0x1", line: 50_000, expiryMs: T + 60_000, side: "up", chance: 0.6, pays: 17, atMs: T, result: null, ...over });
    const done = call({ market: "0x0", expiryMs: T, result: { price: 1, right: false, points: 0 } });
    const yours: YourCalls = { calls: [call({}), done], left: 18, resetsMs: T, points: 0, right: 0, place: null };
    expect(panel.callOn(yours, market())).toBe(yours.calls[0]);
    expect(panel.callOn(yours, market({ id: "0x2" }))).toBeNull();
    expect(panel.lastResult(yours)).toBe(done);
    expect(panel.settling(yours, T + 59_999)).toBe(false);
    expect(panel.settling(yours, T + 60_000)).toBe(true);
    expect(panel.settling(null, T)).toBe(false);
  });

  it("draws the price against the line inside its box", () => {
    let samples: panel.Sample[] = [];
    for (let i = 0; i < 60; i += 1) samples = panel.withSample(samples, market({ asOfMs: T + i * 3_000, price: 50_000 + 80 * (i % 2 ? 1 : -1) }));
    expect(samples).toHaveLength(31);
    expect(panel.withSample(samples, market({ asOfMs: T }))).toBe(samples);
    const { path, lineY, tip } = panel.picture(samples, 50_000)!;
    const ys = [...path.matchAll(/ (-?[\d.]+)/g)].map((match) => Number(match[1]));
    expect(Math.min(...ys, lineY)).toBeGreaterThan(0);
    expect(Math.max(...ys, lineY)).toBeLessThan(40);
    expect(tip.x).toBe(96);
    expect(tip.y).toBeLessThan(lineY);
    expect(panel.picture([], 50_000)).toBeNull();
  });
});
