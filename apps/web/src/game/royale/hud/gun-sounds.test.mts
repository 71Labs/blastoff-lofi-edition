/**
 * Which gun sounds a royale event plays (hud/gun-sounds.ts): one per trigger pull by class, yours
 * in full and rivals' by earshot (a sniper twice as far), the bolt and the pump after a shot, a
 * reload's staged cues, draws, dry clicks and the headshot ding. The recipes are checked against
 * a small fake of the Web Audio API: every sound builds, starts at its time and rings out.
 */
import { royale } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { BOLT_CUES, GUN_MIX, GUN_SHOT_SOUNDS, RELOAD_CUES, SNIPER_EARSHOT_SCALE, gunCues, synthGun, type GunSound } from "./gun-sounds";
import { RIVAL_EARSHOT, type SoundContext } from "./royale-sounds";

const ctx = (far = 10): SoundContext => ({ you: 0, distance: () => far });
const SNIPER = royale.SNIPER;
const SHOTGUN = royale.WEAPON_CLASSES.indexOf("shotgun");
const PISTOL = royale.PISTOL;
const ASSAULT = royale.WEAPON_CLASSES.indexOf("assault");

const shot = (who: number, weapon: number, pellet = 0, extra: Partial<Extract<royale.RoyaleEvent, { kind: "shot" }>> = {}): royale.RoyaleEvent => ({
  kind: "shot",
  who,
  snow: 1,
  x: 0,
  y: 0,
  z: 0,
  vx: 0,
  vy: 0,
  vz: 0,
  weapon,
  pellet,
  ...extra,
});
const sounds = (event: royale.RoyaleEvent, c = ctx()) => gunCues(event, c).map((cue) => cue.sound);
const fire = (weapon: number) => royale.ROYALE_RULES_V1.weapons[royale.WEAPON_CLASSES[weapon]!].fireTicks / royale.ROYALE_SIM_HZ;

describe("royale gun sounds: shots", () => {
  it("gives each weapon class its own shot, in WEAPON_CLASSES order", () => {
    expect(GUN_SHOT_SOUNDS).toEqual([...royale.WEAPON_CLASSES]);
    royale.WEAPON_CLASSES.forEach((cls, weapon) => expect(sounds(shot(0, weapon))[0]).toBe(cls));
  });

  it("plays your shot in full, once a trigger pull (a shotgun's later pellets stay quiet)", () => {
    const [yours] = gunCues(shot(0, ASSAULT), ctx());
    expect(yours).toMatchObject({ sound: "assault", volume: 1, delay: 0, rate: 1 });
    expect(gunCues(shot(0, SHOTGUN, 3), ctx())).toEqual([]);
    expect(sounds(shot(0, SHOTGUN, 0))[0]).toBe("shotgun");
  });

  it("works the sniper's bolt and the shotgun's pump inside their fireTicks", () => {
    const sniper = gunCues(shot(0, SNIPER), ctx());
    expect(sniper.map((c) => c.sound)).toEqual(["sniper", "boltBack", "boltForward"]);
    expect(sniper[1]!.delay).toBeCloseTo(BOLT_CUES[0] * fire(SNIPER));
    expect(sniper[2]!.delay).toBeCloseTo(BOLT_CUES[1] * fire(SNIPER));
    expect(sniper[2]!.delay).toBeLessThan(fire(SNIPER));
    const pump = gunCues(shot(0, SHOTGUN), ctx());
    expect(pump.map((c) => c.sound)).toEqual(["shotgun", "pump"]);
    expect(pump[1]!.delay).toBeLessThan(fire(SHOTGUN));
    expect(sounds(shot(0, PISTOL))).toEqual(["pistol"]);
  });

  it("plays rivals' shots quieter and lower by earshot, a sniper's twice as far", () => {
    const near = gunCues(shot(5, ASSAULT), ctx(5));
    expect(near).toHaveLength(1);
    expect(near[0]!.volume).toBeLessThan(0.5);
    expect(near[0]!.rate).toBeLessThan(1);
    expect(near[0]!.key).toBe("assault:rival");
    expect(gunCues(shot(5, ASSAULT), ctx(RIVAL_EARSHOT + 1))).toEqual([]);
    // A sniper past the other guns' earshot is still heard, and its bolt only up close.
    const far = gunCues(shot(5, SNIPER), ctx(RIVAL_EARSHOT * 1.5));
    expect(far.map((c) => c.sound)).toEqual(["sniper"]);
    expect(gunCues(shot(5, SNIPER), ctx(RIVAL_EARSHOT * SNIPER_EARSHOT_SCALE + 1))).toEqual([]);
    expect(sounds(shot(5, SNIPER), ctx(3))).toEqual(["sniper", "boltBack", "boltForward"]);
  });
});

describe("royale gun sounds: handling", () => {
  it("stages your reload: out at 18%, in at 58%, the charging handle (slide, bolt) at 82%", () => {
    const ticks = 66;
    const seconds = ticks / royale.ROYALE_SIM_HZ;
    const rifle = gunCues({ kind: "reload", who: 0, weapon: ASSAULT, ticks }, ctx());
    expect(rifle.map((c) => c.sound)).toEqual(["magOut", "magIn", "charge"]);
    rifle.forEach((c, i) => expect(c.delay).toBeCloseTo(RELOAD_CUES[i]! * seconds));
    expect(gunCues({ kind: "reload", who: 0, weapon: PISTOL, ticks: 36 }, ctx()).map((c) => c.sound)).toEqual(["magOut", "magIn", "slide"]);
    const sniper = gunCues({ kind: "reload", who: 0, weapon: SNIPER, ticks: 87 }, ctx());
    expect(sniper.map((c) => c.sound)).toEqual(["magOut", "magIn", "boltBack", "boltForward"]);
    expect(sniper.every((c) => c.delay >= 0 && c.delay < 87 / royale.ROYALE_SIM_HZ)).toBe(true);
    // The shotgun loads shells, then pumps.
    expect(gunCues({ kind: "reload", who: 0, weapon: SHOTGUN, ticks: 72 }, ctx()).map((c) => c.sound)).toEqual(["shellIn", "shellIn", "shellIn", "pump"]);
  });

  it("plays a rival's reload only near you, quietly", () => {
    const near = gunCues({ kind: "reload", who: 4, weapon: ASSAULT, ticks: 66 }, ctx(4));
    expect(near.length).toBe(3);
    expect(Math.max(...near.map((c) => c.volume))).toBeLessThan(0.4);
    expect(gunCues({ kind: "reload", who: 4, weapon: ASSAULT, ticks: 66 }, ctx(RIVAL_EARSHOT - 1))).toEqual([]);
  });

  it("racks your gun on a switch and a weapon pickup, clicks dry, and dings your headshots", () => {
    expect(sounds({ kind: "draw", who: 0, slot: 1, weapon: ASSAULT, ticks: 15 })).toEqual(["draw"]);
    expect(sounds({ kind: "draw", who: 3, slot: 1, weapon: ASSAULT, ticks: 15 })).toEqual([]);
    expect(sounds({ kind: "pickup", who: 0, loot: "weapon", tier: 2, gun: SNIPER, amount: 10 })).toEqual(["draw"]);
    expect(sounds({ kind: "pickup", who: 0, loot: "ammo", tier: 1, gun: -1, amount: 30 })).toEqual([]);
    expect(sounds({ kind: "dry", who: 0, weapon: ASSAULT })).toEqual(["dry"]);
    expect(sounds({ kind: "dry", who: 2, weapon: ASSAULT })).toEqual([]);
    const head = gunCues({ kind: "hit", who: 0, target: 3, shield: 0, health: 40, weapon: SNIPER, head: true }, ctx());
    expect(head.map((c) => c.sound)).toEqual(["headshot"]);
    expect(head[0]!.delay).toBeGreaterThan(0);
    expect(sounds({ kind: "hit", who: 0, target: 3, shield: 0, health: 10, weapon: ASSAULT })).toEqual([]);
    expect(sounds({ kind: "hit", who: 3, target: 0, shield: 0, health: 40, weapon: SNIPER, head: true })).toEqual([]);
  });
});

/* -------------------------------------------------------- the recipes, on a fake */

class Param {
  value = 0;
  events: [string, number, number][] = [];
  setValueAtTime(v: number, t: number) {
    this.events.push(["set", v, t]);
  }
  exponentialRampToValueAtTime(v: number, t: number) {
    this.events.push(["exp", v, t]);
  }
}
class FakeNode {
  connect<T>(next: T): T {
    return next;
  }
  disconnect() {}
}
const started: { kind: string; at: number; stop: number }[] = [];
class FakeSource extends FakeNode {
  buffer: unknown = null;
  loop = false;
  playbackRate = new Param();
  onended: (() => void) | null = null;
  constructor(private readonly kind: string) {
    super();
  }
  private at = 0;
  start(at: number) {
    this.at = at;
  }
  stop(at: number) {
    started.push({ kind: this.kind, at: this.at, stop: at });
  }
}
const gains: Param[] = [];
const fakeCtx = {
  sampleRate: 8000,
  createBuffer: (_c: number, length: number) => ({ getChannelData: () => new Float32Array(length) }),
  createBufferSource: () => new FakeSource("noise"),
  createOscillator: () => Object.assign(new FakeSource("tone"), { type: "sine", frequency: new Param() }),
  createBiquadFilter: () => Object.assign(new FakeNode(), { type: "lowpass", frequency: new Param(), Q: new Param() }),
  createGain: () => {
    const gain = new Param();
    gains.push(gain);
    return Object.assign(new FakeNode(), { gain });
  },
};

describe("royale gun sounds: the recipes", () => {
  const all = Object.keys(GUN_MIX) as GunSound[];

  it("builds every sound at its time, with clean envelopes, ringing out in a sensible time", () => {
    for (const sound of all) {
      started.length = 0;
      gains.length = 0;
      const rings = synthGun(sound, fakeCtx as unknown as AudioContext, new FakeNode() as unknown as AudioNode, 5, 1);
      expect(started.length, sound).toBeGreaterThan(0);
      expect(started.every((s) => s.at >= 5 && s.stop > s.at), sound).toBe(true);
      expect(rings, sound).toBeCloseTo(Math.max(...started.map((s) => s.stop)) - 5);
      expect(rings, sound).toBeLessThan(sound === "sniper" ? 1.5 : 0.65);
      // Every envelope starts silent and ends silent (no clicks), and never ramps to 0 (exponential).
      for (const gain of gains) {
        expect(gain.events[0]?.[1], sound).toBeLessThanOrEqual(0.0001);
        expect(gain.events.at(-1)?.[1], sound).toBeLessThanOrEqual(0.0001);
        expect(gain.events.every(([, v]) => v > 0), sound).toBe(true);
      }
    }
  });

  it("rings the shotgun and the sniper longest, the SMG shortest of the shots", () => {
    const length = (sound: GunSound) => synthGun(sound, fakeCtx as unknown as AudioContext, new FakeNode() as unknown as AudioNode, 0, 1);
    expect(length("sniper")).toBeGreaterThan(length("shotgun"));
    expect(length("shotgun")).toBeGreaterThan(length("assault"));
    expect(length("assault")).toBeGreaterThan(length("smg"));
  });
});
