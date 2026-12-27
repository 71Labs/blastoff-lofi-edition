/**
 * The open world's sound (browser): everything chapter 1's island plays, run once a frame from
 * OpenPlay after the camera (OpenSoundscape.frame), outside React.
 *
 *   bank        the manifest and its files, lazily decoded into a ~40 MB LRU (bank.ts), preloaded
 *               by zone (your district and its neighbours' beds) and by need (a vehicle near you,
 *               the one you drive, a fight starting)
 *   voices      one-shots and loops per group, placed with PannerNodes, the listener on the camera
 *               (voices.ts; caps and distance in mix.ts)
 *   vehicles    the car you drive: idle and drive loops crossfaded by a simulated RPM through its
 *               gears (engine-model.ts), boost, skid, gravel, wind and scrape loops, crashes,
 *               a wreck's blast, doors, the starter, landings, a splash, the horn; a boat's motor,
 *               wake and hull slaps; other cars left running (or rolling) within 60 m, 4 at most
 *   ambience    the beds by where you are (zones.ts), eased; gulls, creaks and a distant horn
 *   foley       footsteps paced by your speed on the surface underfoot, landings, swimming,
 *               ladders, ledges, the zipline's run, jump pads, lifts' motors
 *   events      the sim's events (event-sounds.ts), placed; an event none of whose sounds the
 *               manifest has plays the old placeholder cue (or a synth: crashes, blasts)
 *   music       the director (music-director.ts) on streamed decks (music-player.ts), stings with
 *               a duck, and the car radio (radio.ts, radio-player.ts)
 *
 * Missing files: the engine, the crashes and the footsteps fall back to synths (synth.ts), the
 * music to the game's existing tracks, the rest to the old cues or silence. Paused: the effects
 * fade out, the beds dip, the music ducks. Hidden: the engine suspends the context; the streams
 * pause. dispose() stops every voice.
 */
import { campaign, openWorld } from "@lofi/game-core";
import { getAudioEngine, playCue, type AudioEngine } from "@/game/audio/engine";
import { MUSIC_ASSETS } from "@/game/audio/audio-manifest";
import type { SfxCue } from "@/game/audio/types";
import type { MusicTrack } from "@/game/contracts";
import { bossCue, bossEventPlace } from "../boss-view";
import { foeCue, foeEventPlace } from "../foes-view";
import { eventCue, eventPlace } from "../objects-view";
import type { OpenWalker, VehiclePose, FoePose } from "../walker";
import { VEHICLE_STRIDE } from "../walker";
import { SoundBank } from "./bank";
import { crashWeight, engineMix, freshEngine, landingThud, scrapeAmount, stepEngine, tyreMix, type EngineKind, type EngineMix, type EngineState, type TyreMix } from "./engine-model";
import { landingId, soundsForEvent, type EventContext, type SoundPlay } from "./event-sounds";
import { dbToGain } from "./manifest";
import { OTHER_CAR_RANGE, OTHER_CAR_VOICES, OWN_CAR_REF, loudest, type MixGroup } from "./mix";
import { DOCKWARDEN_P1_TRACK, STING_DUCK, STING_SECONDS, discover, freshDirector, stepDirector, stingFor, type BossMusic, type DirectorState, type StingId } from "./music-director";
import { Deck, MusicPlayer, type StreamTrack } from "./music-player";
import { RADIO_OFF, STATIONS, cycleStation, stationName } from "./radio";
import { RadioPlayer } from "./radio-player";
import { synthBlast, synthCrash, synthStep, type BedKind } from "./synth";
import { Voices, type Vec3 } from "./voices";
import { AMBIENCE_BEDS, DISTRICT_BEDS, bedWeights, districtIdAt, groundSurface, musicFamilyAt, preloadDistricts, strideAt, structureSurface, zeroWeights, zoneMap, type BedWeights, type Surface, type ZoneMap, type ZoneProbe } from "./zones";

type Chapter = campaign.ChapterWorld;
const MM = 0.001;
/** The music's level under a conversation. */
const TALK_DUCK = 0.45;
const TURN = 4096;

export interface DriveInput {
  /** -1..1: + forward. */
  throttle: number;
  steer: number;
  boost: boolean;
  handbrake: boolean;
}

export interface StationView {
  /** The station (RADIO_OFF: off). */
  index: number;
  name: string;
  /** Bumped on every show (entering a car, a switch). */
  version: number;
}

export interface SoundStats {
  /** Main-thread ms the last frames took (eased). */
  ms: number;
  peakMs: number;
  loops: number;
  oneShots: number;
  bankBytes: number;
  sounds: number;
  music: string;
  mode: string;
  station: number;
  /** Ids asked for that the manifest lacks (deduplicated). */
  missing: string[];
}

/** Ids every walk needs soon: loaded once the manifest is in. */
const ALWAYS: readonly string[] = [
  "step-sand",
  "step-concrete",
  "step-grass",
  "step-metal",
  "step-wood",
  "land-soft",
  "land-hard",
  "staff-swing-light",
  "staff-swing-heavy",
  "staff-hit-metal",
  "roll",
  "scrap-pickup",
  "crate-break",
];
/** The battle's effects that stand in here until an event's own file is in (legacy()). */
const STANDIN_CUES: readonly SfxCue[] = [
  "agent.hit",
  "agent.knockdown",
  "fuel.deposit",
  "fuel.drop",
  "fuel.pickup",
  "fuel.spawn",
  "shot.fire",
  "shot.confirm",
  "shot.deflect",
  "move.dash",
  "timer.warning",
  "battle.countdown",
  "battle.go",
  "battle.overtime",
  "battle.win",
  "rocket.launch",
  "ability.fly",
  "ability.freeze",
  "ability.magnet",
];
/** Seconds in before the sounds that wait for a moment of the story load (stings, stand-ins): what you hear now comes first. */
const LATER = 10;
const DRIVE_IDS = ["veh-skid", "veh-gravel", "veh-wind", "veh-scrape", "veh-boost", "veh-crash-light", "veh-crash-heavy", "veh-land-thud", "veh-splash", "veh-door-open", "veh-door-close", "veh-start"];
const COMBAT_IDS = ["sentry-step", "sentry-alert", "sentry-swing", "drone-rotor", "drone-bolt", "bolt-reflect", "staff-hit-heavy", "perfect-dodge"];

/** Kinds' engine loops: a car's by kind, the boat's own. */
const idleId = (k: EngineKind): string => (k === "boat" ? "boat-idle" : `veh-${k}-idle`);
const driveId = (k: EngineKind): string => (k === "boat" ? "boat-drive" : `veh-${k}-drive`);
const hornId = (k: EngineKind): string => (k === "boat" ? "boat-horn" : k === "truck" ? "veh-horn-truck" : "veh-horn-car");
const CYLINDERS: Readonly<Record<EngineKind, number>> = { sports: 6, muscle: 8, suv: 6, pickup: 4, truck: 6, boat: 4 };

/** Stand-ins from the game's music for tracks the manifest doesn't have yet. */
const MUSIC_STANDIN: Readonly<Record<string, MusicTrack>> = {
  "ow-explore-industrial": "campaign-explore",
  [DOCKWARDEN_P1_TRACK]: "campaign-boss",
  "ow-dockwarden-p2": "overtime",
  "radio-thawfm-1": "battle",
  "radio-thawfm-2": "overtime",
  "radio-islandwave-1": "menu",
  "radio-islandwave-2": "results",
};

/** Seconds a looped object sound runs for when an event starts it (the Blast Gate's travel). */
const TIMED_LOOP: Readonly<Record<string, number>> = { "blast-gate-move": 3.2 };
/** The beds the synth stands in for until their files land. */
const SYNTH_BEDS: Readonly<Partial<Record<string, BedKind>>> = {
  "amb-beach-waves": "waves",
  "amb-sea-cliffs": "waves",
  "amb-wind-hill": "wind",
  "amb-industrial-hum": "hum",
  "amb-pump-station": "hum",
};

/** A car you got out of keeps idling this long (s), as GTA leaves them running. */
const LEFT_RUNNING = 40;

interface CarSound {
  engine: EngineState;
  mix: EngineMix;
  tyres: TyreMix;
  speed: number;
  vy: number;
  y: number;
  tick: number;
  boost: boolean;
  wet: boolean;
  /** When it was last got out of (s; running till LEFT_RUNNING after). */
  leftAt: number;
  slapAt: number;
  /** The engine catches after the starter (s); before it, no loops. */
  startAt: number;
}

const freshCar = (k: EngineKind): CarSound => ({
  engine: freshEngine(k),
  mix: { idleGain: 1, driveGain: 0, idleRate: 1, driveRate: 1, load: 0 },
  tyres: { skid: 0, gravel: 0, wind: 0 },
  speed: 0,
  vy: 0,
  y: Number.NaN,
  tick: -1,
  boost: false,
  wet: false,
  leftAt: Number.NEGATIVE_INFINITY,
  slapAt: 0,
  startAt: 0,
});

/** The starter cranks this long (s) before the engine catches (a boat's outboard sooner). */
const CRANK = 1.15;
const CRANK_BOAT = 0.5;

export class OpenSoundscape {
  readonly bank: SoundBank;
  readonly stats: SoundStats = { ms: 0, peakMs: 0, loops: 0, oneShots: 0, bankBytes: 0, sounds: 0, music: "", mode: "", station: RADIO_OFF, missing: [] };
  readonly station: StationView = { index: RADIO_OFF, name: "", version: 0 };
  private readonly engine: AudioEngine | null = getAudioEngine();
  private readonly map: ZoneMap;
  private voices: Voices | null = null;
  private music: MusicPlayer | null = null;
  private radio: RadioPlayer | null = null;
  private stingBus: GainNode | null = null;
  private readonly stings = new Map<StingId, Deck>();
  private ducked = false;
  private talking = false;
  private readonly listeners = new Set<() => void>();
  private readonly missing = new Set<string>();
  private readonly drive: DriveInput = { throttle: 0, steer: 0, boost: false, handbrake: false };
  private horn = false;
  private paused = false;
  private disposed = false;
  private clock = 0;
  private seen = -1;
  private teleports = -1;
  private readonly cars: CarSound[];
  private readonly director: DirectorState;
  private lastDriving = -1;
  /** The station you had on (Thaw FM to begin with); RADIO_OFF when you turned it off. */
  private stationPick = 0;
  private heavyTick = -1;
  // On foot.
  private stride = 0;
  private airTop = 0;
  private lastMode: campaign.PlayerMode = "ground";
  private strokeAt = 0;
  private ladderAt = 0;
  private ladderY = 0;
  // Ambience.
  private readonly beds: BedWeights = zeroWeights();
  private bedsAt = -1;
  private preloadAt = -1;
  private gullAt = 8;
  private creakAt = 12;
  private hornAt = 60;
  private readonly visited = new Set<string>();
  private directorAt = -1;
  private duckUntil = 0;
  // The foes' steps.
  private foeStride: Float64Array = new Float64Array(0);
  private foeModes: string[] = [];
  private readonly probe: ZoneProbe = { x: 0, y: 0, z: 0, ground: 0, coast: 100, groundClass: 0 };
  private readonly pose: VehiclePose = { x: 0, y: 0, z: 0, yaw: 0 };
  private readonly foePose: FoePose = { x: 0, y: 0, z: 0, yaw: 0 };
  private readonly feet = { x: 0, y: 0, z: 0 };
  private readonly scratchPos: Vec3 = { x: 0, y: 0, z: 0 };
  private readonly carLevels: number[] = [];
  private readonly carIndex: number[] = [];
  private onHidden = () => this.suspend(document.visibilityState === "hidden");

  private hrtf = false;

  constructor(readonly chapter: Chapter) {
    this.bank = new SoundBank(() => this.engine?.context() ?? null);
    this.map = zoneMap(chapter);
    this.cars = chapter.spawns.vehicles.map((v) => freshCar(v.kind as EngineKind));
    this.director = freshDirector(0);
    void this.bank.ready.then(() => {
      this.stats.sounds = Object.keys(this.bank.manifest.sounds).length;
    });
  }

  private essentials = false;
  /** LATER has passed: the sounds that waited for it are asked for. */
  private settled = false;

  /**
   * Starts loading the sounds heard everywhere (ALWAYS). OpenWorldView calls it once the island
   * has drawn, so the models and textures have the connection to themselves first (no sound
   * plays before a tap anyway); the district's own sounds follow from frame().
   */
  preloadEssentials(): void {
    if (this.essentials) return;
    this.essentials = true;
    void this.bank.ready.then(() => {
      if (this.engine?.audible("sfx")) this.bank.preload(ALWAYS);
    });
  }

  /** Back in use after a dispose (React runs an effect's cleanup and setup again in development). */
  revive(): void {
    if (!this.disposed && this.attached) return;
    this.disposed = false;
    this.attached = true;
    this.bank.revive();
    this.seen = -1;
    if (typeof document !== "undefined") document.addEventListener("visibilitychange", this.onHidden);
  }

  private attached = false;

  /* ------------------------------------------------------------------ controls */

  /** This frame's controls at the wheel (OpenPlay: the throttle it sends, boost and the handbrake). */
  setDrive(throttle: number, steer: number, boost: boolean, handbrake: boolean): void {
    this.drive.throttle = throttle;
    this.drive.steer = steer;
    this.drive.boost = boost;
    this.drive.handbrake = handbrake;
  }

  /** The share of each group's voice cap in use (settings.voices: half on the low tier). */
  setVoiceScale(scale: number): void {
    this.voiceScale = scale;
    if (this.voices) this.voices.capScale = scale;
  }

  private voiceScale = 1;

  /** HRTF panning (the high tier) for the voices placed from now on. */
  setHrtf(on: boolean): void {
    this.hrtf = on;
    if (this.voices) this.voices.hrtf = on;
  }

  setHorn(held: boolean): void {
    this.horn = held;
  }

  /** R at the wheel (or a pad's d-pad): the next station (+1) or the one before (-1); not in a boat. */
  cycleRadio(dir: 1 | -1, walker: OpenWalker): void {
    const car = walker.driving;
    if (car < 0 || walker.state.vehicles[car]?.kind === "boat") return;
    this.stationPick = cycleStation(this.stationPick, dir);
    this.tune(true);
    this.show(this.stationPick);
  }

  /** Subscribes to the station toast (entering a car, a switch). */
  onStation(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A conversation is open: the music sits under the voices (a sting's duck still wins while it rings). */
  setTalking(talking: boolean): void {
    if (this.talking === talking) return;
    this.talking = talking;
    if (!this.ducked) this.music?.setDuck(talking ? TALK_DUCK : 1, talking ? 0.35 : 0.8);
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.voices?.setDuck(paused ? 0 : 1, paused ? 0.4 : 1);
  }

  /** Stops every voice and lets the graph go (revive() builds it again). */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.attached = false;
    if (typeof document !== "undefined") document.removeEventListener("visibilitychange", this.onHidden);
    this.voices?.dispose();
    this.music?.dispose();
    this.radio?.dispose();
    for (const d of this.stings.values()) d.dispose();
    this.stings.clear();
    this.stingBus?.disconnect();
    this.bank.dispose();
    this.voices = null;
    this.music = null;
    this.radio = null;
    this.stingBus = null;
    this.lastDriving = -1;
  }

  private show(index: number): void {
    this.station.index = index;
    this.station.name = stationName(index);
    this.station.version += 1;
    this.stats.station = index;
    for (const l of this.listeners) l();
  }

  private suspend(hidden: boolean): void {
    this.music?.suspend(hidden);
    this.radio?.suspend(hidden);
    if (hidden) for (const d of this.stings.values()) d.stop(0.02);
  }


  /* ------------------------------------------------------------------ the graph */

  /** Builds the graph once the engine's context runs: until then nothing would be heard, so nothing is downloaded for it. */
  private ready(): boolean {
    if (this.voices) return true;
    if (this.disposed || !this.engine) return false;
    const ctx = this.engine.context();
    const sfx = this.engine.bus("sfx");
    const amb = this.engine.bus("ambience");
    const mus = this.engine.bus("music");
    if (ctx?.state !== "running" || !sfx || !amb || !mus) return false;
    this.voices = new Voices(ctx, sfx, amb, this.hrtf, (id, v, on) => (on ? this.bank.pin(id, v) : this.bank.unpin(id, v)));
    this.voices.capScale = this.voiceScale;
    if (this.paused) this.voices.setDuck(0, 0.4);
    this.music = new MusicPlayer(ctx, mus);
    this.stingBus = ctx.createGain();
    this.stingBus.connect(mus);
    this.radio = new RadioPlayer(
      ctx,
      mus,
      (id) => this.streamTrack(id),
      (id) => this.bank.entry(id)?.duration ?? MUSIC_ASSETS[MUSIC_STANDIN[id] ?? "menu"]?.duration ?? 0,
    );
    return true;
  }

  /** A streamed track: the manifest's, else the game's stand-in. */
  private streamTrack(id: string): StreamTrack | null {
    const e = this.bank.entry(id);
    if (e) return { key: id, base: e.base, loopStart: e.loopStart, loopEnd: e.loopEnd, gain: dbToGain(e.gainDb) };
    const standin = MUSIC_STANDIN[id];
    const m = standin ? MUSIC_ASSETS[standin] : undefined;
    this.note(id);
    return m ? { key: `standin:${standin}`, base: m.base, loopStart: m.loopStart, loopEnd: m.loopEnd, gain: 0.85 } : null;
  }

  private note(id: string): void {
    if (this.bank.manifest === undefined || this.missing.has(id)) return;
    this.missing.add(id);
    this.stats.missing = [...this.missing].sort();
  }

  /** A sound's id ready to play: its buffer (a variant at random) and its trim; null when missing or loading. */
  private sample(id: string): { buffer: AudioBuffer; trim: number; loop: boolean; loopStart: number; loopEnd: number; variant: number } | null {
    const picked = this.bank.pick(id);
    if (!picked) {
      if (!this.bank.has(id)) this.note(id);
      return null;
    }
    return { buffer: picked.buffer, trim: dbToGain(picked.entry.gainDb), loop: picked.entry.loop, loopStart: picked.entry.loopStart, loopEnd: picked.entry.loopEnd, variant: picked.variant };
  }

  /** Plays an id (a one-shot; a loop entry runs TIMED_LOOP s); false when it can't (missing, loading, culled). */
  private playId(id: string, group: MixGroup, pos: Vec3 | null, volume: number, rate = 1, delay = 0, ref = 0): boolean {
    const v = this.voices;
    if (!v) return false;
    const s = this.sample(id);
    if (!s) return false;
    const loopFor = s.loop ? (TIMED_LOOP[id] ?? 2) : 0;
    return v.play(group, s.buffer, { pos, volume, rate, delay, trim: s.trim, ref, loopFor, loopStart: s.loopStart, loopEnd: s.loopEnd });
  }

  /** Keeps a loop of `id` on this frame (when its file is in), placed at `pos` (null: yours). */
  private wantLoop(key: string, id: string, group: MixGroup, level: number, rate: number, pos: Vec3 | null, ref = 0, fade = 0.35): boolean {
    const v = this.voices;
    if (!v || level <= 0.002) return true;
    const entry = this.bank.entry(id);
    if (!entry) {
      this.note(id);
      return false;
    }
    const buffer = this.bank.get(id, 1);
    const w = v.want(key, group);
    w.id = id;
    w.buffer = buffer;
    w.level = level;
    w.rate = rate;
    w.pos = pos ? { x: pos.x, y: pos.y, z: pos.z } : null;
    w.trim = dbToGain(entry.gainDb);
    w.loopStart = entry.loopStart;
    w.loopEnd = entry.loopEnd;
    w.ref = ref;
    w.fade = fade;
    return true;
  }

  /* ------------------------------------------------------------------ the frame */

  /**
   * One frame: the listener at the camera (x, y, z looking along fx, fy, fz), the sim's new events,
   * the hero's foley, the vehicles, the state's loops, the ambience and the music.
   */
  frame(dt: number, w: OpenWalker, cam: { x: number; y: number; z: number; fx: number; fy: number; fz: number }): void {
    if (this.disposed) return;
    const t0 = performance.now();
    if (!this.ready()) {
      this.seen = w.seq;
      return;
    }
    const voices = this.voices!;
    const step = Math.min(0.1, Math.max(0, dt));
    if (!this.paused) this.clock += step;
    voices.setListener(cam.x, cam.y, cam.z, cam.fx, cam.fy, cam.fz);
    voices.sweep();
    const feet = w.drawn(this.feet);
    // A teleport (a district travel, fast travel, a respawn, a load): nothing carries over.
    if (w.teleports !== this.teleports) {
      if (this.teleports >= 0) this.onTeleport();
      this.teleports = w.teleports;
      this.airTop = feet.y;
      const here = districtIdAt(this.map, feet.x, feet.z);
      if (here && this.visited.size === 0) this.visited.add(here);
    }
    const audible = this.engine?.audible("sfx") ?? false;
    voices.beginLoops();
    if (this.seen < 0) this.seen = w.seq;
    this.events(w, feet, audible);
    if (audible && !this.paused) {
      this.foley(w, step);
      this.vehicles(w, step);
      this.stateLoops(w);
    }
    this.ambience(w, feet, audible);
    voices.endLoops();
    this.musicFrame(w, feet);
    // How long this took (eased), for the budget.
    const ms = performance.now() - t0;
    this.stats.ms += (ms - this.stats.ms) * 0.05;
    this.stats.peakMs = Math.max(this.stats.peakMs * 0.995, ms);
    this.stats.loops = voices.loopCount;
    this.stats.oneShots = voices.oneShotCount;
    this.stats.bankBytes = this.bank.bytes;
  }

  private onTeleport(): void {
    this.voices?.stopAll(0.12);
    this.stride = 0;
    this.foeStride.fill(0);
    if (this.lastDriving >= 0) {
      this.radio?.off(0.2);
      this.lastDriving = -1;
    }
  }

  /* ------------------------------------------------------------------ events */

  private events(w: OpenWalker, feet: Vec3, audible: boolean): void {
    this.lastState = w.state;
    const car = w.driving;
    const chapter = this.chapter;
    const state = w.state;
    const ctx: EventContext = {
      car,
      heavy: false,
      vehicleKind: (i) => state.vehicles[i]?.kind,
      foeKind: (i) => state.foes[i]?.kind,
      doorStyle: (i) => chapter.objects.doors[i]?.style,
      interactableKind: (i) => chapter.objects.interactables[i]?.kind,
    };
    for (const e of w.log) {
      if (e.seq <= this.seen) continue;
      if (e.kind === "strike") this.heavyTick = e.id === "heavy" ? e.tick : -1;
      ctx.heavy = this.heavyTick === e.tick;
      // The music's moments.
      const boss = e.kind === "encounter-cleared" && chapter.encounters?.defs[e.index]?.kind === "boss";
      // A quest done on the chapter's last tick gives way to the chapter's own sting.
      const last = e.kind === "quest-complete" && w.log.some((x) => x.tick === e.tick && x.kind === "chapter-complete");
      const sting = last ? null : stingFor({ kind: e.kind, boss, id: e.id, text: e.text });
      const stung = sting ? this.sting(sting) : false;
      if (e.kind === "vehicle-exit" && e.index >= 0) {
        const c = this.cars[e.index];
        if (c) c.leftAt = this.clock;
      }
      // Getting into a car still running: no starter, the engine's already on.
      let warm = false;
      if (e.kind === "vehicle-enter" && e.index >= 0) {
        const c = this.cars[e.index];
        warm = !!c && this.clock - c.leftAt < LEFT_RUNNING;
        // (Without the starter's file the engine catches at once.)
        if (c && !warm) c.startAt = this.clock + (!this.bank.has("veh-start") ? 0 : state.vehicles[e.index]?.kind === "boat" ? CRANK_BOAT : CRANK);
      }
      if (!audible || this.paused) continue;
      const plays = warm ? soundsForEvent(e, ctx).filter((p) => p.id !== "veh-start") : soundsForEvent(e, ctx);
      // A sting stands in for the old cue (a camp cleared, a beacon lit, a boss down).
      let played = stung;
      // A foe's own alert says it; the old encounter beep would double it.
      if (e.kind === "encounter-alert" && this.bank.has("sentry-alert")) played = true;
      for (const p of plays) {
        if (e.kind === "land") p.id = landingId(this.airTop - w.curr.y);
        const pos = this.placeOf(p, e, w);
        if (p.at !== "own" && !pos) continue;
        const ref = p.at === "vehicle" && e.index === car ? OWN_CAR_REF : 0;
        if (this.playId(p.id, p.group, pos, p.volume, p.rate, p.delay, ref)) played = true;
        else if (this.synthFor(p, e, pos)) played = true;
      }
      if (!played) this.legacy(e, feet, car);
    }
    this.seen = w.seq;
  }

  /** Where a play sounds (m), or null for your own. */
  private placeOf(p: SoundPlay, e: campaign.WorldEvent, w: OpenWalker): Vec3 | null {
    const o = this.chapter.objects;
    const s = this.scratchPos;
    const set = (x: number, y: number, z: number): Vec3 => {
      s.x = x;
      s.y = y;
      s.z = z;
      return s;
    };
    switch (p.at) {
      case "own":
        return null;
      case "vehicle": {
        if (e.index < 0 || e.index >= w.state.vehicles.length) return null;
        const v = w.vehicleDrawn(e.index, this.pose);
        return set(v.x, v.y + 0.7, v.z);
      }
      case "foe": {
        if (e.index < 0 || e.index >= w.state.foes.length) return null;
        const f = w.foeDrawn(e.index, this.foePose);
        const big = w.state.foes[e.index]!.kind === "dockwarden" || w.state.foes[e.index]!.kind === "haulback";
        return set(f.x, f.y + (big ? 3 : 1.1), f.z);
      }
      case "interactable": {
        const it = o.interactables[e.index];
        return it ? set(it.pos.x * MM, it.pos.y * MM + 1, it.pos.z * MM) : null;
      }
      case "beacon": {
        const b = o.beacons[e.index];
        return b ? set(b.at.x * MM, b.at.y * MM + 1.5, b.at.z * MM) : null;
      }
      case "pad": {
        const pad = this.chapter.traversal.pads[e.index];
        return pad ? set(pad.x * MM, pad.y * MM + 0.3, pad.z * MM) : null;
      }
      case "lift": {
        const lift = this.chapter.traversal.lifts[e.index];
        if (!lift) return null;
        const c = areaCentre(lift.area);
        return set(c.x * MM, (lift.bottom + w.liftDrawn(e.index)) * MM + 1, c.z * MM);
      }
      case "event": {
        const at = bossEventPlace(this.chapter, w.state, e) ?? foeEventPlace(w.state, e) ?? eventPlace(this.chapter, e);
        return at ? set(at.x, at.y + 0.8, at.z) : null;
      }
      default:
        return null;
    }
  }

  /** The synth stand-ins for the sounds that matter: crashes, a wreck's or a barrel's blast. */
  private synthFor(p: SoundPlay, e: campaign.WorldEvent, pos: Vec3 | null): boolean {
    const v = this.voices;
    if (!v || this.bank.has(p.id)) return false;
    const ref = e.index === this.lastDriving && p.at === "vehicle" ? OWN_CAR_REF : 0;
    if (p.id === "veh-crash-light" || p.id === "veh-crash-heavy") {
      const k = crashWeight(e.speed ?? 0);
      return v.play("vehicle", (ctx, out, when) => synthCrash(ctx, out, when, k.heavy, 1), { pos, volume: k.volume, ref });
    }
    if (p.id === "veh-wreck-explode" || p.id === "barrel-explode") return v.play(p.group, (ctx, out, when) => synthBlast(ctx, out, when, 1), { pos, volume: 1, ref });
    return false;
  }

  /** The old placeholder cues (what OpenPlay played before these sounds), for an event the manifest has nothing for. */
  private legacy(e: campaign.WorldEvent, feet: Vec3, car: number): void {
    const w = { x: feet.x, y: feet.y, z: feet.z };
    const dist = (p: { x: number; y: number; z: number } | null) => (p ? Math.hypot(p.x - w.x, p.y - w.y, p.z - w.z) : 0);
    const state = this.lastState;
    if (!state) return;
    const bossPlace = bossEventPlace(this.chapter, state, e);
    if (bossPlace) {
      const c = bossCue(e, dist(bossPlace));
      if (c) playCue(c.cue, { volume: c.volume, rate: c.rate, key: `open-${e.kind}-${e.index % 4}` });
      return;
    }
    const foePlace = foeEventPlace(state, e);
    if (foePlace || e.kind === "perfect-dodge" || e.kind === "encounter-alert" || e.kind === "encounter-cleared" || e.kind === "reflect") {
      const c = foeCue(e, dist(foePlace), this.heavyTick === (e as { tick?: number }).tick);
      if (c) {
        playCue(c.cue, { volume: c.volume, rate: c.rate, key: `open-${e.kind}-${e.index % 4}` });
        return;
      }
    }
    if ((e.kind === "crash" || e.kind === "ram") && e.index === car) {
      const k = Math.max(0.15, Math.min(1, (e.speed ?? 0) / 14_000));
      playCue("agent.knockdown", { volume: 0.35 + 0.55 * k, rate: 0.62, key: "open-crash" });
      return;
    }
    const place = eventPlace(this.chapter, e);
    const d = dist(place);
    if (e.kind === "explode") playCue("agent.knockdown", { volume: 0.9 * Math.max(0.2, 1 - d / 60), rate: 0.5, key: `open-blast-${e.index % 3}` });
    const c = eventCue(e, d);
    if (c) playCue(c.cue, { volume: c.volume, rate: c.rate, key: e.kind === "explode" ? `open-explode-${e.index % 3}` : `open-${e.kind}` });
  }

  private lastState: campaign.CampaignWorldState | null = null;

  /* ------------------------------------------------------------------ foley */

  private foley(w: OpenWalker, dt: number): void {
    const mode = w.mode;
    const before = this.lastMode;
    this.lastMode = mode;
    // Into and out of the water.
    if (mode === "swim" && before !== "swim") this.playId("splash-in", "foley", null, 0.85);
    if (before === "swim" && mode !== "swim" && mode !== "drive") this.playId("splash-out", "foley", null, 0.7);
    // The top of a jump or a fall, for the landing.
    this.airTop = mode === "air" ? Math.max(this.airTop, w.curr.y) : w.curr.y;
    if (mode === "air" && before === "ground" && w.body.vy > 0) this.footstep(w, 0.55);
    if (mode === "ground" && w.speed > 0.4) {
      this.stride += w.speed * dt;
      if (this.stride >= strideAt(w.speed)) {
        this.stride = 0;
        this.footstep(w, Math.min(1, 0.45 + w.speed * 0.09));
      }
    } else if (mode !== "air") this.stride = strideAt(1) * 0.6;
    if (mode === "swim" && w.speed > 0.3 && this.clock >= this.strokeAt) {
      this.strokeAt = this.clock + 0.95 - Math.min(0.3, w.speed * 0.08);
      this.playId("swim-stroke", "foley", null, 0.6);
    }
    if (mode === "ladder") {
      const moving = Math.abs(w.curr.y - this.ladderY) > 0.004;
      this.ladderY = w.curr.y;
      if (moving && this.clock >= this.ladderAt) {
        this.ladderAt = this.clock + 0.42;
        this.playId("ladder-step", "foley", null, 0.6);
      }
    }
    // Shimmying along a ledge: the hands' scuffs.
    if (mode === "ledge" && w.speed > 0.2 && this.clock >= this.ladderAt) {
      this.ladderAt = this.clock + 0.55;
      this.playId("ledge-grab", "foley", null, 0.35, 1.2);
    }
    if (mode === "zipline") {
      const d = w.state.player.modeData;
      const speed = d.kind === "zipline" ? d.speed * MM : 8;
      const share = Math.min(1, speed / 16);
      this.wantLoop("zipline", "zipline-loop", "foley", 0.45 + 0.5 * share, 0.85 + 0.35 * share, null, 0, 0.2);
    }
  }

  private footstep(w: OpenWalker, volume: number): void {
    const surface = this.surfaceAt(w);
    const id = surface === "water" ? "swim-stroke" : `step-${surface}`;
    const rate = surface === "water" ? 1.3 : 0.94 + Math.random() * 0.12;
    if (this.playId(id, "foley", null, surface === "water" ? volume * 0.5 : volume, rate)) return;
    const v = this.voices;
    if (v && !this.bank.has(id)) v.play("foley", (ctx, out, when) => synthStep(ctx, out, when, surface, 1), { pos: null, volume: volume * 0.8 });
  }

  /** What's underfoot: a structure's top (by its kind), a pier's deck, shallow water, or the ground's class. */
  private surfaceAt(w: OpenWalker): Surface {
    const world = this.chapter.world;
    const b = w.body;
    const ground = openWorld.heightAt(world.field, b.x, b.z);
    if (world.waterMilli - ground > 80 && b.y < world.waterMilli + 300) return "water";
    if (b.y > ground + 250) {
      const cs = world.colliders;
      const top = openWorld.platformAt(cs, b.x, b.z, b.y, 300);
      if (top >= 0) {
        const tag = cs.platforms[top]!.tag;
        const s = this.chapter.structures[tag];
        if (s) return structureSurface(s.kind, s.block);
        return tag >= campaign.TRAVERSAL_TAG ? "metal" : "concrete";
      }
      if (openWorld.deckTopAt(cs, b.x, b.z) !== null) return "wood";
      // On a solid's top (a container, a roof): the district's stuff.
      const here = districtIdAt(this.map, b.x * MM, b.z * MM);
      return here === "container-yard" || here === "motor-pool" ? "metal" : "concrete";
    }
    return groundSurface(openWorld.groundAt(world.field, b.x, b.z));
  }

  /* ------------------------------------------------------------------ vehicles */

  private vehicles(w: OpenWalker, dt: number): void {
    const state = w.state;
    const car = w.driving;
    const rules = campaign.CAMPAIGN_VEHICLE_RULES;
    // In and out: the radio.
    if (car !== this.lastDriving) {
      if (this.lastDriving >= 0) this.radio?.leave();
      this.lastDriving = car;
      const kind = car >= 0 ? state.vehicles[car]?.kind : undefined;
      if (kind && kind !== "boat") {
        this.tune(false);
        this.show(this.stationPick);
      }
      if (kind) this.bank.preload([idleId(kind as EngineKind), driveId(kind as EngineKind), hornId(kind as EngineKind), ...(kind === "boat" ? ["boat-wake", "boat-slap"] : [...DRIVE_IDS, ...STATIONS.map((s) => s.ident)])]);
    }
    // The car you drive.
    if (car >= 0) {
      const v = state.vehicles[car]!;
      const kind = v.kind as EngineKind;
      const spec = openWorld.vehicleSpec(rules, v.kind);
      const c = this.cars[car]!;
      const pose = w.vehicleDrawn(car, this.pose);
      const pos: Vec3 = { x: pose.x, y: pose.y + 0.7, z: pose.z };
      const speed = v.speed * MM;
      const pace = Math.abs(v.speed) / spec.topMilliPerSecond;
      // The gas: forward on, or reversing back on; braking isn't gas.
      const th = this.drive.throttle;
      const gas = (th > 0 && speed > -0.5) || (th < 0 && speed < 0.5) ? Math.abs(th) : 0;
      const boost = this.drive.boost && gas > 0;
      stepEngine(c.engine, kind, { pace, throttle: gas, boost, dt });
      const mix = engineMix(c.engine, kind, boost, this.bank.entry(driveId(kind))?.rpmRef ?? 0, c.mix);
      if (boost && !c.boost && pace > 0.05) this.playId("veh-boost", "vehicle", pos, 0.85, 1, 0, OWN_CAR_REF);
      c.boost = boost;
      // Cranking: the starter's one-shot plays, the engine loops wait for it to catch.
      const on = this.clock >= c.startAt ? 1 : 0;
      const haveIdle = this.wantLoop(`car:${car}:idle`, idleId(kind), "vehicle", mix.idleGain * on, mix.idleRate, pos, OWN_CAR_REF, 0.25);
      const haveDrive = this.wantLoop(`car:${car}:drive`, driveId(kind), "vehicle", mix.driveGain * on, mix.driveRate, pos, OWN_CAR_REF, 0.25);
      if ((!haveIdle || !haveDrive) && on) this.wantSynthEngine(`car:${car}:synth`, kind, c.engine.rpm, mix.load, 0.85, pos, OWN_CAR_REF);
      // Per tick: the turn rate, the change of speed, the fall, the contact.
      const o = car * VEHICLE_STRIDE;
      const yawRate = ((w.vehCurr[o + 3]! - w.vehPrev[o + 3]!) * Math.PI * 2 * campaign.CAMPAIGN_TICK_HZ) / TURN;
      if (w.ticks !== c.tick) {
        const vy = (w.vehCurr[o + 1]! - w.vehPrev[o + 1]!) * campaign.CAMPAIGN_TICK_HZ;
        const thud = landingThud(c.vy, vy);
        if (thud > 0 && kind !== "boat") this.playId("veh-land-thud", "vehicle", pos, thud, 1, 0, OWN_CAR_REF);
        c.vy = vy;
        c.tick = w.ticks;
      }
      const accel = (speed - c.speed) / Math.max(1e-3, dt);
      c.speed = speed;
      const paved = rules.pavedGround?.includes(openWorld.groundAt(this.chapter.world.field, v.x, v.z)) ?? true;
      const tm = tyreMix({ speed, yawRate, accel, handbrake: this.drive.handbrake, paved, top: spec.topMilliPerSecond * MM, boat: kind === "boat" }, c.tyres);
      this.wantLoop("drive:skid", "veh-skid", "vehicle", tm.skid * 0.8, 0.95 + tm.skid * 0.1, pos, OWN_CAR_REF, 0.2);
      this.wantLoop("drive:gravel", "veh-gravel", "vehicle", tm.gravel * 0.7, 0.8 + Math.min(0.5, pace * 0.5), pos, OWN_CAR_REF, 0.3);
      this.wantLoop("drive:wind", "veh-wind", "vehicle", tm.wind * 0.7, 0.85 + tm.wind * 0.3, null, 0, 0.5);
      // Grinding along a wall: it moved less than its speed says.
      const moved = Math.hypot(w.vehCurr[o]! - w.vehPrev[o]!, w.vehCurr[o + 2]! - w.vehPrev[o + 2]!);
      const scrape = kind === "boat" ? 0 : scrapeAmount(moved, Math.abs(speed) / campaign.CAMPAIGN_TICK_HZ);
      this.wantLoop("drive:scrape", "veh-scrape", "vehicle", scrape * 0.85, 0.9 + scrape * 0.2, pos, OWN_CAR_REF, 0.15);
      if (kind === "boat") {
        this.wantLoop("drive:wake", "boat-wake", "vehicle", Math.min(1, pace * 1.3), 0.85 + pace * 0.3, pos, OWN_CAR_REF, 0.6);
        if (pace > 0.3 && this.clock >= c.slapAt) {
          c.slapAt = this.clock + 0.35 + Math.random() * (1.4 - pace);
          this.playId("boat-slap", "vehicle", pos, 0.35 + pace * 0.5, 0.9 + Math.random() * 0.2, 0, OWN_CAR_REF);
        }
      } else {
        // Into the water (a car off the end of a pier, into the lagoon).
        const wet = v.y < this.chapter.world.waterMilli - 350;
        if (wet && !c.wet) this.playId("veh-splash", "vehicle", pos, 1, 1, 0, OWN_CAR_REF);
        c.wet = wet;
      }
      if (this.horn) {
        if (!this.wantLoop("horn", hornId(kind), "vehicle", 0.9, 1, pos, OWN_CAR_REF, 0.06)) {
          const hw = this.voices!.want("horn:synth", "vehicle");
          hw.synth = "horn";
          hw.low = kind === "truck" || kind === "boat";
          hw.level = 0.9;
          hw.pos = pos;
          hw.ref = OWN_CAR_REF;
          hw.fade = 0.06;
        }
      }
    }
    // Others left running (or rolling) near you: the loudest few.
    const levels = this.carLevels;
    const index = this.carIndex;
    levels.length = 0;
    index.length = 0;
    const lx = this.voices!.listener.x;
    const lz = this.voices!.listener.z;
    for (let i = 0; i < state.vehicles.length; i += 1) {
      if (i === car) continue;
      const v = state.vehicles[i]!;
      if (v.wrecked) continue;
      const running = this.clock - this.cars[i]!.leftAt < LEFT_RUNNING || Math.abs(v.speed) > 500;
      if (!running) continue;
      const d = Math.hypot(v.x * MM - lx, v.z * MM - lz);
      if (d > OTHER_CAR_RANGE) continue;
      levels.push(1 - d / OTHER_CAR_RANGE);
      index.push(i);
    }
    for (const k of loudest(levels, OTHER_CAR_VOICES)) {
      const i = index[k]!;
      const v = state.vehicles[i]!;
      const kind = v.kind as EngineKind;
      const c = this.cars[i]!;
      const spec = openWorld.vehicleSpec(rules, v.kind);
      const pace = Math.abs(v.speed) / spec.topMilliPerSecond;
      stepEngine(c.engine, kind, { pace, throttle: 0, boost: false, dt });
      const mix = engineMix(c.engine, kind, false, this.bank.entry(driveId(kind))?.rpmRef ?? 0, c.mix);
      const pose = w.vehicleDrawn(i, this.pose);
      const pos: Vec3 = { x: pose.x, y: pose.y + 0.6, z: pose.z };
      const a = this.wantLoop(`car:${i}:idle`, idleId(kind), "vehicle", mix.idleGain * 0.7, mix.idleRate, pos);
      const b = this.wantLoop(`car:${i}:drive`, driveId(kind), "vehicle", mix.driveGain * 0.7, mix.driveRate, pos);
      if (!a || !b) this.wantSynthEngine(`car:${i}:synth`, kind, c.engine.rpm, 0, 0.55, pos, 0);
    }
  }

  private wantSynthEngine(key: string, kind: EngineKind, rpm: number, load: number, level: number, pos: Vec3, ref: number): void {
    const w = this.voices!.want(key, "vehicle");
    w.synth = "engine";
    w.cylinders = CYLINDERS[kind];
    w.rpm = rpm;
    w.load = load;
    w.level = level;
    w.pos = pos;
    w.ref = ref;
    w.fade = 0.25;
  }

  /** Tunes the radio to the station picked (in a car; `ident`: a switch). */
  private tune(ident: boolean): void {
    const r = this.radio;
    if (!r) return;
    if (this.stationPick === RADIO_OFF) {
      r.off(0.3);
      return;
    }
    const st = STATIONS[this.stationPick]!;
    const id = ident ? this.sample(st.ident) : null;
    r.tune(this.stationPick, this.clockSeconds(), id?.buffer ?? null, id?.trim ?? 1);
    for (const tr of st.tracks) if (!this.bank.has(tr)) this.note(tr);
  }

  /** The radio's clock: wall time, so the stations play on while you're out. */
  private clockSeconds(): number {
    return performance.now() / 1000;
  }

  /* ------------------------------------------------------------------ the state's loops */

  private stateLoops(w: OpenWalker): void {
    const state = w.state;
    const o = this.chapter.objects;
    const props = state.props;
    // Barrels on their fuses.
    for (let k = 0; k < props.barrels.length; k += 1) {
      if (props.barrels[k]! <= 0) continue;
      const b = o.barrels[k]!;
      this.wantLoop(`fuse:${k}`, "barrel-fuse", "object", 0.8, 1, { x: b.x * MM, y: b.y * MM + 0.8, z: b.z * MM }, 0, 0.05);
    }
    // A valve turning.
    const hold = state.hold.target;
    if (hold >= 0 && o.interactables[hold]?.kind === "valve") {
      const it = o.interactables[hold]!;
      this.wantLoop("valve", "valve-turn", "object", 0.85, 1, { x: it.pos.x * MM, y: it.pos.y * MM + 1, z: it.pos.z * MM }, 0, 0.15);
    }
    // Lifts on the move.
    const lifts = this.chapter.traversal.lifts;
    for (let i = 0; i < lifts.length; i += 1) {
      const s = state.lifts[i];
      if (!s || s.pos === s.goal || s.blocked) continue;
      const c = areaCentre(lifts[i]!.area);
      this.wantLoop(`lift:${i}`, "lift-motor", "object", 0.8, 1, { x: c.x * MM, y: (lifts[i]!.bottom + w.liftDrawn(i)) * MM + 1, z: c.z * MM }, 0, 0.2);
    }
    // The foes: drones' rotors, the Frosttusk's engine, hoist and steam, steps.
    const foes = state.foes;
    if (this.foeStride.length !== foes.length) {
      this.foeStride = new Float64Array(foes.length);
      this.foeModes = foes.map((f) => f.mode);
    }
    const lx = this.voices!.listener.x;
    const lz = this.voices!.listener.z;
    // Ticks since the last frame (the last tick's distance stands for each).
    const ticksRun = this.foeTick < 0 ? 0 : Math.min(8, w.ticks - this.foeTick);
    for (let i = 0; i < foes.length; i += 1) {
      const f = foes[i]!;
      const was = this.foeModes[i];
      this.foeModes[i] = f.mode;
      if (f.mode === "dead") continue;
      const fx = f.x * MM;
      const fz = f.z * MM;
      const d = Math.hypot(fx - lx, fz - lz);
      if (d > 90) continue;
      const fo = i * 4;
      const pos: Vec3 = { x: fx, y: f.y * MM + 1.2, z: fz };
      if (f.kind === "drone") {
        if (d < 45) this.wantLoop(`drone:${i}`, "drone-rotor", "combat", 0.7, 0.96 + (i % 5) * 0.02, pos);
        continue;
      }
      if (was !== f.mode && f.mode === "alert" && (was === "idle" || was === "patrol") && (f.kind === "sentry" || f.kind === "crusher")) this.playId("sentry-alert", "combat", pos, 0.85, f.kind === "crusher" ? 0.85 : 1);
      if (f.kind === "haulback") {
        const r = state.bosses.find((b) => b.foe === i);
        const awake = f.mode !== "idle" && f.mode !== "return";
        this.wantLoop("haul:engine", "haulback-engine", "boss", awake ? 0.95 : 0.55, f.mode === "active" ? 1.12 : 0.95, { ...pos, y: pos.y + 2 });
        if (r?.move === "drop" && f.mode === "tell") this.wantLoop("haul:hoist", "haulback-hoist", "boss", 0.9, 1, { ...pos, y: pos.y + 4 });
        if (r?.move === "overheat") this.wantLoop("haul:steam", "overheat-steam", "boss", 0.9, 1, { ...pos, y: pos.y + 2 });
        continue;
      }
      // Steps: the distance it covered over the last tick.
      if (fo + 3 >= w.foeCurr.length || d > 40) continue;
      const moved = Math.hypot(w.foeCurr[fo]! - w.foePrev[fo]!, w.foeCurr[fo + 2]! - w.foePrev[fo + 2]!);
      if (moved > 0.4) continue;
      const stride = f.kind === "dockwarden" ? 3.2 : f.kind === "crusher" ? 1.6 : 1.15;
      this.foeStride[i] = this.foeStride[i]! + moved * ticksRun;
      if (this.foeStride[i]! >= stride) {
        this.foeStride[i] = 0;
        if (f.kind === "dockwarden") this.playId("dockwarden-step", "boss", { ...pos, y: pos.y - 1 }, 1);
        else this.playId("sentry-step", "combat", { ...pos, y: pos.y - 1 }, f.kind === "crusher" ? 0.95 : 0.7, f.kind === "crusher" ? 0.8 : 1);
      }
    }
    this.foeTick = w.ticks;
  }

  private foeTick = -1;

  /* ------------------------------------------------------------------ ambience */

  private ambience(w: OpenWalker, feet: Vec3, audible: boolean): void {
    const now = this.clock;
    // Where you are: your feet, or the car.
    let x = feet.x;
    let y = feet.y;
    let z = feet.z;
    const car = w.driving;
    if (car >= 0) {
      const pose = w.vehicleDrawn(car, this.pose);
      x = pose.x;
      y = pose.y;
      z = pose.z;
    }
    if (now - this.bedsAt >= 0.25 || this.bedsAt < 0) {
      this.bedsAt = now;
      const p = this.probe;
      const field = this.chapter.world.field;
      p.x = x;
      p.y = y;
      p.z = z;
      const mx = Math.round(x / MM);
      const mz = Math.round(z / MM);
      p.ground = openWorld.heightAt(field, mx, mz) * MM;
      p.groundClass = openWorld.groundAt(field, mx, mz);
      p.coast = coastAt(this.chapter, mx, mz);
      bedWeights(this.map, p, this.beds);
      // Discovery: a district's first visit.
      const here = districtIdAt(this.map, x, z);
      if (here && !this.visited.has(here)) {
        const first = this.visited.size === 0;
        this.visited.add(here);
        if (!first) {
          this.sting("sting-discovery");
          discover(this.director, now, STING_SECONDS["sting-discovery"]);
        }
      }
    }
    if (now - this.preloadAt >= 2 || this.preloadAt < 0) {
      this.preloadAt = now;
      if (audible) this.preload(w, x, z);
    }
    if (!audible) return;
    const inCar = car >= 0 && w.state.vehicles[car]?.kind !== "boat" ? 0.5 : 1;
    for (const bed of AMBIENCE_BEDS) {
      const level = this.beds[bed] * inCar;
      if (level <= 0.02 || this.wantLoop(`bed:${bed}`, bed, "ambience", level, 1, null, 0, 2.5)) continue;
      // No file yet: the surf, the wind and the machines from noise.
      const kind = SYNTH_BEDS[bed];
      if (!kind) continue;
      const sw = this.voices!.want(`bed:${bed}:synth`, "ambience");
      sw.synth = "bed";
      sw.bed = kind;
      sw.level = level;
      sw.fade = 2.5;
    }
    if (this.paused) return;
    // One-shots now and then: gulls by the water, creaks round the metal, a distant horn.
    const sea = Math.max(this.beds["amb-beach-waves"], this.beds["amb-harbour"]);
    if (now >= this.gullAt) {
      this.gullAt = now + 5 + Math.random() * 10;
      if (sea > 0.3) this.ambientAt("amb-gull", x, y + 10 + Math.random() * 8, z, 18, 40, 0.55 + Math.random() * 0.3);
    }
    if (now >= this.creakAt) {
      this.creakAt = now + 7 + Math.random() * 12;
      if (Math.max(this.beds["amb-industrial-hum"], this.beds["amb-pump-station"]) > 0.35) this.ambientAt("amb-metal-creak", x, y + 2, z, 8, 25, 0.6);
    }
    if (now >= this.hornAt) {
      this.hornAt = now + 50 + Math.random() * 60;
      if (sea > 0.25 || this.beds["amb-sea-cliffs"] > 0.25) this.playId("amb-distant-horn", "ambience", null, 0.3);
    }
  }

  private ambientAt(id: string, x: number, y: number, z: number, near: number, far: number, volume: number): void {
    const a = Math.random() * Math.PI * 2;
    const r = near + Math.random() * (far - near);
    this.playId(id, "ambience", { x: x + Math.cos(a) * r, y, z: z + Math.sin(a) * r }, volume, 0.92 + Math.random() * 0.16);
  }

  /** Loads what's near: your district's beds and those of a neighbour you're coming up on, vehicles within reach, a fight's sounds. */
  private preload(w: OpenWalker, x: number, z: number): void {
    const ids = new Set<string>(ALWAYS);
    for (const d of preloadDistricts(this.map, x, z)) for (const b of DISTRICT_BEDS[d] ?? []) ids.add(b);
    for (const bed of AMBIENCE_BEDS) if (this.beds[bed] > 0.02) ids.add(bed);
    const state = w.state;
    for (let i = 0; i < state.vehicles.length; i += 1) {
      const v = state.vehicles[i]!;
      if (Math.hypot(v.x * MM - x, v.z * MM - z) > 25) continue;
      const k = v.kind as EngineKind;
      ids.add(idleId(k));
      ids.add(driveId(k));
      ids.add(k === "boat" ? "boat-wake" : "veh-door-open");
    }
    if (state.encounters.some((e) => e.phase === "alert" || e.phase === "engaged")) for (const id of COMBAT_IDS) ids.add(id);
    const bar = campaign.bossBar(this.chapter, state);
    if (bar) {
      if (bar.kind === "haulback") ["haulback-engine", "haulback-hoist", "container-drop", "overheat-steam", "boss-collapse", "shutter-slam"].forEach((id) => ids.add(id));
      if (bar.kind === "dockwarden") ["dockwarden-step", "dockwarden-roar", "dockwarden-sweep", "vent-rumble", "vent-erupt", "boss-collapse", "shutter-slam"].forEach((id) => ids.add(id));
      if (bar.kind === "crusher") ["crusher-block", "crusher-guard-break", "crusher-charge", "boss-collapse"].forEach((id) => ids.add(id));
    }
    this.bank.preload(ids);
  }

  /* ------------------------------------------------------------------ music */

  private musicFrame(w: OpenWalker, feet: Vec3): void {
    const music = this.music;
    if (!music) return;
    music.tick();
    this.radio?.tick(this.clockSeconds());
    const now = this.clock;
    if (this.ducked && now >= this.duckUntil) {
      this.ducked = false;
      music.setDuck(this.talking ? TALK_DUCK : 1, 0.8);
    }
    for (const d of this.stings.values()) if (d.ended) d.stop(0.05);
    if (now - this.directorAt < 0.25 && this.directorAt >= 0) return;
    this.directorAt = now;
    const heard = this.engine?.audible("music") ?? false;
    if (now >= LATER && !this.settled) {
      this.settled = true;
      this.engine?.prepareSfx(STANDIN_CUES);
    }
    if (heard && this.settled && this.stings.size < 5) this.prepareStings();
    const state = w.state;
    const car = w.driving;
    const inCar = car >= 0 && state.vehicles[car]?.kind !== "boat";
    const bar = campaign.bossBar(this.chapter, state);
    const boss: BossMusic | null = bar && bar.fighting ? { kind: bar.kind as BossMusic["kind"], phase: bar.phase } : null;
    const combat = state.encounters.some((e) => e.phase === "engaged");
    const x = feet.x;
    const z = feet.z;
    const before = this.director.changes;
    stepDirector(this.director, {
      now,
      family: musicFamilyAt(this.map, x, z, this.probe.coast),
      combat,
      boss,
      radio: inCar && this.stationPick !== RADIO_OFF && (this.radio?.playing ?? false),
      dead: state.player.dead,
    });
    this.stats.mode = this.director.mode;
    // Music off or muted: the deck stops, so it isn't streamed for nobody.
    if (this.director.changes !== before || (heard ? this.director.track && music.current === null && this.director.mode !== "radio" : music.current !== null)) {
      const id = heard ? this.director.track : null;
      music.play(id ? this.streamTrack(id) : null, this.director.fade);
      this.stats.music = id ?? "";
    }
  }

  /** The stings' decks, loaded ahead (streamed: nothing decoded to hold). */
  private prepareStings(): void {
    const bus = this.stingBus;
    const ctx = this.engine?.context();
    if (!bus || !ctx || this.stats.sounds === 0) return;
    for (const id of Object.keys(STING_SECONDS) as StingId[]) {
      const e = this.bank.entry(id);
      if (!e || this.stings.has(id)) continue;
      const deck = new Deck(ctx, bus);
      deck.prepare({ key: id, base: e.base, loopStart: 0, loopEnd: 0, gain: dbToGain(e.gainDb), loop: false });
      this.stings.set(id, deck);
    }
  }

  /** A sting on the music bus, the music ducked under it; false when there's none to play. */
  private sting(id: StingId): boolean {
    if (!(this.engine?.audible("music") ?? false)) return false;
    this.prepareStings();
    const deck = this.stings.get(id);
    if (!deck) {
      if (!this.bank.has(id)) this.note(id);
      return false;
    }
    deck.fire(1);
    const seconds = this.bank.entry(id)?.duration || STING_SECONDS[id];
    this.music?.setDuck(STING_DUCK, 0.25);
    this.ducked = true;
    this.duckUntil = this.clock + Math.max(1, seconds - 0.4);
    return true;
  }
}

function areaCentre(a: openWorld.Area): { x: number; z: number } {
  return a.shape === "box" ? { x: (a.minX + a.maxX) / 2, z: (a.minZ + a.maxZ) / 2 } : { x: a.x, z: a.z };
}

/** The signed distance to the coast (m, + inland) at the field vertex nearest (x, z) mm. */
function coastAt(chapter: Chapter, x: number, z: number): number {
  const f = chapter.world.field;
  const ix = Math.max(0, Math.min(f.cellsX, Math.round((x - f.originXMilli) / f.cellMilli)));
  const iz = Math.max(0, Math.min(f.cellsZ, Math.round((z - f.originZMilli) / f.cellMilli)));
  const v = chapter.coast[openWorld.vertexIndex(f, ix, iz)];
  return v === undefined ? 100 : v * MM;
}
