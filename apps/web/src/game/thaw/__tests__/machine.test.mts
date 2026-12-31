/** Every state a deposit can be in, the ways between them, and a closed tab in each. */
import type { BitcoinSide, DepositAnswer, HashiSide, ThawAnswer, ThawRules } from "../answer";
import { START, inBitcoin, minutesLeft, moving, next, recall, remember, thawState, type Known, type ThawState } from "../machine";

const rules: ThawRules = { minSats: 30_000, withdrawMinSats: 30_000, feeSats: 29_454, confirmations: 6, delayMs: 600_000, paused: false };
const txid = "ab".repeat(32);
const hashi = (state: HashiSide["state"], more: Partial<HashiSide> = {}): HashiSide => ({ state, askedAtMs: null, readyAtMs: null, ...more });
const bitcoin = (confirmations: number, ...sats: number[]): BitcoinSide => ({ confirmations, outputs: sats.map((n, vout) => ({ vout, sats: n })) });
const deposit = (b: DepositAnswer["bitcoin"], h: DepositAnswer["hashi"]): DepositAnswer => ({ txid, owner: "0x1", bitcoin: b, hashi: h });
const answer = (d: DepositAnswer | null, r: ThawRules | null = rules): ThawAnswer => ({ rules: r, wallet: "0x1", address: "tb1p", deposit: d });
const given = (d: DepositAnswer | null, r: ThawRules | null = rules): Known => next({ ...START, sent: true }, { type: "answer", answer: answer(d, r) });

const everyState: [string, Known, ThawState][] = [
  ["address", next(START, { type: "answer", answer: answer(null) }), { at: "address" }],
  ["looking", given(null), { at: "looking" }],
  ["telling", given(deposit(bitcoin(0, 50_000), hashi("none"))), { at: "telling", txid, sats: 50_000, outputs: [{ vout: 0, sats: 50_000 }], again: false }],
  ["telling again", given(deposit(bitcoin(9, 50_000), hashi("expired"))), { at: "telling", txid, sats: 50_000, outputs: [{ vout: 0, sats: 50_000 }], again: true }],
  ["freezing", given(deposit(bitcoin(2, 50_000), hashi("asked"))), { at: "freezing", txid, sats: 50_000, blocks: 2, needed: 6 }],
  ["handing over, not agreed yet", given(deposit(bitcoin(6, 50_000), hashi("asked"))), { at: "handing", txid, sats: 50_000, readyAtMs: null }],
  ["handing over, agreed", given(deposit(bitcoin(7, 50_000), hashi("approved", { readyAtMs: 99 }))), { at: "handing", txid, sats: 50_000, readyAtMs: 99 }],
  ["thawed", given(deposit(bitcoin(9, 50_000), hashi("minted"))), { at: "thawed", txid, sats: 50_000 }],
  ["too small", given(deposit(bitcoin(3, 29_999), hashi("none"))), { at: "tooSmall", txid, sats: 29_999 }],
  ["stuck: can't read Bitcoin", given(deposit(null, hashi("asked"))), { at: "stuck", txid, why: "unread" }],
  ["stuck: can't read Hashi", given(deposit(bitcoin(3, 50_000), null)), { at: "stuck", txid, why: "unread" }],
  ["stuck: dropped by Bitcoin", given(deposit("missing", hashi("none"))), { at: "stuck", txid, why: "missing" }],
  ["stuck: Hashi paused", given(deposit(bitcoin(3, 50_000), hashi("none")), { ...rules, paused: true }), { at: "stuck", txid, why: "paused" }],
];

describe("a deposit", () => {
  it.each(everyState)("is in the right place: %s", (_, known, state) => expect(thawState(known)).toEqual(state));

  it.each(everyState)("comes back to the same place after the tab is closed: %s", (_, known, state) => {
    const back = recall(remember(known));
    expect(back).toEqual(known);
    expect(thawState(back)).toEqual(state);
  });

  it.each(everyState)("can be started over from: %s", (_, known) => {
    expect(thawState(next(known, { type: "restart" }))).toEqual({ at: "address" });
    expect(next(known, { type: "restart" }).rules).toEqual(known.rules);
  });

  it("goes from the address to the coins", () => {
    const story: [Known, ThawState["at"]][] = [];
    let known = next(START, { type: "answer", answer: answer(null) });
    const step = (event: Parameters<typeof next>[1]) => story.push([(known = next(known, event)), thawState(known).at]);
    step({ type: "sent" });
    step({ type: "back" });
    step({ type: "sent" });
    for (const [b, h] of [
      [bitcoin(0, 50_000), hashi("none")],
      [bitcoin(0, 50_000), hashi("asked")],
      [bitcoin(5, 50_000), hashi("asked")],
      [bitcoin(6, 50_000), hashi("asked")],
      [bitcoin(6, 50_000), hashi("approved", { readyAtMs: 5 })],
      [bitcoin(8, 50_000), hashi("minted")],
    ] as const)
      step({ type: "answer", answer: answer(deposit(b, h)) });
    expect(story.map(([, at]) => at)).toEqual(["looking", "address", "looking", "telling", "freezing", "freezing", "handing", "handing", "thawed"]);
  });

  it("keeps what it knew when a network goes quiet, but not for another transaction", () => {
    const known = given(deposit(bitcoin(4, 50_000), hashi("asked")));
    const quiet = next(known, { type: "answer", answer: answer(deposit(null, null), null) });
    expect(thawState(quiet)).toEqual(thawState(known));
    const other = next(known, { type: "answer", answer: answer({ ...deposit(null, null), txid: "cd".repeat(32) }) });
    expect(thawState(other)).toMatchObject({ at: "stuck", why: "unread" });
  });

  it("counts only what's big enough: small parts don't add up", () => {
    expect(thawState(given(deposit(bitcoin(1, 20_000, 40_000, 50_000), hashi("none"))))).toMatchObject({ at: "telling", sats: 90_000, outputs: [{ vout: 1 }, { vout: 2 }] });
    expect(thawState(given(deposit(bitcoin(1, 20_000, 20_000), hashi("none"))))).toMatchObject({ at: "tooSmall", sats: 40_000 });
  });

  it("follows the minimum Hashi has now, whatever it was", () => {
    expect(thawState(given(deposit(bitcoin(1, 50_000), hashi("none")), { ...rules, minSats: 100_000_000 }))).toMatchObject({ at: "tooSmall" });
  });

  it("watches only while something can change by itself", () => {
    expect(everyState.filter(([, known]) => !moving(thawState(known))).map(([name]) => name)).toEqual(["address", "looking", "thawed", "too small"]);
  });

  it("starts fresh from a memory that isn't ours", () => {
    for (const text of [null, "", "nonsense", "{}", "[]", "null", '{"v":2,"sent":true,"deposit":null}', '{"v":1,"sent":true,"deposit":{"txid":"<script>"}}']) expect(recall(text)).toEqual(START);
  });
});

it("writes amounts and times plainly", () => {
  expect([100_000_000, 50_000_000, 100_000, 100_000_719, 1, 0, 1_000_000_000].map(inBitcoin)).toEqual(["1", "0.5", "0.001", "1.00000719", "0.00000001", "0", "10"]);
  expect([minutesLeft(0, 6), minutesLeft(5, 6), minutesLeft(9, 6)]).toEqual([60, 10, 0]);
});
