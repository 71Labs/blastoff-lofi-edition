/**
 * The open world on foot: your body on chapter 1's world, stepped at the campaign's 60 Hz by
 * game-core's campaign sim (campaign.stepWorld: on foot, ladders, ledges, mantles, ziplines, jump
 * pads, lifts), outside React. No three.js.
 *
 * - The walker holds a campaign.CampaignWorldState (createWorldState) and steps it with
 *   stepWorld, one tick at a time, from a fixed-step accumulator: a frame adds its time (capped at
 *   MAX_FRAME_SECONDS, so a long stall doesn't fast-forward) and runs every whole tick it holds
 *   (at most MAX_TICKS a frame). `alpha` is how far the frame is into the next tick: draw
 *   `drawn()`, the feet between the last two ticks.
 * - Input: the stick and sprint are set once a frame (`setInput`: world axes, stickMax scale) and
 *   every tick that frame runs uses them. Presses (`jump`, `interact`, `drop`, `attack`, `flask`,
 *   `heavy`, `dodge`, `lock`, `rally`) go to the next tick that runs, once: a frame's first tick
 *   (the sim buffers a jump itself). Interact's held state (`holdInteract`) goes with every tick,
 *   for a held interaction (a valve, a cache); so does the attack button's (`holdAttack`: a tap
 *   is a light, a 380 ms hold a heavy).
 * - Lock-on: `setLock` takes the lock on foe i between ticks (the one in the middle of the view,
 *   combat-view pickLockTarget; or the next one round on a flick, nextLockTarget), logged as a
 *   "lock"; the sim keeps it, faces it and breaks it as its own. A `lock` press is the sim's own
 *   (off when on; on, the nearest engaged foe in front of you).
 * - The drawn feet snap rather than glide where the sim moves you in one tick: a ladder's top-out,
 *   a grab (ladder, ledge), a zipline's start and end, getting into or out of a vehicle, a
 *   teleport (`snaps` counts them).
 * - Vehicles: each one's pose before and after the last tick, drawn between them
 *   (`vehicleDrawn`); `driving` is the one you're in (-1 on foot). At the wheel the stick is the
 *   controls (OpenPlay sends it raw: throttle and steer) and `handbrake` is held with it.
 * - Paused, nothing moves and the input is let go.
 * - `teleport` puts you on the clear spot nearest a point (campaign.clearSpot): a fresh player
 *   there (your health kept), the lifts kept where they are. `fastTravel` goes to a lit beacon
 *   (campaign.fastTravel); `respawn` puts you back at the beacon you rested at last
 *   (campaign.respawnAtBeacon: full health and flasks, the fights you were in reset), logged.
 * - `timeScale` slows the sim and whoever reads it (the hero, the foes): a fall's slow motion.
 * - `load` swaps in another state (a save restored, a restarted chapter).
 * - `log` keeps the sim's recent events, stamped with their tick and a running `seq` (events
 *   logged between ticks, a fast travel's, share a tick with the last ones: read by seq).
 * - Foes: each one's pose before and after the last tick, drawn between them (`foeDrawn`); one
 *   that moved further than FOE_SNAP_METRES in a tick (put home, a rest) snaps.
 * - Hitstop (`holdView`): for a few frames the drawn feet stay where they were drawn (the
 *   interpolation frozen, never the sim, which runs on); `viewHeld` says it's on, so the hero
 *   and the foes hold their poses too.
 * - The story: in a conversation an Interact press advances it (or picks the highlighted
 *   choice), `choiceStep` moves the highlight and `choose` picks a choice at once, for the next
 *   tick (the sim only reads them while one is open). The workbench's `buyUpgrade` and
 *   `equipCosmetic` act between ticks (the game is paused under its sheet), their events logged.
 *   A teleport or a fast travel ends an open conversation first (`endTalk`).
 * - Talking room (`talkGap`): a conversation begun with a crew member nearer than TALK_GAP_NEAR
 *   eases your drawn feet back along the line from them to TALK_GAP_TO over TALK_GAP_SECONDS
 *   (the view only: the sim's body stays where it is), and back as it ends, so the two heads
 *   never nearly touch. It keeps to ground you could walk to (openWorld.clearWalk), else less.
 *
 * Distances in the sim are mm; everything this file hands out is metres.
 */
import { campaign, openWorld } from "@lofi/game-core";

type OpenWorld = campaign.ChapterWorld["world"];
type Chapter = campaign.ChapterWorld;

export const SIM_HZ = campaign.CAMPAIGN_TICK_HZ;
const STEP = 1 / SIM_HZ;
/** A frame counts at most this long (s), and runs at most this many ticks. */
const MAX_FRAME_SECONDS = 0.1;
const MAX_TICKS = 8;
/** How many of the sim's recent events the walker keeps (a barrel chain says a lot in one tick). */
const LOG_SIZE = 160;
const MM = 0.001;

/** The events after which the drawn feet snap to the sim's (it moved you there in one tick). */
const SNAP_EVENTS: ReadonlySet<campaign.WorldEventKind> = new Set(["ladder-grab", "ladder-top", "ladder-bottom", "ledge-grab", "zip-attach", "zip-end", "vehicle-enter", "vehicle-exit"]);
/** Per vehicle in vehPrev / vehCurr: x, y, z (m), heading (steps, unwrapped so it interpolates the short way). */
export const VEHICLE_STRIDE = 4;
const HEADING_STEPS = 4096;
/** Per foe in foePrev / foeCurr: x, y, z (m), yaw (aim steps, 256 a turn, unwrapped). */
export const FOE_STRIDE = 4;
const AIM_STEPS = 256;
/** A foe that moves further than this in one tick (m) snaps rather than glides. */
const FOE_SNAP_METRES = 2;
/** A hitstop holds the view at most this long (s). */
export const MAX_VIEW_HOLD = 0.08;
/** A conversation begun with a crew member nearer than this (m) eases your drawn feet back to TALK_GAP_TO from them, over TALK_GAP_SECONDS. */
export const TALK_GAP_NEAR = 1.6;
export const TALK_GAP_TO = 1.7;
export const TALK_GAP_SECONDS = 0.3;

export interface Feet {
  x: number;
  y: number;
  z: number;
}

/** A foe as drawn: its feet (a drone's centre) in metres and its yaw (radians, a model facing +z: three.js rotation.y). */
export interface FoePose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** A vehicle as drawn: its centre on the ground (or the water) in metres, and its yaw (radians, a model facing +z: three.js rotation.y). */
export interface VehiclePose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface LoggedEvent extends campaign.WorldEvent {
  tick: number;
  /** Counts up by one per event logged, ever. */
  seq: number;
}

/** The fastest (mm/s) a driving trial starts or a boat casts at: getOut's vehicle goes just over it for its tick. */
function outSpeed(chapter: Chapter): number {
  return Math.max(campaign.DRIVE_TRIAL_RULES.startSpeedMilliPerSecond, chapter.fishing?.rules.castSpeedMilliPerSecond ?? 0);
}

export class OpenWalker {
  readonly chapter: Chapter;
  readonly world: OpenWorld;
  readonly rules: OpenWorld["rules"];
  /** The sim's state (swapped by `load`). */
  state: campaign.CampaignWorldState;
  /** Feet before and after the last tick (m). */
  readonly prev: Feet = { x: 0, y: 0, z: 0 };
  readonly curr: Feet = { x: 0, y: 0, z: 0 };
  /** How far into the next tick the frame is (0..1). */
  alpha = 0;
  ticks = 0;
  paused = false;
  /** Ground speed over the last tick (m/s), and its direction (world x, z; 0, 0 when still). */
  speed = 0;
  readonly heading = { x: 0, z: 0 };
  /** Bumped by every teleport (the camera and the hero snap rather than glide). */
  teleports = 0;
  /** Bumped whenever the drawn feet snap (a teleport, a grab, a top-out, a zipline's ends). */
  snaps = 0;
  /** The sim's recent events, oldest first, each with its tick and seq. */
  readonly log: LoggedEvent[] = [];
  /** The last event's seq (0: none yet). */
  seq = 0;
  /** Each lift's car before and after the last tick (mm over its bottom): draw `liftDrawn(i)`. */
  readonly liftPrev: Float64Array;
  readonly liftCurr: Float64Array;
  /** Each vehicle before and after the last tick (VEHICLE_STRIDE per vehicle): draw `vehicleDrawn(i)`. */
  readonly vehPrev: Float64Array;
  readonly vehCurr: Float64Array;
  /** Each foe before and after the last tick (FOE_STRIDE per foe): draw `foeDrawn(i)`. Reallocated when a state with another count is loaded. */
  foePrev: Float64Array;
  foeCurr: Float64Array;
  /** Seconds the view is still held (a hitstop): the drawn feet stay put, the sim runs on. */
  viewHold = 0;
  /** The sim's pace (1: real time): a fall's slow motion. The hero and the foes scale their clocks by it too. */
  timeScale = 1;
  /** Where a conversation up close draws you, past the sim's feet (m): added to `drawn()`. */
  readonly talkGap: Feet = { x: 0, y: 0, z: 0 };
  /** The gap the conversation wants (m), how far it's eased in (0..1), and the talk point it was taken for (-1 none). */
  private readonly gapWant: Feet = { x: 0, y: 0, z: 0 };
  private gapIn = 0;
  private gapNpc = -1;

  private acc = 0;
  private readonly heldFeet: Feet = { x: 0, y: 0, z: 0 };
  private dx = 0;
  private dz = 0;
  private sprint = false;
  private handbrake = false;
  private interactHeld = false;
  private attackHeld = false;
  private presses = { jump: false, interact: false, drop: false, attack: false, flask: false, heavy: false, dodge: false, lock: false, skill: false, out: false };
  /** A conversation's choice picked (its place among those offered, -1 none) and the highlight's step (-1, 0, +1), for the next tick. */
  private pick = -1;
  private step1 = 0;
  private readonly input: campaign.WorldInput = { moveX: 0, moveZ: 0, sprint: false, jump: false, interact: false, drop: false, handbrake: false, attack: false, flask: false, heavy: false, dodge: false, skill: false, lock: false, interactHeld: false, attackHeld: false };

  /** You at (x, z) metres on a new game, or `state` (a save restored) as it is. */
  constructor(chapter: Chapter, x: number, z: number, state?: campaign.CampaignWorldState) {
    this.chapter = chapter;
    this.world = chapter.world;
    this.rules = chapter.world.rules;
    this.state = state ?? campaign.createWorldState(chapter, { x: Math.round(x / MM), z: Math.round(z / MM) });
    this.liftPrev = new Float64Array(this.state.lifts.length);
    this.liftCurr = new Float64Array(this.state.lifts.length);
    this.vehPrev = new Float64Array(this.state.vehicles.length * VEHICLE_STRIDE);
    this.vehCurr = new Float64Array(this.state.vehicles.length * VEHICLE_STRIDE);
    this.foePrev = new Float64Array(this.state.foes.length * FOE_STRIDE);
    this.foeCurr = new Float64Array(this.state.foes.length * FOE_STRIDE);
    this.settle();
  }

  /** Whether a hitstop holds the view now. */
  get viewHeld(): boolean {
    return this.viewHold > 0;
  }

  /** A hitstop: the drawn feet (and whoever reads viewHeld) hold for `seconds` (at most MAX_VIEW_HOLD); the sim runs on. */
  holdView(seconds: number): void {
    if (this.paused || seconds <= 0) return;
    if (this.viewHold <= 0) this.drawnLive(this.heldFeet);
    this.viewHold = Math.max(this.viewHold, Math.min(MAX_VIEW_HOLD, seconds));
  }

  /** The player's body (mm). */
  get body(): openWorld.Body {
    return this.state.player.body;
  }

  /** The player's traversal mode (ground, air, swim, lift, ladder, ledge, mantle, zipline, drive). */
  get mode(): campaign.PlayerMode {
    return this.state.player.mode;
  }

  /** The vehicle you're driving (an index into state.vehicles), or -1 on foot. */
  get driving(): number {
    const d = this.state.player.modeData;
    return d.kind === "drive" ? d.vehicle : -1;
  }

  /**
   * This frame's stick (-stickMax..stickMax) and sprint: on foot world axes; at the wheel the
   * controls (dx the steer, + right; dz the throttle, + forward), sprint the boost and
   * `handbrake` held.
   */
  setInput(dx: number, dz: number, sprint: boolean, handbrake = false): void {
    const max = this.rules.stickMax;
    this.dx = Math.max(-max, Math.min(max, Math.round(dx))) + 0;
    this.dz = Math.max(-max, Math.min(max, Math.round(dz))) + 0;
    this.sprint = sprint;
    this.handbrake = handbrake;
  }

  /** A jump press, for the next tick (the sim holds it a few ticks for the feet). */
  jump(): void {
    if (!this.paused) this.presses.jump = true;
  }

  /** An interact press (ladders, ziplines, lifts, a ledge in front of you), for the next tick. */
  interact(): void {
    if (!this.paused) this.presses.interact = true;
  }

  /**
   * Out of the vehicle you drive on the next tick, even in a driving trial's start ring or over a
   * shoal (where the sim's Interact starts the trial or casts): Interact held EXIT_HOLD_SECONDS.
   * The sim has no input of its own for it, so for that tick the vehicle reads as moving just
   * faster than a start or a cast allows (its speed put back, or to 0 once you're out: parked).
   */
  getOut(): void {
    if (!this.paused && this.driving >= 0) this.presses.out = true;
  }

  /** A drop press (let go, or hang from the edge you stand by), for the next tick. */
  drop(): void {
    if (!this.paused) this.presses.drop = true;
  }

  /** A strike with the staff (on your feet), for the next tick. */
  attack(): void {
    if (!this.paused) this.presses.attack = true;
  }

  /** A flask, for the next tick. */
  flask(): void {
    if (!this.paused) this.presses.flask = true;
  }

  /** A heavy strike (the plasma), for the next tick. */
  heavy(): void {
    if (!this.paused) this.presses.heavy = true;
  }

  /** A dodge (along the stick, back without it), for the next tick. */
  dodge(): void {
    if (!this.paused) this.presses.dodge = true;
  }

  /** A lock-on press (on, or off when locked), for the next tick. */
  lock(): void {
    if (!this.paused) this.presses.lock = true;
  }

  /** Rally (take less damage for a moment), for the next tick. */
  rally(): void {
    if (!this.paused) this.presses.skill = true;
  }

  /** In a conversation: picks the offered choice at place `i` (0-based) on the next tick. */
  choose(i: number): void {
    if (!this.paused && Number.isInteger(i) && i >= 0) this.pick = i;
  }

  /** In a conversation: moves the highlighted choice up (-1) or down (+1) on the next tick. */
  choiceStep(dir: number): void {
    if (!this.paused && dir !== 0) this.step1 = Math.sign(dir);
  }

  /**
   * The workbench: buys the next tier of an upgrade (campaign.buyUpgrade, between ticks), its
   * events ("item", "upgrade") logged. False when it can't (the top, locked, short of scrap).
   */
  buyUpgrade(id: campaign.UpgradeId): boolean {
    const story = this.chapter.story;
    if (!story) return false;
    this.state.events = [];
    const ok = campaign.buyUpgrade(story.upgrades, this.state, id, campaign.combatCtxOf(this.chapter).rules);
    this.logEvents();
    this.state.events = [];
    return ok;
  }

  /** The workbench: equips an owned staff skin (campaign.equipCosmetic, between ticks), its "cosmetic-equip" logged. */
  equipCosmetic(id: string): boolean {
    this.state.events = [];
    const ok = campaign.equipCosmetic(this.state, id);
    this.logEvents();
    this.state.events = [];
    return ok;
  }

  /** Whether Interact is held now (a held interaction goes on while it is). */
  holdInteract(held: boolean): void {
    this.interactHeld = held && !this.paused;
  }

  /** Whether the attack button is held now (held 380 ms from its press: a heavy; let go sooner: a light). */
  holdAttack(held: boolean): void {
    this.attackHeld = held && !this.paused;
  }

  /**
   * Locks on to foe `i`, or hands the lock to it (between ticks; the sim keeps it, faces it and
   * breaks it as its own). Logged as a "lock"; false when `i` isn't a live foe, is already the
   * one, or you're dead.
   */
  setLock(i: number): boolean {
    const p = this.state.player;
    const f = this.state.foes[i];
    if (!f || f.mode === "dead" || f.hp <= 0 || p.lock === i || p.dead || this.paused) return false;
    p.lock = i;
    this.seq += 1;
    this.log.push({ kind: "lock", index: i, id: f.id, tick: this.state.tick, seq: this.seq });
    if (this.log.length > LOG_SIZE) this.log.splice(0, this.log.length - LOG_SIZE);
    return true;
  }

  /** Lets go of the stick, sprint, Interact and any press not yet sent. */
  release(): void {
    this.dx = 0;
    this.dz = 0;
    this.sprint = false;
    this.handbrake = false;
    this.interactHeld = false;
    this.attackHeld = false;
    this.presses.jump = false;
    this.presses.interact = false;
    this.presses.drop = false;
    this.presses.attack = false;
    this.presses.flask = false;
    this.presses.heavy = false;
    this.presses.dodge = false;
    this.presses.lock = false;
    this.presses.skill = false;
    this.presses.out = false;
    this.pick = -1;
    this.step1 = 0;
  }

  /** Runs the ticks `dt` seconds hold (capped; slowed by timeScale); returns how many ran. */
  advance(dt: number): number {
    if (this.paused) {
      this.release();
      return 0;
    }
    const frame = Math.max(0, Math.min(MAX_FRAME_SECONDS, Number.isFinite(dt) ? dt : 0));
    if (this.viewHold > 0) this.viewHold = Math.max(0, this.viewHold - frame);
    this.acc += frame * Math.max(0, Math.min(1, this.timeScale));
    let ran = 0;
    while (this.acc >= STEP && ran < MAX_TICKS) {
      this.step();
      this.acc -= STEP;
      ran += 1;
    }
    if (ran === MAX_TICKS) this.acc = Math.min(this.acc, STEP);
    this.alpha = Math.min(1, this.acc / STEP);
    this.stepTalkGap(frame);
    return ran;
  }

  /**
   * Talking room: a conversation with a crew member (a body) begun nearer than TALK_GAP_NEAR
   * takes a gap once (back along the line from them to TALK_GAP_TO, as far as you could walk
   * there), eased in over TALK_GAP_SECONDS; with no conversation it eases back out.
   */
  private stepTalkGap(frame: number): void {
    const d = this.state.dialogue;
    const npc = d && d.npc >= 0 ? this.chapter.story?.npcs[d.npc] : undefined;
    const at = d && npc?.body ? this.state.story.npcs[d.npc] : undefined;
    const talking = at !== undefined && at.spot >= 0 && this.driving < 0;
    if (talking && this.gapNpc !== d!.npc) {
      this.gapNpc = d!.npc;
      this.takeGap(at.x, at.z);
    }
    const want = talking ? 1 : 0;
    const rate = frame / TALK_GAP_SECONDS;
    this.gapIn = want > this.gapIn ? Math.min(want, this.gapIn + rate) : Math.max(want, this.gapIn - rate);
    if (this.gapIn === 0 && !talking) this.gapNpc = -1;
    const k = this.gapIn * this.gapIn * (3 - 2 * this.gapIn);
    this.talkGap.x = this.gapWant.x * k + 0;
    this.talkGap.y = this.gapWant.y * k + 0;
    this.talkGap.z = this.gapWant.z * k + 0;
  }

  /** The gap from a talk point at (x, z) mm: none past TALK_GAP_NEAR; else back to TALK_GAP_TO, or as near it as you could walk. */
  private takeGap(x: number, z: number): void {
    const b = this.body;
    this.gapWant.x = this.gapWant.y = this.gapWant.z = 0;
    let dx = b.x - x;
    let dz = b.z - z;
    const d = Math.hypot(dx, dz);
    if (d >= TALK_GAP_NEAR / MM || this.mode !== "ground") return;
    if (d < 1) {
      // Right on top of them: back the way you face from.
      const a = (b.yaw / 256) * Math.PI * 2;
      dx = -Math.sin(a);
      dz = -Math.cos(a);
    } else {
      dx /= d;
      dz /= d;
    }
    const from = openWorld.standY(this.world, b.x, b.z);
    for (const share of [1, 0.5]) {
      const back = (TALK_GAP_TO / MM - d) * share;
      const tx = Math.round(b.x + dx * back);
      const tz = Math.round(b.z + dz * back);
      if (!openWorld.clearWalk(this.world, b.x, b.z, tx, tz)) continue;
      this.gapWant.x = (tx - b.x) * MM;
      this.gapWant.z = (tz - b.z) * MM;
      this.gapWant.y = (openWorld.standY(this.world, tx, tz) - from) * MM;
      return;
    }
  }

  /** One tick: the frame's stick and sprint, and any presses waiting (sent once). */
  step(): void {
    const b = this.body;
    const x0 = b.x;
    const z0 = b.z;
    const input = this.input;
    input.moveX = this.dx;
    input.moveZ = this.dz;
    input.sprint = this.sprint;
    input.jump = this.presses.jump;
    input.interact = this.presses.interact;
    input.drop = this.presses.drop;
    input.handbrake = this.handbrake;
    input.attack = this.presses.attack;
    input.flask = this.presses.flask;
    input.heavy = this.presses.heavy;
    input.dodge = this.presses.dodge;
    input.lock = this.presses.lock;
    input.skill = this.presses.skill;
    input.interactHeld = this.interactHeld || this.presses.interact;
    input.attackHeld = this.attackHeld;
    if (this.pick >= 0) input.choose = this.pick;
    else delete input.choose;
    if (this.step1 !== 0) input.choiceStep = this.step1;
    else delete input.choiceStep;
    this.pick = -1;
    this.step1 = 0;
    this.presses.jump = false;
    this.presses.interact = false;
    this.presses.drop = false;
    this.presses.attack = false;
    this.presses.flask = false;
    this.presses.heavy = false;
    this.presses.dodge = false;
    this.presses.lock = false;
    this.presses.skill = false;
    // Getting out (getOut): Interact, with the vehicle too quick for a start ring or a cast this tick.
    const out = this.presses.out ? this.driving : -1;
    this.presses.out = false;
    const car = out >= 0 ? this.state.vehicles[out] : undefined;
    const speed = car ? car.speed : 0;
    if (car) {
      input.interact = true;
      car.speed = (speed < 0 ? -1 : 1) * (outSpeed(this.chapter) + 1);
    }
    campaign.stepWorld(this.chapter, this.state, input);
    if (car) car.speed = this.driving === out ? speed : 0;
    this.ticks += 1;
    const snap = this.logEvents();
    for (let i = 0; i < this.liftCurr.length; i += 1) {
      this.liftPrev[i] = this.liftCurr[i]!;
      this.liftCurr[i] = this.state.lifts[i]!.pos;
    }
    this.stepVehicles();
    this.stepFoes();
    const body = this.body;
    const mx = (body.x - x0) * MM;
    const mz = (body.z - z0) * MM;
    const d = Math.hypot(mx, mz);
    this.speed = d * SIM_HZ;
    this.heading.x = d > 0 ? mx / d : 0;
    this.heading.z = d > 0 ? mz / d : 0;
    this.prev.x = this.curr.x;
    this.prev.y = this.curr.y;
    this.prev.z = this.curr.z;
    this.curr.x = body.x * MM;
    this.curr.y = body.y * MM;
    this.curr.z = body.z * MM;
    if (snap) {
      this.prev.x = this.curr.x;
      this.prev.y = this.curr.y;
      this.prev.z = this.curr.z;
      this.snaps += 1;
    }
  }

  /** Logs the state's events (stamped with the tick and a seq); true when one snaps the drawn feet. */
  private logEvents(): boolean {
    let snap = false;
    for (const e of this.state.events) {
      this.seq += 1;
      this.log.push({ ...e, tick: this.state.tick, seq: this.seq });
      if (SNAP_EVENTS.has(e.kind)) snap = true;
    }
    if (this.log.length > LOG_SIZE) this.log.splice(0, this.log.length - LOG_SIZE);
    return snap;
  }

  /** The feet as drawn this frame: between the last two ticks (where they were while a hitstop holds the view), and any talking room (`talkGap`). */
  drawn(out: Feet): Feet {
    if (this.viewHold > 0) {
      out.x = this.heldFeet.x;
      out.y = this.heldFeet.y;
      out.z = this.heldFeet.z;
    } else this.drawnLive(out);
    out.x += this.talkGap.x;
    out.y += this.talkGap.y;
    out.z += this.talkGap.z;
    return out;
  }

  private drawnLive(out: Feet): Feet {
    const a = this.alpha;
    out.x = this.prev.x + (this.curr.x - this.prev.x) * a;
    out.y = this.prev.y + (this.curr.y - this.prev.y) * a;
    out.z = this.prev.z + (this.curr.z - this.prev.z) * a;
    return out;
  }

  /** Vehicle i as drawn this frame: between the last two ticks. */
  vehicleDrawn(i: number, out: VehiclePose): VehiclePose {
    const a = this.alpha;
    const o = i * VEHICLE_STRIDE;
    const p = this.vehPrev;
    const c = this.vehCurr;
    out.x = p[o]! + (c[o]! - p[o]!) * a;
    out.y = p[o + 1]! + (c[o + 1]! - p[o + 1]!) * a;
    out.z = p[o + 2]! + (c[o + 2]! - p[o + 2]!) * a;
    out.yaw = ((p[o + 3]! + (c[o + 3]! - p[o + 3]!) * a) * Math.PI * 2) / HEADING_STEPS;
    return out;
  }

  /** Foe i as drawn this frame: between the last two ticks. */
  foeDrawn(i: number, out: FoePose): FoePose {
    const a = this.alpha;
    const o = i * FOE_STRIDE;
    const p = this.foePrev;
    const c = this.foeCurr;
    if (o + FOE_STRIDE > c.length) {
      const f = this.state.foes[i];
      out.x = (f?.x ?? 0) * MM;
      out.y = (f?.y ?? 0) * MM;
      out.z = (f?.z ?? 0) * MM;
      out.yaw = foeYaw(f?.yaw ?? 0);
      return out;
    }
    out.x = p[o]! + (c[o]! - p[o]!) * a;
    out.y = p[o + 1]! + (c[o + 1]! - p[o + 1]!) * a;
    out.z = p[o + 2]! + (c[o + 2]! - p[o + 2]!) * a;
    out.yaw = foeYaw(p[o + 3]! + (c[o + 3]! - p[o + 3]!) * a);
    return out;
  }

  /** Each foe's pose after this tick (its yaw unwrapped next to the last; a jump snaps). */
  private stepFoes(): void {
    const fs = this.state.foes;
    if (this.foeCurr.length !== fs.length * FOE_STRIDE) {
      this.settleFoes();
      return;
    }
    for (let i = 0; i < fs.length; i += 1) {
      const f = fs[i]!;
      const o = i * FOE_STRIDE;
      const x = f.x * MM;
      const y = f.y * MM;
      const z = f.z * MM;
      const c = this.foeCurr;
      const jump = Math.abs(x - c[o]!) > FOE_SNAP_METRES || Math.abs(y - c[o + 1]!) > FOE_SNAP_METRES * 2 || Math.abs(z - c[o + 2]!) > FOE_SNAP_METRES;
      for (let k = 0; k < FOE_STRIDE; k += 1) this.foePrev[o + k] = c[o + k]!;
      c[o] = x;
      c[o + 1] = y;
      c[o + 2] = z;
      c[o + 3] = unwrapNear(c[o + 3]!, f.yaw, AIM_STEPS);
      if (jump) for (let k = 0; k < FOE_STRIDE; k += 1) this.foePrev[o + k] = c[o + k]!;
    }
  }

  /** Every foe drawn where it is (a load, a teleport, a count that changed). */
  private settleFoes(): void {
    const fs = this.state.foes;
    if (this.foeCurr.length !== fs.length * FOE_STRIDE) {
      this.foePrev = new Float64Array(fs.length * FOE_STRIDE);
      this.foeCurr = new Float64Array(fs.length * FOE_STRIDE);
    }
    for (let i = 0; i < fs.length; i += 1) {
      const f = fs[i]!;
      const o = i * FOE_STRIDE;
      this.foeCurr[o] = this.foePrev[o] = f.x * MM;
      this.foeCurr[o + 1] = this.foePrev[o + 1] = f.y * MM;
      this.foeCurr[o + 2] = this.foePrev[o + 2] = f.z * MM;
      this.foeCurr[o + 3] = this.foePrev[o + 3] = unwrapNear(this.foeCurr[o + 3]!, f.yaw, AIM_STEPS);
    }
  }

  /** Each vehicle's pose after this tick (its heading unwrapped next to the last). */
  private stepVehicles(): void {
    const vs = this.state.vehicles;
    for (let i = 0; i < vs.length; i += 1) {
      const v = vs[i]!;
      const o = i * VEHICLE_STRIDE;
      for (let k = 0; k < VEHICLE_STRIDE; k += 1) this.vehPrev[o + k] = this.vehCurr[o + k]!;
      this.vehCurr[o] = v.x * MM;
      this.vehCurr[o + 1] = v.y * MM;
      this.vehCurr[o + 2] = v.z * MM;
      const last = this.vehPrev[o + 3]!;
      let d = (v.heading - last) % HEADING_STEPS;
      if (d > HEADING_STEPS / 2) d -= HEADING_STEPS;
      if (d < -HEADING_STEPS / 2) d += HEADING_STEPS;
      this.vehCurr[o + 3] = last + d;
    }
  }

  /** Lift i's car as drawn this frame (mm over its bottom): between the last two ticks. */
  liftDrawn(i: number): number {
    const a = this.liftPrev[i] ?? 0;
    return a + ((this.liftCurr[i] ?? 0) - a) * this.alpha;
  }

  /** Puts you on the clear spot nearest (x, z) metres (or there, if none is near): a fresh player, the lifts where they are; a conversation ends. */
  teleport(x: number, z: number): void {
    this.endTalk();
    const want = { x: Math.round(x / MM), z: Math.round(z / MM) };
    const spot = campaign.clearSpot(this.world, want.x, want.z) ?? want;
    const fresh = campaign.createWorldState(this.chapter, { x: spot.x, z: spot.z, yaw: this.body.yaw });
    this.leaveVehicle();
    // A fresh player there, with your health and the strike's cooldown.
    fresh.player.hp = this.state.player.hp;
    fresh.player.attackTicks = this.state.player.attackTicks;
    this.state.player = fresh.player;
    this.state.events = [];
    this.state.hold = { target: -1, ticks: 0 };
    // createWorldState set the world's slots from its own (fresh) lifts and objects: put ours back.
    campaign.syncWorld(this.chapter, this.state);
    this.moved();
  }

  /**
   * Fast travel to lit beacon k (campaign.fastTravel: on your feet or swimming, not in a trial).
   * True when it went.
   */
  fastTravel(k: number): boolean {
    this.endTalk();
    this.state.events = [];
    if (!campaign.fastTravel(this.chapter, this.state, k)) return false;
    this.logEvents();
    this.moved();
    return true;
  }

  /**
   * Back where you rest (campaign.respawnAtBeacon: the beacon rested at last, else the chapter's
   * start), on your feet with full health and flasks; the fights you were in are as they were
   * before them. Its "respawn" is logged.
   */
  respawn(): void {
    this.state.events = [];
    campaign.respawnAtBeacon(this.chapter, this.state);
    this.logEvents();
    this.timeScale = 1;
    this.moved();
  }

  /** Ends the open conversation (its lines left unseen), logged: travelling away from it. */
  endTalk(): void {
    const sc = campaign.storyCtxOf(this.chapter);
    if (!this.state.dialogue || !sc) return;
    this.state.events = [];
    campaign.closeDialogue(sc, this.state);
    this.logEvents();
    this.state.events = [];
  }

  /** Swaps in another state (a save restored, the chapter restarted). */
  load(state: campaign.CampaignWorldState): void {
    this.state = state;
    campaign.syncWorld(this.chapter, state);
    this.log.length = 0;
    this.moved();
  }

  /** Out of the vehicle you were driving: it stays where it is, parked. */
  private leaveVehicle(): void {
    const driven = this.driving;
    if (driven < 0) return;
    const v = this.state.vehicles[driven]!;
    v.driven = false;
    v.steer = 0;
    v.speed = 0;
  }

  /** You were put somewhere in one go: nothing held, the drawn feet and the camera snap. */
  private moved(): void {
    this.release();
    this.acc = 0;
    this.alpha = 0;
    this.viewHold = 0;
    this.gapIn = 0;
    this.gapNpc = -1;
    this.talkGap.x = this.talkGap.y = this.talkGap.z = 0;
    this.teleports += 1;
    this.snaps += 1;
    this.settle();
  }

  private settle(): void {
    const b = this.body;
    this.curr.x = this.prev.x = b.x * MM;
    this.curr.y = this.prev.y = b.y * MM;
    this.curr.z = this.prev.z = b.z * MM;
    this.speed = 0;
    this.heading.x = 0;
    this.heading.z = 0;
    for (let i = 0; i < this.liftCurr.length; i += 1) this.liftCurr[i] = this.liftPrev[i] = this.state.lifts[i]!.pos;
    const vs = this.state.vehicles;
    for (let i = 0; i < vs.length; i += 1) {
      const v = vs[i]!;
      const o = i * VEHICLE_STRIDE;
      this.vehCurr[o] = this.vehPrev[o] = v.x * MM;
      this.vehCurr[o + 1] = this.vehPrev[o + 1] = v.y * MM;
      this.vehCurr[o + 2] = this.vehPrev[o + 2] = v.z * MM;
      // Keep the unwrapped heading near what it was (a teleport doesn't move the vehicles).
      const last = this.vehCurr[o + 3]!;
      let d = (v.heading - last) % HEADING_STEPS;
      if (d > HEADING_STEPS / 2) d -= HEADING_STEPS;
      if (d < -HEADING_STEPS / 2) d += HEADING_STEPS;
      this.vehCurr[o + 3] = this.vehPrev[o + 3] = last + d;
    }
    this.settleFoes();
  }
}

/** `value` (mod `turn`) unwrapped to lie within half a turn of `near`. */
function unwrapNear(near: number, value: number, turn: number): number {
  let d = (value - near) % turn;
  if (d > turn / 2) d -= turn;
  if (d < -turn / 2) d += turn;
  return near + d;
}

/** A foe's yaw (aim steps, 256 a turn, fractional when drawn between ticks) as three.js rotation.y for a model facing +z (traversal-view facingOf's convention). */
export function foeYaw(steps: number): number {
  // Aim step s points along (sin, cos) of s/256 of a turn (game-core's AIM_VECTORS).
  return (steps * Math.PI * 2) / AIM_STEPS;
}


/** The stick in world axes (stickMax scale) for a camera-relative stick (right, forward; -1..1) and the view's yaw (input/mapping.ts convention). */
export function worldStick(right: number, forward: number, yaw: number, stickMax: number): { dx: number; dz: number } {
  const sin = Math.sin(yaw);
  const cos = Math.cos(yaw);
  const x = -right * cos + forward * sin;
  const z = right * sin + forward * cos;
  const length = Math.hypot(x, z);
  const k = length > 1 ? 1 / length : 1;
  return { dx: Math.round(x * k * stickMax) + 0, dz: Math.round(z * k * stickMax) + 0 };
}

/** The districts in their number-key order (1-8), each with where a teleport there lands (m) and the way it faces (a view yaw). */
export interface TravelSpot {
  id: string;
  name: string;
  x: number;
  z: number;
  /** The view's yaw on arrival (input/mapping.ts convention): toward its beacon, or the rocket. */
  yaw: number;
}

export function travelSpots(chapter: Pick<campaign.ChapterWorld, "districts" | "spawns" | "objects">): TravelSpot[] {
  const rocket = campaign.CH1_ROCKET_AT;
  return chapter.districts.map((d) => {
    // Beside its beacon, facing it (where fast travel lands you), else its middle, facing the rocket.
    const beacon = chapter.objects?.beacons[chapter.spawns.beacons.findIndex((b) => b.district === d.id)];
    const from = beacon?.spot ?? d.centre;
    const to = beacon?.at ?? rocket;
    const [x, z, tx, tz] = [from.x * MM, from.z * MM, to.x * MM, to.z * MM];
    return { id: d.id, name: d.name, x, z, yaw: Math.atan2(tx - x, tz - z) };
  });
}

/** The district (x, z) metres is in, by name, or null in open country. */
export function districtAt(chapter: Pick<campaign.ChapterWorld, "districts">, x: number, z: number): string | null {
  let best: string | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const d of chapter.districts) {
    const dist = Math.hypot(d.centre.x * MM - x, d.centre.z * MM - z);
    if (dist <= d.radius * MM + 15 && dist < bestD) {
      best = d.name;
      bestD = dist;
    }
  }
  return best;
}

/** The travel keys: 1-8 (and the number pad's) as an index into the travel spots, or -1. */
export function travelIndex(code: string): number {
  const match = /^(?:Digit|Numpad)([1-9])$/.exec(code);
  return match ? Number(match[1]) - 1 : -1;
}
