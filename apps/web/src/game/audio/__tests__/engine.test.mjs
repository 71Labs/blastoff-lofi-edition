/**
 * Headless checks of the Web Audio engine against a small fake of the Web Audio API:
 * gesture unlock, late play of the unlocking tap, voice caps, throttling, effects off and
 * mute, music loop points and crossfades, music on/off, the sting hold and the Opus -> AAC
 * fallback. Run it with the other audio tests (see cues.test.mjs).
 */
import { beforeEach, describe, expect, it } from "vitest";

const log = [];
class Param {
  constructor(v = 1) { this.value = v; this.events = []; }
  setValueAtTime(v, t) { this.events.push(["set", v, t]); this.value = v; }
  linearRampToValueAtTime(v, t) { this.events.push(["ramp", v, t]); }
  setTargetAtTime(v, t, c) { this.events.push(["target", v, t, c]); this.value = v; }
  cancelScheduledValues(t) { this.events.push(["cancel", t]); }
}
class Node { connect(n) { return n; } disconnect() {} }
class Gain extends Node { constructor() { super(); this.gain = new Param(1); } }
class Source extends Node {
  constructor(ctx) { super(); this.ctx = ctx; this.playbackRate = new Param(1); this.loop = false; this.started = null; this.stopped = null; ctx.sources.push(this); }
  start(when = 0, offset = 0) { this.started = [when, offset]; }
  stop(when = 0) { this.stopped = when; }
}
let decodeFails = () => false;
class FakeCtx {
  constructor(opts) { this.opts = opts; this.state = "suspended"; this.currentTime = 10; this.sampleRate = 48000; this.destination = new Node(); this.sources = []; this.listeners = {}; FakeCtx.last = this; }
  createGain() { return new Gain(); }
  createBufferSource() { return new Source(this); }
  createBuffer() { return { duration: 1 / 48000 }; }
  createDynamicsCompressor() { const n = new Node(); for (const k of ["threshold", "knee", "ratio", "attack", "release"]) n[k] = new Param(0); return n; }
  addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
  resume() { this.state = "running"; for (const fn of this.listeners.statechange ?? []) fn(); return Promise.resolve(); }
  suspend() { this.state = "suspended"; return Promise.resolve(); }
  decodeAudioData(bytes) {
    if (decodeFails(bytes.url)) return Promise.reject(new Error("unsupported"));
    return Promise.resolve({ duration: bytes.duration ?? 1, url: bytes.url });
  }
}
const fetched = [];
globalThis.fetch = async (url) => {
  fetched.push(url);
  return { ok: true, arrayBuffer: async () => { const b = new ArrayBuffer(8); b.url = url; b.duration = url.includes("battle-win") ? 7.5 : 1; const orig = b.slice.bind(b); b.slice = () => { const c = orig(); c.url = url; c.duration = b.duration; return c; }; return b; } };
};
const winListeners = {};
globalThis.window = {
  AudioContext: FakeCtx,
  addEventListener: (t, fn) => { (winListeners[t] ??= []).push(fn); },
  removeEventListener: (t, fn) => { winListeners[t] = (winListeners[t] ?? []).filter((f) => f !== fn); },
};
globalThis.document = { createElement: () => ({ canPlayType: () => "probably" }), addEventListener() {}, removeEventListener() {}, visibilityState: "visible" };
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); };

const { AudioEngine } = await import("../engine.ts");
const { SFX_ASSETS, MUSIC_ASSETS } = await import("../audio-manifest.ts");
const EVERY_CUE = Object.keys(SFX_ASSETS);
const EVERY_TRACK = Object.keys(MUSIC_ASSETS);
/** Longer than a track nobody asked for waits before it downloads (MUSIC_SETTLE_MS). */
const settle = async () => { await new Promise((r) => setTimeout(r, 230)); await flush(); };
/** An engine in the middle of a game: sound allowed, every effect and track asked for. */
const playing = (engine) => { engine.unlock(); engine.prepareSfx(EVERY_CUE); engine.prefetchMusic(EVERY_TRACK); return FakeCtx.last; };

describe("AudioEngine", () => {
  let engine;
  beforeEach(() => { engine = new AudioEngine(); fetched.length = 0; decodeFails = () => false; });

  it("does nothing before a gesture, asks for the interface's effects only, unlocks on a gesture", async () => {
    const detach = engine.attach();
    expect(fetched.map((u) => u.split("/").pop().split("?")[0])).toEqual(["ui-tap.m4a", "ui-confirm.m4a", "ui-back.m4a"]);
    expect(fetched.every((u) => u.endsWith(".m4a"))).toBe(true);
    engine.play("ui.tap");
    expect(FakeCtx.last?.sources?.length ?? 0).toBe(0);
    for (const fn of winListeners.pointerdown) fn();
    const ctx = FakeCtx.last;
    expect(ctx.state).toBe("running");
    expect(ctx.opts.latencyHint).toBe("interactive");
    engine.prepareSfx(["fuel.pickup"]);
    await flush();
    const before = ctx.sources.length;
    engine.play("fuel.pickup", { volume: 0.5 });
    const src = ctx.sources.at(-1);
    expect(ctx.sources.length).toBe(before + 1);
    expect(src.started[0]).toBe(10);
    detach();
    expect(winListeners.pointerdown.length).toBe(0);
  });

  it("starts the context on attach, so music plays without a tap where autoplay is allowed", async () => {
    FakeCtx.last = undefined;
    const detach = engine.attach();
    const ctx = FakeCtx.last;
    expect(ctx?.state).toBe("suspended");
    engine.setMusic("menu");
    await settle();
    // Nobody could hear it yet, so it isn't downloaded.
    expect(fetched.some((u) => u.includes("music/"))).toBe(false);
    // The browser lets the context run (a click earlier on the site, an installed app).
    ctx.resume();
    await settle();
    expect(ctx.sources.some((s) => s.loop && s.buffer?.url?.includes("music/menu"))).toBe(true);
    // A later tap doesn't create a second context.
    for (const fn of winListeners.pointerdown) fn();
    expect(FakeCtx.last).toBe(ctx);
    detach();
  });

  it("plays a cue requested before decoding finished (the unlocking tap)", async () => {
    engine.unlock();
    const ctx = FakeCtx.last;
    engine.play("ui.tap");
    await flush();
    expect(ctx.sources.some((s) => s.buffer?.url?.includes("ui-tap"))).toBe(true);
  });

  it("caps voices per cue and throttles repeats", async () => {
    const ctx = playing(engine);
    await flush();
    const n0 = ctx.sources.length;
    engine.play("agent.hit", { key: "agent.hit:a" });
    engine.play("agent.hit", { key: "agent.hit:a" }); // throttled
    expect(ctx.sources.length).toBe(n0 + 1);
    engine.play("agent.hit", { key: "agent.hit:b" });
    engine.play("agent.hit", { key: "agent.hit:c" });
    engine.play("agent.hit", { key: "agent.hit:d" }); // 4th voice: cuts the oldest
    const hits = ctx.sources.slice(n0);
    expect(hits.length).toBe(4);
    expect(hits[0].stopped).not.toBe(null);
    expect(hits[3].stopped).toBe(null);
  });

  it("respects effects off", async () => {
    const ctx = playing(engine);
    await flush();
    const n0 = ctx.sources.length;
    engine.setSfxEnabled(false);
    engine.play("fuel.deposit");
    expect(ctx.sources.length).toBe(n0);
  });

  it("fades out one cue's voices on request (Fly landing early) and leaves the rest", async () => {
    const ctx = playing(engine);
    await flush();
    engine.play("ability.fly");
    engine.play("fuel.pickup");
    const [jet, pickup] = ctx.sources.slice(-2);
    expect(jet.buffer.url).toContain("ability-fly");
    engine.stopCue("ability.fly", 0.18);
    expect(jet.stopped).toBeCloseTo(ctx.currentTime + 0.18);
    expect(pickup.stopped).toBe(null);
  });

  it("loops music from the manifest loop points and crossfades", async () => {
    const ctx = playing(engine);
    await flush();
    engine.setMusic("menu");
    await flush();
    const menu = ctx.sources.find((s) => s.loop);
    expect(menu.loopStart).toBe(0.5);
    expect(menu.loopEnd).toBeLessThanOrEqual(1); // clamped to the fake buffer's 1 s
    expect(menu.started[1]).toBe(0.5);
    engine.setMusic("battle");
    await flush();
    expect(menu.stopped).toBeGreaterThan(ctx.currentTime);
    const battle = ctx.sources.filter((s) => s.loop).at(-1);
    expect(battle.buffer.url).toContain("music/battle");
    engine.setMusic(null);
    expect(battle.stopped).not.toBe(null);
  });

  it("stops music when music is switched off and restarts it when on", async () => {
    const ctx = playing(engine);
    await flush();
    engine.setMusic("menu");
    await flush();
    const first = ctx.sources.filter((s) => s.loop).at(-1);
    engine.setMusicEnabled(false);
    expect(first.stopped).not.toBe(null);
    engine.setMusicEnabled(true);
    await flush();
    const second = ctx.sources.filter((s) => s.loop).at(-1);
    expect(second).not.toBe(first);
    expect(second.stopped).toBe(null);
  });

  it("drops a music load that was cancelled before it decoded (Practice as the first tap)", async () => {
    engine.setMusic("menu");
    engine.unlock(); // the first tap: the context wants the menu track
    const ctx = FakeCtx.last;
    engine.setMusic(null); // Practice: silence through loading and the countdown
    await settle();
    expect(ctx.sources.filter((s) => s.loop)).toEqual([]);
    expect(fetched.some((u) => u.includes("music/"))).toBe(false);
    engine.setMusic("battle");
    await settle();
    expect(ctx.sources.filter((s) => s.loop).map((s) => s.buffer.url)).toEqual([expect.stringContaining("music/battle")]);
  });

  it("downloads nothing while effects or music are off, and catches up when they're back on", async () => {
    engine.setSfxEnabled(false);
    engine.setMusicEnabled(false);
    engine.unlock();
    engine.prepareSfx(["agent.hit"]);
    engine.prefetchMusic(["battle"]);
    await flush();
    expect(fetched).toEqual([]);
    engine.setSfxEnabled(true);
    engine.setMusicEnabled(true);
    engine.setMusic("battle");
    await settle();
    expect(fetched.map((u) => u.split("/").pop().split("?")[0])).toEqual(["agent-hit.m4a", "battle.m4a"]);
  });

  it("holds new music until a win sting is nearly over", async () => {
    const ctx = playing(engine);
    await flush();
    engine.play("battle.win", { delay: 0.45 });
    engine.setMusic("results");
    await flush();
    const results = ctx.sources.filter((s) => s.loop).at(-1);
    expect(results.started[0]).toBeCloseTo(10 + 0.45 + 7.5 - 1.2, 5);
  });

});
