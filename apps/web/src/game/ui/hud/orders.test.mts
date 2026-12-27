/** Each order's one line (hud/orders.ts), from the ruleset's own numbers. Pure. */
import { RULES } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { ORDER_LINES, orderLines } from "./orders";

describe("order lines", () => {
  it("say what each order does, with the ruleset's numbers", () => {
    expect(ORDER_LINES).toEqual({
      rush: "Carriers holding 2+ cells run home and bank.",
      regroup: "Your richest carrier and anyone within 6 m block the next pulse for 3 s, and that carrier heads home to bank.",
      defend: "For 3 s, your escorts and hunter hit any unguarded rival carrier within 3 m.",
    });
    const orders = RULES.orders;
    const tuned = orderLines({ ...orders, rush: { ...orders.rush, bankMinCells: 3 }, defend: { ...orders.defend, strikeRangeMilli: 2500 } });
    expect(tuned.rush).toContain("3+ cells");
    expect(tuned.defend).toContain("within 3 m");
    // A shield that lasts its window, and no rally, read as such.
    const plain = orderLines({ ...orders, regroup: { ...orders.regroup, shieldBlocks: 0, rallyTicks: 0 } });
    expect(plain.regroup).toBe("Your richest carrier and anyone within 6 m block pulses for 3 s.");
  });
});
