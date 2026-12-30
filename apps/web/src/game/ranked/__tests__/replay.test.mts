/** A match played again from its log is the match that was played, and the rules' version keeps up with the rules. */
import { InputLog, readInputLog, type Frame } from "../input-log";
import { replayBattle, replayRoyale } from "../replay";
import { RULES_VERSION } from "../rules-version";
import { playBattle, playRoyale } from "./play.mts";

const framesOf = (log: InputLog): Frame[] => readInputLog(log.toBytes(), 40_000)!;

describe("the log", () => {
  it("gives back every tick, idle ones and extremes too", () => {
    const frames: Frame[] = [
      null,
      { moveX: -127, moveZ: 127, aim: 255, buttons: 127, ability: 3 },
      { moveX: -127, moveZ: 127, aim: 255, buttons: 127 },
      null,
      { moveX: 0, moveZ: 0, aim: 0, buttons: 0, gun: 3, slot: 3, fine: 15, rise: -3000 },
      { moveX: 1, moveZ: -1, aim: 7, buttons: 1, rise: 0 },
      { moveX: 1, moveZ: -1, aim: 7, buttons: 1 },
      { moveX: 1, moveZ: -1, aim: 7, buttons: 1, rise: 3000 },
    ];
    const log = new InputLog();
    for (const frame of frames) log.push(frame);
    expect(framesOf(log)).toEqual(frames);
    expect(readInputLog(log.toBytes(), frames.length - 1)).toBeNull();
    // Cut short in the middle of a tick, or with a byte that means nothing.
    expect(readInputLog(log.toBytes().slice(0, -1), 99)).toBeNull();
    expect(readInputLog(new Uint8Array([129]), 99)).toBeNull();
  });
});

describe("a 3v3 played again", () => {
  it.each([[101, "snow-pups"], [202, "avalanche"], [303, "frostbite"], [404, "icewall"]])("comes out as it did (%i, %s)", (seed, opponent) => {
    const { loop, setup, claim } = playBattle(seed, opponent);
    const started = performance.now();
    expect(replayBattle(setup, framesOf(loop.inputs))).toEqual(claim);
    expect(performance.now() - started).toBeLessThan(20_000);
    expect(replayBattle(setup, framesOf(loop.inputs).slice(0, -1))).toBeNull();
    // Another seed is another match.
    expect(replayBattle({ ...setup, seed: seed + 1 }, framesOf(loop.inputs))).not.toEqual(claim);
  });
});

describe("a Royale played again", () => {
  // 5, 9 and 18 last five to seven minutes.
  it.each([[11, null], [12, 0], [13, 3], [5, null], [9, 9], [18, 18]])("comes out as it did (%i, landing %s)", (seed, drop) => {
    const { loop, claim } = playRoyale(seed, drop);
    expect(replayRoyale(seed, drop, framesOf(loop.inputs))).toEqual(claim);
  });
});

it("raises RULES_VERSION when a match plays differently", () => {
  const { claim: battle } = playBattle(777, "avalanche");
  const { claim: royale } = playRoyale(778, 1);
  // Changed on purpose? Raise RULES_VERSION (rules-version.ts), then put the new results here.
  expect({ RULES_VERSION, battle, royale }).toMatchInlineSnapshot(`
    {
      "RULES_VERSION": 1,
      "battle": {
        "knockouts": 1,
        "place": 2,
        "ticks": 1700,
      },
      "royale": {
        "knockouts": 1,
        "place": 14,
        "ticks": 402,
      },
    }
  `);
});
