/**
 * Unit tests for the pure audio rules (cues.ts) and the generated asset table.
 *
 * The web app has no test runner, so these run with game-core's vitest pointed at this
 * folder (plain .mjs keeps them out of the web tsc build):
 *
 *   pnpm --filter @lofi/game-core exec vitest run --dir ../../apps/web/src/game/audio
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { MUSIC_ASSETS, SFX_ASSETS } from "../audio-manifest.ts";
import {
  CREW_SCREEN_SFX,
  CUE_MIX,
  CueGate,
  MUSIC_HOLD_CUES,
  cueForScreenChange,
  createMotionSample,
  cueOfKey,
  cuesForEvent,
  intervalForKey,
  motionChanges,
  jitterRate,
  musicTrackFor,
  parseClickSfx,
  resolveClickCue,
  semitones,
  soundsToLoad,
  timerWarning,
  warningRate,
} from "../cues.ts";

const PUBLIC = join(dirname(fileURLToPath(import.meta.url)), "../../../../public");
const one = (event, team = 0) => {
  const plays = cuesForEvent(event, team);
  expect(plays).toHaveLength(1);
  return plays[0];
};

describe("cuesForEvent", () => {
  it("maps loop signals", () => {
    expect(one({ kind: "countdown", value: 3 }).cue).toBe("battle.countdown");
    expect(one({ kind: "go" }).cue).toBe("battle.go");
    expect(cuesForEvent({ kind: "results" }, 0)).toEqual([]);
  });

  it("makes the rival's pickups quieter and lower than yours", () => {
    const mine = one({ kind: "pickup", tick: 1, team: 0, slot: 0, cellId: 1, node: "mid", carrying: 1 });
    const theirs = one({ kind: "pickup", tick: 1, team: 1, slot: 0, cellId: 2, node: "mid", carrying: 1 });
    expect(mine.cue).toBe("fuel.pickup");
    expect(theirs.volume).toBeLessThan(mine.volume);
    expect(theirs.rate).toBeLessThan(mine.rate);
    expect(mine.key).not.toBe(theirs.key);
  });

  it("steps pickups up as the carrier fills up, capped at three cells", () => {
    const rate = (carrying) =>
      one({ kind: "pickup", tick: 1, team: 0, slot: 0, cellId: 1, node: "mid", carrying }).rate;
    expect(rate(1)).toBe(1);
    expect(rate(2)).toBeCloseTo(semitones(2));
    expect(rate(3)).toBeCloseTo(semitones(4));
    expect(rate(5)).toBeCloseTo(semitones(4));
  });

  it("climbs deposits toward the win", () => {
    const rate = (score) => one({ kind: "deposit", tick: 1, team: 0, slot: 0, cellId: 1, node: "aBase", score }).rate;
    expect(rate(1)).toBeLessThan(rate(10));
    expect(rate(10)).toBeLessThan(rate(20));
    expect(rate(20)).toBeCloseTo(semitones(3));
    expect(rate(40)).toBeCloseTo(semitones(3));
  });

  it("plays hits, knockdowns, drops and commands", () => {
    expect(one({ kind: "hit", tick: 1, team: 0, slot: 1, node: "mid", by: null }).cue).toBe("agent.hit");
    expect(
      one({ kind: "knockdown", tick: 1, team: 1, slot: 1, from: "midHigh", to: "midLow", by: { team: 0, slot: 2 } }).cue,
    ).toBe("agent.knockdown");
    expect(one({ kind: "drop", tick: 1, team: 0, slot: 1, count: 2, cellIds: [1, 2], node: "mid" }).cue).toBe("fuel.drop");
    for (const command of ["rush", "regroup", "defend"]) {
      const play = one({ kind: "command", tick: 1, team: 0, command, untilTick: 180, cooldownUntil: 360 });
      expect(play.cue).toBe(`command.${command}`);
      expect(play.volume).toBe(1);
    }
    const rival = one({ kind: "command", tick: 1, team: 1, command: "rush", untilTick: 180, cooldownUntil: 360 });
    expect(rival.volume).toBeLessThan(1);
  });

  it("maps kit events onto existing cues with their own throttle keys", () => {
    const shield = one({ kind: "shield", tick: 1, team: 0, slot: 0, node: "mid", guard: { team: 0, slot: 1 }, by: { team: 1, slot: 2 } });
    expect(shield.cue).toBe("command.defend");
    expect(cueOfKey(shield.key)).toBe("command.defend");
    const steal = one({ kind: "steal", tick: 1, team: 1, slot: 2, from: { team: 0, slot: 0 }, count: 1, cellIds: [4], node: "mid" });
    expect(steal.cue).toBe("fuel.pickup");
    expect(cueOfKey(steal.key)).toBe("fuel.pickup");
  });

  it("picks the right end sting for the listener's team", () => {
    const finished = (outcome) => ({ kind: "finished", tick: 2700, outcome, score: [20, 12] });
    expect(one(finished("team0"), 0).cue).toBe("battle.win");
    expect(one(finished("team0"), 1).cue).toBe("battle.lose");
    expect(one(finished("team1"), 1).cue).toBe("battle.win");
    expect(one(finished("draw"), 0).cue).toBe("battle.draw");
    expect(one(finished("team0")).delay).toBeGreaterThan(0);
    expect(one({ kind: "launch", tick: 2700, team: 0 }).cue).toBe("rocket.launch");
    expect(one({ kind: "overtime", tick: 2700 }).cue).toBe("battle.overtime");
    expect(one({ kind: "spawn", tick: 1, cellId: 3, node: "mid" }).cue).toBe("fuel.spawn");
  });

  it("stays silent for unknown event kinds", () => {
    expect(cuesForEvent({ kind: "something-new", tick: 1 }, 0)).toEqual([]);
  });
});

describe("cuesForEvent: the shooter", () => {
  const shot = (result, team = 0) => ({
    kind: "shot",
    tick: 1,
    team,
    slot: 0,
    aim: 0,
    from: { x: 0, y: 0, z: 0 },
    to: { x: 0, y: 0, z: 1000 },
    target: result === "miss" ? null : { team: team === 0 ? 1 : 0, slot: 1 },
    result,
  });

  it("fires lower and alone on a miss, and adds the confirm when your shot lands", () => {
    const miss = cuesForEvent(shot("miss"), 0);
    expect(miss.map((p) => p.cue)).toEqual(["shot.fire"]);
    const hit = cuesForEvent(shot("hit"), 0);
    expect(hit.map((p) => p.cue)).toEqual(["shot.fire", "shot.confirm"]);
    expect(miss[0].rate).toBeLessThan(hit[0].rate);
    expect(miss[0].volume).toBeLessThan(hit[0].volume);
    expect(hit[1].delay).toBeGreaterThan(0);
    const knock = cuesForEvent(shot("knockdown"), 0);
    expect(knock[1].rate).toBeGreaterThan(hit[1].rate);
  });

  it("gives a blocked shot and a rival's shot no confirm", () => {
    expect(cuesForEvent(shot("shield"), 0).map((p) => p.cue)).toEqual(["shot.fire"]);
    const rival = cuesForEvent(shot("hit", 1), 0);
    expect(rival.map((p) => p.cue)).toEqual(["shot.fire"]);
    expect(rival[0].volume).toBeLessThan(1);
  });

  it("plays each ability, and a soft no for a Freeze with nobody in reach", () => {
    const ability = (kind, target = null) => ({ kind: "ability", tick: 1, team: 0, slot: 0, ability: kind, target });
    expect(one(ability("fly")).cue).toBe("ability.fly");
    expect(one(ability("magnet")).cue).toBe("ability.magnet");
    expect(one(ability("freeze", { team: 1, slot: 0 })).cue).toBe("ability.freeze");
    const fizzle = one(ability("freeze"));
    expect(fizzle.cue).toBe("ui.back");
    expect(cueOfKey(fizzle.key)).toBe("ui.back");
  });

  it("ricochets Regroup-blocked pulses, louder on your side", () => {
    const deflect = one({ kind: "regroupShield", tick: 1, team: 0, slot: 0, node: "mid", by: { team: 1, slot: 2 } });
    expect(deflect.cue).toBe("shot.deflect");
    const regroup = one({ kind: "regroupShield", tick: 1, team: 1, slot: 0, node: "mid", by: { team: 0, slot: 0 } });
    expect(regroup.cue).toBe("shot.deflect");
    expect(regroup.volume).toBeLessThan(deflect.volume);
  });
});

describe("motionChanges", () => {
  const sample = (over = {}) => ({ ...createMotionSample(), tick: 10, slot: 0, ...over });
  const out = () => ({ dash: false, jump: false, flightEnded: false });

  it("hears a dash when the dash cooldown jumps up", () => {
    expect(motionChanges(sample({ dashCooldown: 0 }), sample({ tick: 11, dashCooldown: 36 }), out()).dash).toBe(true);
    expect(motionChanges(sample({ dashCooldown: 30 }), sample({ tick: 11, dashCooldown: 29 }), out()).dash).toBe(false);
  });

  it("hears a jump only when leaving the ground rising, not a fall or a takeoff", () => {
    expect(motionChanges(sample(), sample({ tick: 11, airborne: true, vy: 190 }), out()).jump).toBe(true);
    expect(motionChanges(sample(), sample({ tick: 11, airborne: true, vy: -20 }), out()).jump).toBe(false);
    expect(motionChanges(sample(), sample({ tick: 11, airborne: true, vy: 0, flying: true }), out()).jump).toBe(false);
  });

  it("notices a flight ending and ignores a switch or the first sample", () => {
    expect(motionChanges(sample({ flying: true }), sample({ tick: 11 }), out()).flightEnded).toBe(true);
    expect(motionChanges(sample(), sample({ tick: 11, slot: 1, dashCooldown: 36 }), out()).dash).toBe(false);
    expect(motionChanges(createMotionSample(), sample({ dashCooldown: 36, airborne: true, vy: 190 }), out())).toEqual(out());
  });
});

describe("musicTrackFor", () => {
  const hud = (status, phase = "regulation") => ({ status, phase });
  it("follows the screen and the battle phase", () => {
    expect(musicTrackFor("menu", null)).toBe("menu");
    expect(musicTrackFor("squad", null)).toBe("menu");
    expect(musicTrackFor("results", null)).toBe("results");
    expect(musicTrackFor("battle", null)).toBe(null);
    expect(musicTrackFor("battle", hud("intro"))).toBe(null);
    expect(musicTrackFor("battle", hud("live"))).toBe("battle");
    expect(musicTrackFor("battle", hud("live", "overtime"))).toBe("overtime");
    expect(musicTrackFor("battle", hud("outro", "finished"))).toBe(null);
    expect(musicTrackFor("battle", hud("done", "finished"))).toBe(null);
  });

  it("asks for every sound of a battle before it can be heard, and none on the way to the first frame but the countdown", () => {
    const at = (kind) => soundsToLoad({ kind, value: 3 });
    const countdown = at("countdown");
    const go = at("go");
    const asked = [...CREW_SCREEN_SFX, ...countdown.sfx, ...go.sfx];
    // Everything but the interface's own (engine.ts), once each.
    expect([...asked].sort()).toEqual(Object.keys(CUE_MIX).filter((cue) => !cue.startsWith("ui.")).sort());
    expect(CREW_SCREEN_SFX).toEqual(["battle.countdown"]);
    expect(countdown.music).toEqual(["battle"]);
    expect(at("finished").music).toEqual(["results"]);
    expect(at("deposit")).toBe(null);
  });
});

describe("timerWarning", () => {
  const clock = (secondsLeft, phase = "regulation", status = "live") => ({ secondsLeft, phase, status });
  it("ticks when the shown clock reaches 10 and each of 5..1", () => {
    expect(timerWarning(clock(10.02), clock(9.95))).toBe(true); // 0:11 -> 0:10
    expect(timerWarning(clock(9.95), clock(9.4))).toBe(false); // still 0:10
    expect(timerWarning(clock(9.02), clock(8.95))).toBe(false); // 0:10 -> 0:09
    expect(timerWarning(clock(5.01), clock(4.9))).toBe(true); // 0:06 -> 0:05
    expect(timerWarning(clock(1.01), clock(0.97))).toBe(true); // 0:02 -> 0:01
    expect(timerWarning(clock(30.01), clock(29.9))).toBe(false);
  });

  it("warns once across a hitch that skips several values", () => {
    expect(timerWarning(clock(5.1), clock(2.9))).toBe(true);
  });

  it("ignores phase changes, non-live states and missing snapshots", () => {
    expect(timerWarning(clock(0.01), clock(19.9, "overtime"))).toBe(false);
    expect(timerWarning(clock(5.01, "regulation", "intro"), clock(4.9, "regulation", "intro"))).toBe(false);
    expect(timerWarning(null, clock(4.9))).toBe(false);
    expect(timerWarning(clock(5.01, "overtime"), clock(4.9, "overtime"))).toBe(true);
  });

  it("raises the last three ticks", () => {
    expect(warningRate(9.5)).toBe(1);
    expect(warningRate(2.5)).toBeGreaterThan(1);
  });
});

describe("click cues", () => {
  it("parses data-sfx", () => {
    expect(parseClickSfx("confirm")).toBe("confirm");
    expect(parseClickSfx("loud")).toBe(null);
    expect(parseClickSfx(null)).toBe(null);
  });

  it("confirms forward moves and backs out toward the menu", () => {
    expect(cueForScreenChange("menu", "squad")).toBe("ui.confirm");
    expect(cueForScreenChange("squad", "battle")).toBe("ui.confirm");
    expect(cueForScreenChange("results", "battle")).toBe("ui.confirm");
    expect(cueForScreenChange("squad", "menu")).toBe("ui.back");
    expect(cueForScreenChange("battle", "menu")).toBe("ui.back");
    expect(cueForScreenChange("results", "squad")).toBe("ui.back");
    expect(cueForScreenChange("squad", "squad")).toBe(null);
  });

  it("lets data-sfx win over the inferred cue", () => {
    expect(resolveClickCue(null, "squad", "squad")).toBe("ui.tap");
    expect(resolveClickCue(null, "menu", "squad")).toBe("ui.confirm");
    expect(resolveClickCue("none", "menu", "squad")).toBe(null);
    expect(resolveClickCue("back", "squad", "squad")).toBe("ui.back");
  });
});

describe("CueGate", () => {
  it("drops repeats of a key inside its interval", () => {
    const gate = new CueGate(intervalForKey);
    expect(gate.tryPass("fuel.pickup:0", 1000)).toBe(true);
    expect(gate.tryPass("fuel.pickup:0", 1000 + CUE_MIX["fuel.pickup"].minIntervalMs - 1)).toBe(false);
    expect(gate.tryPass("fuel.pickup:1", 1010)).toBe(true);
    expect(gate.tryPass("fuel.pickup:0", 1000 + CUE_MIX["fuel.pickup"].minIntervalMs)).toBe(true);
  });

  it("reads intervals from the mix table by the cue part of the key", () => {
    expect(intervalForKey("agent.hit:1")).toBe(CUE_MIX["agent.hit"].minIntervalMs);
    expect(intervalForKey("ui.tap")).toBe(CUE_MIX["ui.tap"].minIntervalMs);
    expect(intervalForKey("unknown")).toBe(0);
  });
});

describe("jitterRate", () => {
  it("stays within the spread", () => {
    expect(jitterRate(0, () => 0.9)).toBe(1);
    expect(jitterRate(1, () => 0)).toBeCloseTo(semitones(-1));
    expect(jitterRate(1, () => 1)).toBeCloseTo(semitones(1));
    expect(jitterRate(1, () => 0.5)).toBeCloseTo(1);
  });
});

/**
 * Real size of an asset, even when the checkout has only its Git LFS pointer (CI checks
 * out without LFS to save bandwidth). A pointer is a small text file whose "size" line
 * records the real byte count.
 */
function assetSize(file) {
  const bytes = statSync(file).size;
  if (bytes > 1024) return bytes;
  const text = readFileSync(file, "utf8");
  if (!text.startsWith("version https://git-lfs.github.com/spec/v1")) return bytes;
  const match = /^size (\d+)$/m.exec(text);
  return match ? Number(match[1]) : bytes;
}

describe("generated asset table", () => {
  it("has one asset per cue and ships its file", () => {
    expect(Object.keys(SFX_ASSETS).sort()).toEqual(Object.keys(CUE_MIX).sort());
    for (const cue of MUSIC_HOLD_CUES) expect(SFX_ASSETS[cue]).toBeDefined();
    for (const asset of [...Object.values(SFX_ASSETS), ...Object.values(MUSIC_ASSETS)]) {
      const file = join(PUBLIC, `${asset.base}.m4a`);
      expect(existsSync(file), file).toBe(true);
      expect(assetSize(file), file).toBeGreaterThan(500);
      expect(asset.duration).toBeGreaterThan(0);
    }
  });

  it("keeps effects short and music loop points inside the file", () => {
    for (const [cue, asset] of Object.entries(SFX_ASSETS)) {
      const limit = cue.startsWith("battle.win") || cue.startsWith("battle.lose") || cue.startsWith("battle.draw") ? 8 : 5;
      expect(asset.duration, cue).toBeLessThanOrEqual(limit);
    }
    for (const [track, asset] of Object.entries(MUSIC_ASSETS)) {
      expect(asset.loopStart, track).toBeGreaterThan(0);
      expect(asset.loopEnd - asset.loopStart, track).toBeGreaterThan(10);
      expect(asset.loopEnd, track).toBeLessThan(asset.duration);
    }
  });
});
