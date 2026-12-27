/**
 * Headless tests for the session layer: the store's screen flow and full battles driven
 * through MatchLoop.advance() with fake rAF timestamps. No React, no WebGL. Run command:
 * see vitest.config.mjs next to this file. The .mts extension keeps it out of web tsc.
 */
import { existsSync } from "node:fs";
import { PERK_CHARACTER_IDS, RULES, kitHash, kitsForCharacters, kitsForRoles } from "@lofi/game-core";
import { describe, expect, it, vi } from "vitest";
import type { BattleResult, BattleSetup, Lineup, Squad } from "../../contracts";
import { HOUSE_CREWS } from "../../data/house-crews";
import { getYeti } from "../../data/crew";
import { DEFAULT_LINEUP, ROSTER, getCharacter, strategyForLineup } from "../../data/roster";
import { MatchLoop, isFalling } from "../match-loop";
import { cancelSceneWait, extendSceneWait, isSceneReady, markSceneDrawn, markSceneReady, setActiveLoop, waitForScene } from "../runtime";
import { centerMessage } from "../../ui/hud-model";
import { useGameStore } from "../store";

const LAUNCH = ROSTER.map((character) => character.id);

function squadOf(index: number): Squad {
  const lineup = [LAUNCH[index % 15]!, LAUNCH[(index + 5) % 15]!, LAUNCH[(index + 10) % 15]!] as Squad["lineup"];
  return { id: "player", name: "Test crew", lineup, strategy: strategyForLineup(lineup) };
}

function setupOf(id: number, seed: number, squad: Squad, crew: BattleSetup["squads"][1]): BattleSetup {
  return { id, seed, playerTeam: 0, squads: [squad, crew], rules: RULES, manual: { slot: 0 } };
}

/** Each slot's role kit plus that character's perk. */
function characterKitHash(lineup: Squad["lineup"]): string {
  const [a, b, c] = lineup.map((id) => ({ id, role: getCharacter(id).role }));
  return kitHash(kitsForCharacters([a!, b!, c!]));
}

/** The same slots' plain role kits, ignoring perks. */
function roleKitHash(lineup: Squad["lineup"]): string {
  const [a, b, c] = lineup.map((id) => getCharacter(id).role);
  return kitHash(kitsForRoles([a!, b!, c!]));
}

/** Runs one battle to the results signal at a fixed frame rate. Throws on a bad frame. */
function play(setup: BattleSetup, fps: number, commandAt?: (frame: number, loop: MatchLoop) => void) {
  let result: BattleResult | null = null;
  const kinds = new Set<string>();
  const loop = new MatchLoop({
    setup,
    sinks: {
      hud: () => {},
      event: (event) => kinds.add(event.kind),
      finished: (value) => {
        result = value;
      },
    },
  });
  let now = 1000;
  let frame = 0;
  // 3 s intro + 110 s of play at most + 4.5 s outro, with room to spare.
  while (!result && frame < fps * 130) {
    now += 1000 / fps;
    loop.advance(now);
    commandAt?.(frame, loop);
    for (const actor of loop.frame.actors) {
      const { x, y, z } = actor.position;
      if (![x, y, z, actor.facing].every(Number.isFinite)) throw new Error(`non-finite actor ${actor.team}-${actor.slot}`);
    }
    frame++;
  }
  loop.dispose();
  return { result: result as BattleResult | null, kinds };
}

/** The game starts with no one picked: fill the squad the way a player would. */
function pickSquad(): void {
  DEFAULT_LINEUP.forEach((id, slot) => useGameStore.getState().pickCharacter(slot as 0 | 1 | 2, id));
}

describe("game store", () => {
  it("starts with an empty squad, and won't start a battle until three are picked", () => {
    const store = useGameStore.getState();
    expect(store.draft).toEqual([null, null, null]);
    store.openSquad();
    expect(useGameStore.getState().startBattle()).toBe(false);
    expect(useGameStore.getState().screen).toBe("squad");
    useGameStore.getState().goTo("menu");
  });

  it("walks menu -> squad -> battle -> results -> rematch -> menu", () => {
    const store = useGameStore.getState();
    expect(store.screen).toBe("menu");
    store.openSquad();
    pickSquad();
    expect(useGameStore.getState().startBattle()).toBe(true);
    const setup = useGameStore.getState().battle!;
    expect(useGameStore.getState().screen).toBe("battle");

    const loop = new MatchLoop({
      setup,
      sinks: {
        hud: (snapshot, events) => useGameStore.getState().publishHud(snapshot, events),
        event: () => {},
        finished: (result) => useGameStore.getState().finishBattle(result),
      },
    });
    let now = 0;
    for (let i = 0; i < 60 * 130 && useGameStore.getState().screen === "battle"; i++) {
      now += 1000 / 60;
      loop.advance(now);
    }
    loop.dispose();

    const end = useGameStore.getState();
    expect(end.screen).toBe("results");
    expect(end.result?.setupId).toBe(setup.id);
    expect(end.hud).not.toBeNull();
    expect(end.feed.length).toBeGreaterThan(0);

    end.rematch();
    const again = useGameStore.getState();
    expect(again.screen).toBe("battle");
    expect(again.battle?.id).not.toBe(setup.id);
    again.quitBattle();
    expect(useGameStore.getState().screen).toBe("menu");
  });

  it("ignores a stale result from an earlier battle", () => {
    const store = useGameStore.getState();
    store.openSquad();
    pickSquad();
    useGameStore.getState().startBattle();
    const current = useGameStore.getState().battle!;
    useGameStore.getState().finishBattle({ setupId: current.id - 1 } as BattleResult);
    expect(useGameStore.getState().screen).toBe("battle");
    useGameStore.getState().quitBattle();
  });
});

describe("saved settings", () => {
  it("still load when they hold a setting this version doesn't have", async () => {
    const saved = { state: { settings: { manualControl: false, sound: false }, preset: "defend" }, version: 1 };
    const data = new Map([["lofi.game.v1", JSON.stringify(saved)]]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
      removeItem: (key: string) => void data.delete(key),
    });
    vi.resetModules();
    try {
      const { useGameStore: fresh } = await import("../store");
      await fresh.persist.rehydrate();
      // The rest of the object loads, the stray key doesn't, and you still drive the lead.
      expect(fresh.getState().settings.sound).toBe(false);
      expect(fresh.getState().settings).not.toHaveProperty("manualControl");
      fresh.getState().openSquad();
      DEFAULT_LINEUP.forEach((id, slot) => fresh.getState().pickCharacter(slot as 0 | 1 | 2, id));
      expect(fresh.getState().startBattle()).toBe(true);
      expect(fresh.getState().battle!.manual).toEqual({ slot: 0 });
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});

describe("match loop", () => {
  it("finishes every house crew matchup, with and without player commands", () => {
    let index = 0;
    for (const crew of HOUSE_CREWS) {
      for (const commands of [[], ["rush"], ["defend", "regroup"]] as const) {
        index++;
        const setup = setupOf(index, 7_000 + index, squadOf(index), crew);
        const { result, kinds } = play(setup, 60, (frame, loop) => {
          if (frame % 600 === 300) for (const kind of commands) loop.command(kind);
        });
        expect(result, `${crew.id} ${commands.join("+")}`).not.toBeNull();
        expect(result!.setupId).toBe(index);
        expect(result!.stats).toHaveLength(6);
        for (const kind of ["countdown", "go", "finished", "results"]) expect(kinds.has(kind), kind).toBe(true);
      }
    }
  });

  it("gives both crews their characters' perks", () => {
    const sinks = { hud: () => {}, event: () => {}, finished: () => {} };
    const other: Lineup = ["pema", "momo", "juniper"];
    for (const lineup of [DEFAULT_LINEUP, other]) {
      const squad: Squad = { id: "player", name: "Test crew", lineup, strategy: strategyForLineup(lineup) };
      for (const crew of HOUSE_CREWS) {
        const loop = new MatchLoop({ setup: setupOf(1, 11, squad, crew), sinks });
        expect(loop.state.kitHashes, `${lineup.join("+")} vs ${crew.id}`).toEqual([characterKitHash(lineup), characterKitHash(crew.lineup)]);
        loop.dispose();
      }
    }
    // Perks change both crews' kits.
    expect(characterKitHash(DEFAULT_LINEUP)).not.toBe(roleKitHash(DEFAULT_LINEUP));
    expect(characterKitHash(other)).not.toBe(roleKitHash(other));
    expect(other.map((id) => getCharacter(id).role)).toEqual(["Collector", "Engineer", "Runner"]);
  });

  it("ships the yetis' model and a portrait of everyone", () => {
    const publicDir = new URL("../../../../public", import.meta.url).pathname;
    expect(existsSync(`${publicDir}/models/yeti.glb`)).toBe(true);
    for (const character of ROSTER) {
      for (const url of [getYeti(character.id).portraitUrl, character.badgeUrl]) expect(existsSync(`${publicDir}${url}`), url).toBe(true);
    }
  });

  it("gives the same result at any frame rate (no player commands)", () => {
    const setup = setupOf(1, 424_242, squadOf(3), HOUSE_CREWS[1]!);
    const at60 = play(setup, 60).result!;
    const at37 = play(setup, 37).result!;
    const at120 = play(setup, 120).result!;
    for (const other of [at37, at120]) {
      expect(other.outcome).toBe(at60.outcome);
      expect(other.score).toEqual(at60.score);
      expect(other.seconds).toBe(at60.seconds);
      expect(other.stats).toEqual(at60.stats);
    }
  });
});

describe("roster", () => {
  it("lists the characters in game-core's perk-table order, each with its perk", () => {
    expect(ROSTER.map((character) => character.id)).toEqual([...PERK_CHARACTER_IDS]);
    for (const character of ROSTER) {
      expect(character.perk, character.id).not.toBeNull();
    }
  });

});

describe("intro hold", () => {
  function heldLoop(id: number) {
    const events: string[] = [];
    const huds: { loading: boolean; status: string }[] = [];
    const setup = setupOf(id, 99, squadOf(1), HOUSE_CREWS[0]!);
    const loop = new MatchLoop({
      setup,
      holdIntro: true,
      sinks: {
        hud: (snapshot) => huds.push({ loading: snapshot.loading, status: snapshot.status }),
        event: (event) => events.push(event.kind === "countdown" ? `countdown ${event.value}` : event.kind),
        finished: () => {},
      },
    });
    return { loop, events, huds };
  }

  it("waits for the scene before counting down, then runs the full intro", () => {
    const { loop, events, huds } = heldLoop(501);
    let now = 1000;
    const run = (seconds: number) => {
      for (let i = 0; i < seconds * 60; i += 1) loop.advance((now += 1000 / 60));
    };
    run(10);
    expect(loop.status).toBe("intro");
    expect(loop.isHeld).toBe(true);
    expect(loop.state.tick).toBe(0);
    expect(events.filter((kind) => kind.startsWith("countdown"))).toEqual([]);
    expect(huds.at(-1)).toEqual({ loading: true, status: "intro" });

    loop.setHeld(false);
    run(2.5);
    expect(loop.status).toBe("intro");
    run(1);
    expect(loop.status).toBe("live");
    expect(events.filter((kind) => kind.startsWith("countdown") || kind === "go")).toEqual([
      "countdown 3",
      "countdown 2",
      "countdown 1",
      "go",
    ]);
    expect(huds.at(-1)?.loading).toBe(false);
  });

  it("is released by markSceneReady for its own battle only, in either order", () => {
    const { loop } = heldLoop(502);
    setActiveLoop(loop);
    markSceneReady(501);
    expect(loop.isHeld).toBe(true);
    markSceneReady(502);
    expect(loop.isHeld).toBe(false);
    expect(isSceneReady(502)).toBe(true);
    setActiveLoop(null);
  });

  it("keeps waiting while downloads land, and starts after a stall, not a fixed time", () => {
    vi.useFakeTimers();
    try {
      const { loop } = heldLoop(503);
      setActiveLoop(loop);
      waitForScene(503, 30_000);
      // The scene mounted, then a file lands every 5 s for 20 s: past the old 8 s cut-off.
      extendSceneWait(503, 8000);
      for (let i = 0; i < 4; i += 1) {
        vi.advanceTimersByTime(5000);
        extendSceneWait(503, 8000);
      }
      extendSceneWait(599, 8000); // another battle's progress changes nothing
      expect(loop.isHeld).toBe(true);
      vi.advanceTimersByTime(7999);
      expect(loop.isHeld).toBe(true);
      vi.advanceTimersByTime(1);
      expect(loop.isHeld).toBe(false);

      // Once released (or once the scene is ready), progress no longer re-arms anything.
      extendSceneWait(503, 8000);
      expect(vi.getTimerCount()).toBe(0);

      // A cancelled wait (the battle left) never releases.
      const second = heldLoop(504).loop;
      setActiveLoop(second);
      waitForScene(504, 30_000);
      cancelSceneWait(503);
      expect(vi.getTimerCount()).toBe(1);
      cancelSceneWait(504);
      vi.advanceTimersByTime(60_000);
      expect(second.isHeld).toBe(true);
    } finally {
      setActiveLoop(null);
      vi.useRealTimers();
    }
  });
});

describe("scene block", () => {
  it("stops live play until the scene draws again; Resume and the failsafe can't lift it", () => {
    const huds: { loading: boolean; ready: boolean }[] = [];
    const setup = setupOf(601, 7, squadOf(2), HOUSE_CREWS[0]!);
    const loop = new MatchLoop({
      setup,
      sinks: {
        hud: (snapshot) => huds.push({ loading: snapshot.loading, ready: snapshot.orders.rush.ready }),
        event: () => {},
        finished: () => {},
      },
    });
    setActiveLoop(loop);
    let now = 1000;
    const run = (seconds: number) => {
      for (let i = 0; i < seconds * 60; i += 1) loop.advance((now += 1000 / 60));
    };
    run(4);
    expect(loop.status).toBe("live");
    expect(huds.at(-1)).toEqual({ loading: false, ready: true });

    // The scene failed: the pause menu's Resume and the intro failsafe leave it stopped.
    loop.setBlocked(true);
    const tick = loop.state.tick;
    loop.setPaused(true);
    loop.setPaused(false);
    markSceneReady(601);
    run(3);
    expect(loop.state.tick).toBe(tick);
    expect(loop.command("rush")).toBe(false);
    expect(huds.at(-1)).toEqual({ loading: true, ready: false });

    // The remounted scene drew its frames.
    markSceneDrawn(601);
    expect(loop.isBlocked).toBe(false);
    run(1);
    expect(loop.state.tick).toBeGreaterThan(tick);
    expect(huds.at(-1)).toEqual({ loading: false, ready: true });
    setActiveLoop(null);
  });

  it("shows the loading banner while live play waits for the scene", () => {
    const input = {
      status: "live" as const,
      loading: true,
      countdown: 0,
      tick: 900,
      phase: "regulation" as const,
      secondsLeft: 60,
      outcome: "pending" as const,
      playerTeam: 0 as const,
    };
    expect(centerMessage(input)?.kind).toBe("loading");
    expect(centerMessage({ ...input, loading: false })).toBeNull();
  });
});

describe("knockdown fall", () => {
  it("lasts the full fall whatever the recovery, and not past the end", () => {
    const knockedTicks = 27;
    // A Defender recovers in 24 ticks: it still falls for 27.
    expect(isFalling(100, 100, knockedTicks, false)).toBe(true);
    expect(isFalling(100, 126, knockedTicks, false)).toBe(true);
    expect(isFalling(100, 127, knockedTicks, false)).toBe(false);
    expect(isFalling(-1, 5, knockedTicks, false)).toBe(false);
    expect(isFalling(100, 110, knockedTicks, true)).toBe(false);
  });
});
