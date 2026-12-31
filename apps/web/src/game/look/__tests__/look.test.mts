/** The Miner is paint and a hat: with it on, a match is set up, recorded and decided exactly as without. */
import { useLookStore, dressedAs, type Dress } from "../look-store";
import { ROSTER } from "../../data/roster";
import { playBattle, playRoyale } from "../../ranked/__tests__/play.mts";
import { replayBattle, replayRoyale } from "../../ranked/replay";
import { readInputLog } from "../../ranked/input-log";
import { ART } from "../../ui/art-manifest";

afterEach(() => useLookStore.setState({ dress: null }));

function wearing<T>(dress: Dress | null, play: () => T): T {
  useLookStore.setState({ dress });
  return play();
}

describe("the Miner", () => {
  it("is worn by Lofi and nobody else, and isn't one of the crew", () => {
    for (const { id } of ROSTER) expect(dressedAs(id, "miner")).toBe(id === "lofi" ? "miner" : id);
    for (const { id } of ROSTER) expect(dressedAs(id, null)).toBe(id);
    expect(ROSTER.map(({ id }) => id as string)).not.toContain("miner");
    expect(ART.portraits.miner && ART.badges.miner && ART.figures.miner.won).toBeTruthy();
  });

  it("changes nothing about a 3v3: the setup, the engine's own state, the log or the result", () => {
    const [plain, miner] = ([null, "miner"] as const).map((dress) => wearing(dress, () => playBattle(4_242, "avalanche")));
    // The id is a random one for each match, and no rule reads it.
    expect({ ...miner!.setup, id: "" }).toEqual({ ...plain!.setup, id: "" });
    expect(miner!.loop.state).toEqual(plain!.loop.state);
    expect(miner!.loop.inputs.toBytes()).toEqual(plain!.loop.inputs.toBytes());
    expect(miner!.sent).toEqual(plain!.sent);
    expect(miner!.claim).toEqual(plain!.claim);
    // The server, which never hears of a look, plays it to the same end.
    expect(replayBattle(plain!.setup, readInputLog(miner!.loop.inputs.toBytes(), 40_000)!)).toEqual(miner!.claim);
  });

  it("changes nothing about a Royale", () => {
    const [plain, miner] = ([null, "miner"] as const).map((dress) => wearing(dress, () => playRoyale(4_243, 2)));
    expect(miner!.loop.state).toEqual(plain!.loop.state);
    expect(miner!.loop.characters).toEqual(plain!.loop.characters);
    expect(miner!.loop.inputs.toBytes()).toEqual(plain!.loop.inputs.toBytes());
    expect(replayRoyale(4_243, 2, readInputLog(miner!.loop.inputs.toBytes(), 40_000)!)).toEqual(plain!.claim);
  });
});
