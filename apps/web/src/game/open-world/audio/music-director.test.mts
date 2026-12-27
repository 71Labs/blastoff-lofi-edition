import { describe, expect, it } from "vitest";
import {
  ARRIVAL_WAIT,
  COMBAT_FADE,
  COMBAT_TRACK,
  DOCKWARDEN_P1_TRACK,
  DOCKWARDEN_P2_TRACK,
  FAMILY_TRACK,
  HAULBACK_TRACK,
  PLAY_FOR,
  REST_FOR,
  discover,
  freshDirector,
  stepDirector,
  stingFor,
  type DirectorInput,
} from "./music-director";
import { ALL_SPEC_IDS } from "./spec-ids";

const calm = (now: number, more: Partial<DirectorInput> = {}): DirectorInput => ({ now, family: "coast", combat: false, boss: null, radio: false, dead: false, ...more });
const half = () => 0.5;

/** Steps the director every quarter second from `from` to `to`, recording each change. */
function run(s: ReturnType<typeof freshDirector>, from: number, to: number, input: (t: number) => DirectorInput) {
  const log: { t: number; mode: string; track: string | null }[] = [];
  for (let t = from; t <= to; t += 0.25) {
    const before = s.changes;
    stepDirector(s, input(t), half);
    if (s.changes !== before) log.push({ t, mode: s.mode, track: s.track });
  }
  return log;
}

describe("the music director", () => {
  it("waits a moment on arrival, plays the district's family, then rests 40–90 s, then plays again", () => {
    const s = freshDirector(0);
    const log = run(s, 0, 600, (t) => calm(t));
    expect(log[0]).toMatchObject({ mode: "explore", track: FAMILY_TRACK.coast });
    expect(log[0]!.t).toBeGreaterThanOrEqual(ARRIVAL_WAIT);
    const rest = log[1]!;
    expect(rest.track).toBeNull();
    const played = rest.t - log[0]!.t;
    expect(played).toBeGreaterThanOrEqual(PLAY_FOR[0]);
    expect(played).toBeLessThanOrEqual(PLAY_FOR[1] + 0.5);
    const again = log[2]!;
    expect(again.track).toBe(FAMILY_TRACK.coast);
    expect(again.t - rest.t).toBeGreaterThanOrEqual(REST_FOR[0]);
    expect(again.t - rest.t).toBeLessThanOrEqual(REST_FOR[1] + 0.5);
  });

  it("crossfades to another district's family without resetting the clock", () => {
    const s = freshDirector(0);
    run(s, 0, 10, (t) => calm(t));
    const until = s.until;
    stepDirector(s, calm(11, { family: "industrial" }), half);
    expect(s.track).toBe(FAMILY_TRACK.industrial);
    expect(s.until).toBe(until);
  });

  it("goes to the combat track in 1.5 s when a fight engages, holds it, then rests", () => {
    const s = freshDirector(0);
    run(s, 0, 10, (t) => calm(t));
    stepDirector(s, calm(12, { combat: true }), half);
    expect(s).toMatchObject({ mode: "combat", track: COMBAT_TRACK, fade: COMBAT_FADE });
    stepDirector(s, calm(14), half);
    expect(s.mode).toBe("combat");
    stepDirector(s, calm(20), half);
    expect(s.mode).toBe("rest");
    expect(s.track).toBeNull();
  });

  it("plays the Frosttusk's theme, and the Frostwarden's two phases", () => {
    const s = freshDirector(0);
    stepDirector(s, calm(1, { boss: { kind: "haulback", phase: 1 }, combat: true }), half);
    expect(s.track).toBe(HAULBACK_TRACK);
    stepDirector(s, calm(2, { boss: { kind: "dockwarden", phase: 1 }, combat: true }), half);
    expect(s.track).toBe(DOCKWARDEN_P1_TRACK);
    stepDirector(s, calm(3, { boss: { kind: "dockwarden", phase: 2 }, combat: true }), half);
    expect(s.track).toBe(DOCKWARDEN_P2_TRACK);
    // An elite (the Bulwark) is a fight.
    stepDirector(s, calm(4, { boss: { kind: "crusher", phase: 1 } }), half);
    expect(s.track).toBe(COMBAT_TRACK);
  });

  it("stays quiet for the radio, and comes back after it", () => {
    const s = freshDirector(0);
    run(s, 0, 10, (t) => calm(t));
    stepDirector(s, calm(11, { radio: true }), half);
    expect(s).toMatchObject({ mode: "radio", track: null });
    stepDirector(s, calm(12), half);
    expect(s.mode).toBe("rest");
    stepDirector(s, calm(15), half);
    expect(s).toMatchObject({ mode: "explore", track: FAMILY_TRACK.coast });
  });

  it("goes quiet when you fall, and rests when you're up", () => {
    const s = freshDirector(0);
    run(s, 0, 10, (t) => calm(t));
    stepDirector(s, calm(11, { dead: true }), half);
    expect(s).toMatchObject({ mode: "silent", track: null });
    stepDirector(s, calm(14), half);
    expect(s.mode).toBe("rest");
  });

  it("starts a district's music after a discovery's sting when resting", () => {
    const s = freshDirector(0);
    run(s, 0, 10, (t) => calm(t));
    stepDirector(s, calm(400), half);
    expect(s.mode).toBe("rest");
    discover(s, 401, 4);
    stepDirector(s, calm(405.25), half);
    expect(s.mode).toBe("explore");
  });

  it("stings the moments, every one an id from the spec", () => {
    expect(stingFor({ kind: "encounter-cleared" })).toBe("sting-camp-cleared");
    expect(stingFor({ kind: "encounter-cleared", boss: true })).toBeNull();
    expect(stingFor({ kind: "boss-defeated" })).toBe("sting-boss-defeated");
    expect(stingFor({ kind: "beacon-lit" })).toBe("sting-beacon-lit");
    expect(stingFor({ kind: "player-dead" })).toBe("sting-fell");
    expect(stingFor({ kind: "discovery" })).toBe("sting-discovery");
    expect(stingFor({ kind: "pickup" })).toBeNull();
    for (const k of ["encounter-cleared", "boss-defeated", "beacon-lit", "player-dead", "discovery"]) expect(ALL_SPEC_IDS.has(stingFor({ kind: k })!)).toBe(true);
    for (const t of [...Object.values(FAMILY_TRACK), COMBAT_TRACK, HAULBACK_TRACK, DOCKWARDEN_P2_TRACK]) expect(ALL_SPEC_IDS.has(t), t).toBe(true);
  });
});
