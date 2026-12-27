/**
 * The action camera "director" for the battle scene:
 *
 * - Live framing: follows the player's crew plus any rivals and fuel carriers near it,
 *   pushing in when they bunch up and pulling out (never past the full-arena pose) when
 *   they spread. Every channel is a critically damped spring, so there's no jitter.
 * - Close-ups: key moves (steals, knockdowns, guards, decisive deposits, the player's
 *   commands, pulses) ask for a push-in with a small angle change that holds 1.2-1.7 s. A
 *   priority queue, request expiry and a cooldown keep it from ping-ponging; the player's
 *   team comes first; in a close finish only the decisive moves cut in.
 * - Match beats: an intro sweep from the player's crew to the rival crew during the
 *   countdown, and a slow orbit on the winner's rocket that follows it up during the outro.
 * - `enabled = false` is the fixed wide shot. `gentle` (reduced motion) keeps a slow,
 *   shallow live framing only: no close-ups, sweeps, orbits or angle changes.
 *
 * Pure: no three.js or React, and no allocation after construction (fixed request pool,
 * scratch fields), so it can run every frame on low-tier phones. Unit tested in
 * __tests__/camera-director.test.mts. BattleScene's CameraRig feeds it the drawn actor
 * positions and the battle events, then copies `position` and `target` onto the camera.
 */
import { ARENA_LAYOUT, type NodeId } from "@lofi/game-core";
import type { BattleEvent, CameraPose, LoopStatus, Outcome, Phase, TeamId, ViewInsets, WorldRect, WorldVec3 } from "../contracts";
import { LAUNCH_ACCEL } from "../arena/motion";
import { nodeToWorld, simMetresToWorld } from "../world/coords";

const DEG = Math.PI / 180;

/** Smoothing times in seconds for [look target, distance, angles]. */
export type SmoothTimes = readonly [number, number, number];

export const DIRECTOR_TUNING = {
  /** Closest live-framing distance (metres from the look target). */
  liveMinDistance: 17,
  /** Closest close-up distance (a portrait phone shows about 4 m across at this range). */
  closeMinDistance: 14,
  /**
   * A close-up sits between these fractions of the live distance: always a clear push-in,
   * never a dizzying plunge from the full-arena view.
   */
  closeMaxFraction: 0.8,
  closeMinFraction: 0.3,
  /** Reduced motion: live framing never gets closer than this fraction of the wide distance. */
  gentleMinFraction: 0.72,
  /** Metres past the play region's edge a close view may centre on (see clampToWide). */
  edgeSlack: 5,
  /** Air around framed actors, metres. */
  liveMargin: 2.4,
  /** Generous: a moving subject lags the camera a little and must stay in frame. */
  closeMargin: 2.4,
  /**
   * Height kept in frame above an actor's feet: actors draw about 2.3 m tall and their
   * portrait badge floats above the head (tuning.ts PORTRAIT_*: about 1.6 m more at live
   * zoom), so a badge never hides under the scoreboard.
   */
  fitHeight: 4,
  /**
   * Rivals this close to the player's crew are framed with it, until they're `rivalLeave`
   * away: the gap keeps a rival at the edge of the range from pumping the zoom.
   */
  rivalRadius: 12,
  rivalLeave: 14,
  /** Carriers (either team) this close are framed too: they're about to score or be robbed. */
  carrierRadius: 13,
  carrierLeave: 16,
  /**
   * A rival further out that the live camera shows half under the HUD (a head behind the
   * scoreboard, feet behind the crew cards) is framed whole if it's within `hudRivalRadius`
   * of the crew, until it's `hudRivalLeave` away.
   */
  hudRivalRadius: 20,
  hudRivalLeave: 23,
  /** Fastest the live framing pushes in, metres per second (it pulls out at once). */
  livePushInRate: 3,
  /** How far the live look target leans from the box centre toward the player's crew (0..1). */
  playerLean: 0.3,
  /**
   * Pitch change at full live zoom and in close-ups: a lower angle shows the characters'
   * faces and helmet fronts instead of the tops of their heads.
   */
  liveZoomPitch: -8 * DEG,
  closePitch: -13 * DEG,
  closeYaw: 14 * DEG,
  /** Moves below this priority never get a close-up (the rival's routine deposits and commands). */
  minPriority: 50,
  /** A kind of move shown this recently isn't shown again (unless decisive): keeps it varied. */
  sameKindGap: 12,
  /**
   * Seconds after a close-up ends before the next may start: a contested battle (pulses,
   * guards, steals every few seconds) still gets a live-framing beat between push-ins, not a
   * close-up every 5 s.
   */
  cooldown: 4,
  /** Seconds between close-up starts, interrupts included. */
  minGap: 3.5,
  /** A move not shown within this long is stale and dropped. */
  requestTtl: 0.9,
  /** A running close-up yields only to a big move (at least `interruptMin`, e.g. the player's steal or knockdown) this many priority points higher... */
  interruptMin: 80,
  interruptMargin: 30,
  /** ...and only once it has played this long. */
  interruptAfter: 0.6,
  /** In the last `tenseSeconds` with scores within `tenseGap` (and in overtime) only decisive moves cut in. */
  tenseSeconds: 12,
  tenseGap: 2,
  /** Distance smoothing is this much quicker when pulling out than when pushing in. */
  pullOutFactor: 0.6,
  /** Lead for moving subjects: velocity smoothing (s), the cap (m), and a per-frame move that counts as a jump, not motion (m). */
  leadSmoothing: 0.25,
  leadMax: 5,
  leadJump: 1.5,
  /** Longest a close-up may spend travelling before its hold starts counting anyway. */
  maxTravel: 0.8,
  /** How long the springs stay quick after a close-up, easing back to live framing. */
  returnSeconds: 1.4,
  /** Intro (INTRO_SECONDS = 3): player crew until `introHold`, rival crew until `introSweepEnd`, then the full arena. */
  introHold: 0.9,
  introSweepEnd: 2.4,
  /**
   * On a wide screen, where across the screen the intro's two-shots sit (a fraction of the
   * half width, toward each crew's own side): beside the countdown card in the middle.
   */
  introWideSpot: 0.45,
  /** Outro: the orbit's length (OUTRO_SECONDS), angular speed and push-in range. */
  outroSeconds: 4.5,
  outroOrbitSpeed: 12 * DEG,
  outroStartDistance: 17,
  outroEndDistance: 12,
  /** Metres the outro pulls out per metre the rocket climbs, so the arena stays below it. */
  outroLiftPullOut: 0.6,
  /**
   * Where the rocket's middle sits on screen in the outro (fractions of the half view, +x
   * right, +y up), clear of the result card in the middle: beside it on a wide screen, below
   * it on a tall one, where the rocket also keeps to `outroPortraitFill` of the screen's
   * height so it fits between the card and the crew cards.
   */
  outroLandscapeSpot: [0.6, 0] as readonly [number, number],
  outroPortraitSpot: [0, -0.34] as readonly [number, number],
  outroPortraitFill: 0.2,
  smooth: {
    live: [0.5, 1.0, 0.8] as SmoothTimes,
    shotIn: [0.28, 0.4, 0.4] as SmoothTimes,
    shotOut: [0.5, 0.65, 0.6] as SmoothTimes,
    gentle: [1.4, 1.8, 1.0] as SmoothTimes,
    intro: [0.42, 0.5, 0.5] as SmoothTimes,
    outro: [0.6, 0.9, 0.9] as SmoothTimes,
  },
};

export type DirectorTuning = typeof DIRECTOR_TUNING;

/* ---------------------------------------------------------------- inputs */

export interface DirectorViewport {
  /** The full-arena pose for this viewport (cameraPose). Live framing never goes wider. */
  wide: CameraPose;
  aspect: number;
  /** HUD reservations the framing keeps actors out of. */
  insets: ViewInsets;
  /** The ground rectangle the wide pose frames (PLAY_REGION). */
  region: WorldRect;
}

export interface DirectorActor {
  /** Drawn feet position, world metres. */
  x: number;
  y: number;
  z: number;
  /** False while not drawn (mid-fall, before the rigs load). */
  visible: boolean;
  carrying: number;
}

export interface DirectorFrame {
  status: LoopStatus;
  /** Loop clock (RenderFrame.time): drives the intro sweep. */
  time: number;
  phase: Phase;
  outcome: Outcome;
  /** Seconds left in the current phase. */
  secondsLeft: number;
  scores: [number, number];
  fuelToWin: number;
  /** Six entries, index = team * 3 + slot. */
  actors: DirectorActor[];
  /** The live launch climb of each team's rocket, metres. */
  rocketLift: [number, number];
}

export function createDirectorFrame(): DirectorFrame {
  return {
    status: "intro",
    time: 0,
    phase: "regulation",
    outcome: "pending",
    secondsLeft: 90,
    scores: [0, 0],
    fuelToWin: 20,
    actors: Array.from({ length: 6 }, () => ({ x: 0, y: 0, z: 0, visible: false, carrying: 0 })),
    rocketLift: [0, 0],
  };
}

export interface RocketSpot {
  x: number;
  y: number;
  z: number;
  height: number;
}

/** Fixed places the director falls back on: each team's base and rocket (world metres). */
export interface DirectorStage {
  bases: [WorldVec3, WorldVec3];
  rockets: [RocketSpot, RocketSpot];
}

export function defaultStage(): DirectorStage {
  const rocket = (team: TeamId): RocketSpot => {
    const r = ARENA_LAYOUT.bases[team].rocket;
    const p = simMetresToWorld(r.x, r.y, r.z);
    return { x: p.x, y: p.y, z: p.z, height: r.height };
  };
  return {
    bases: [nodeToWorld(ARENA_LAYOUT.bases[0].node), nodeToWorld(ARENA_LAYOUT.bases[1].node)],
    rockets: [rocket(0), rocket(1)],
  };
}

/* -------------------------------------------------------------- smoothing */

/**
 * A critically damped spring on one number (exact step, any dt): it settles on a fixed
 * target in about `smoothTime` * 2 seconds without overshooting, and keeps its velocity
 * when the target moves, so retargeting never jerks.
 */
export class Smoothed {
  velocity = 0;

  constructor(public value = 0) {}

  snap(value: number): void {
    this.value = value;
    this.velocity = 0;
  }

  step(target: number, smoothTime: number, dt: number): number {
    if (!(dt > 0)) return this.value;
    const omega = 2 / Math.max(1e-3, smoothTime);
    const decay = Math.exp(-omega * dt);
    const change = this.value - target;
    const temp = (this.velocity + omega * change) * dt;
    this.velocity = (this.velocity - omega * temp) * decay;
    this.value = target + (change + temp) * decay;
    return this.value;
  }
}

/* ------------------------------------------------------------ shot requests */

export type ShotKind = "steal" | "knockdown" | "shield" | "deposit" | "command" | "hit" | "pickup";

export interface ShotRequest {
  kind: ShotKind;
  priority: number;
  /** Actors to frame: bit (team * 3 + slot). */
  mask: number;
  /** Where it happened, framed when none of the actors is drawn. */
  anchorX: number;
  anchorY: number;
  anchorZ: number;
  /** Seconds the close-up holds. */
  duration: number;
  /** May cut in during a close finish. */
  decisive: boolean;
  /** Director clock after which the request is stale. */
  expiresAt: number;
  live: boolean;
}

function emptyRequest(): ShotRequest {
  return { kind: "hit", priority: 0, mask: 0, anchorX: 0, anchorY: 0, anchorZ: 0, duration: 0, decisive: false, expiresAt: 0, live: false };
}

const BASE_PRIORITY: Record<ShotKind, number> = {
  steal: 70,
  knockdown: 65,
  shield: 55,
  command: 45,
  deposit: 40,
  hit: 30,
  pickup: 20,
};

/** Hold per kind, counted from when the camera arrives (at most `maxTravel` later). */
const SHOT_SECONDS: Record<ShotKind, number> = {
  steal: 1.6,
  knockdown: 1.7,
  shield: 1.4,
  command: 1.2,
  deposit: 1.3,
  hit: 1.2,
  pickup: 1.2,
};

/** Bonus for a move the player's team makes or suffers. */
const PLAYER_BONUS = 30;

const bit = (team: TeamId, slot: number): number => 1 << (team * 3 + slot);
const crewMask = (team: TeamId): number => (team === 0 ? 0b000111 : 0b111000);

/**
 * The close-up a battle event asks for, written into `out`; false when the event isn't a
 * key move. `scores` are the totals before the event (for deposit decisiveness).
 */
export function shotForEvent(
  event: BattleEvent,
  playerTeam: TeamId,
  scores: readonly [number, number],
  fuelToWin: number,
  out: ShotRequest,
): boolean {
  let kind: ShotKind;
  let mask = 0;
  let mine = false;
  let decisive = false;
  let anchor: NodeId | null = null;
  switch (event.kind) {
    case "steal":
      kind = "steal";
      mask = bit(event.team, event.slot) | bit(event.from.team, event.from.slot);
      mine = event.team === playerTeam || event.from.team === playerTeam;
      // Cells change hands: always worth showing, even in a close finish.
      decisive = true;
      anchor = event.node;
      break;
    case "knockdown":
      kind = "knockdown";
      mask = bit(event.team, event.slot) | (event.by ? bit(event.by.team, event.by.slot) : 0);
      mine = event.team === playerTeam || event.by?.team === playerTeam;
      anchor = event.from;
      break;
    case "shield":
      kind = "shield";
      mask = bit(event.team, event.slot) | bit(event.guard.team, event.guard.slot) | bit(event.by.team, event.by.slot);
      mine = event.team === playerTeam || event.by.team === playerTeam;
      anchor = event.node;
      break;
    case "deposit": {
      kind = "deposit";
      mask = bit(event.team, event.slot);
      mine = event.team === playerTeam;
      const other = scores[event.team === 0 ? 1 : 0];
      // Ties it, takes the lead, or brings the rocket to the brink.
      decisive = (event.score >= other && event.score - 1 <= other) || event.score >= fuelToWin - 2;
      anchor = event.node;
      break;
    }
    case "command":
      kind = "command";
      mask = crewMask(event.team);
      mine = event.team === playerTeam;
      break;
    case "hit":
      kind = "hit";
      mask = bit(event.team, event.slot) | (event.by ? bit(event.by.team, event.by.slot) : 0);
      mine = event.team === playerTeam || event.by?.team === playerTeam;
      anchor = event.node;
      break;
    case "pickup":
      // A full haul only: single pickups are constant background action.
      if (event.carrying < 3) return false;
      kind = "pickup";
      mask = bit(event.team, event.slot);
      mine = event.team === playerTeam;
      anchor = event.node;
      break;
    default:
      return false;
  }
  out.kind = kind;
  out.mask = mask;
  out.priority = BASE_PRIORITY[kind] + (mine ? PLAYER_BONUS : 0);
  out.duration = SHOT_SECONDS[kind];
  out.decisive = decisive;
  if (anchor !== null) {
    const p = nodeToWorld(anchor, scratchVec);
    out.anchorX = p.x;
    out.anchorY = p.y;
    out.anchorZ = p.z;
  } else {
    out.anchorX = Number.NaN;
    out.anchorY = 0;
    out.anchorZ = Number.NaN;
  }
  return true;
}

const scratchVec: WorldVec3 = { x: 0, y: 0, z: 0 };

/** A close finish: the last seconds with scores within a couple of cells, and all of overtime. */
export function isTense(phase: Phase, secondsLeft: number, scores: readonly [number, number], tuning: DirectorTuning = DIRECTOR_TUNING): boolean {
  if (phase === "finished") return false;
  if (phase === "overtime") return true;
  return secondsLeft <= tuning.tenseSeconds && Math.abs(scores[0] - scores[1]) <= tuning.tenseGap;
}

/* ---------------------------------------------------------------- director */

export type DirectorMode = "wide" | "intro" | "live" | "closeup" | "outro";

const POOL_SIZE = 8;
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const clamp01 = (v: number): number => clamp(v, 0, 1);
const smoothstep = (t: number): number => {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
};

export class CameraDirector {
  /** Off: the fixed wide shot. */
  enabled = true;
  /** Reduced motion: slow, shallow live framing only. */
  gentle = false;
  /**
   * Close-ups on key moves. Off during live play (the chase camera has the screen):
   * no request is queued and a running close-up ends.
   */
  closeups = true;
  playerTeam: TeamId = 0;

  /** Output: camera position and look target (world metres), rewritten by update(). */
  readonly position: WorldVec3 = { x: 0, y: 40, z: 40 };
  readonly target: WorldVec3 = { x: 0, y: 0, z: 0 };

  mode: DirectorMode = "wide";
  /** Close-ups started since construction (tests and debugging). */
  shotsStarted = 0;
  /** The running close-up (valid while mode is "closeup"). */
  readonly shot: ShotRequest = emptyRequest();

  private readonly tuning: DirectorTuning;
  private readonly stage: DirectorStage;
  private hasView = false;
  // Viewport
  private baseYaw = 0;
  private basePitch = 0;
  private wideDistance = 40;
  private readonly wideTarget: WorldVec3 = { x: 0, y: 0, z: 0 };
  private readonly widePosition: WorldVec3 = { x: 0, y: 40, z: 40 };
  private tanV = 0.3;
  private tanH = 0.3;
  private insetTop = 0;
  private insetBottom = 0;
  private insetLeft = 0;
  private insetRight = 0;
  private regionHalfX = 10;
  private regionHalfZ = 20;
  // Springs
  private readonly tx = new Smoothed();
  private readonly ty = new Smoothed();
  private readonly tz = new Smoothed();
  private readonly dist = new Smoothed(40);
  private readonly yaw = new Smoothed();
  private readonly pitch = new Smoothed();
  private primed = false;
  // Timeline
  private clock = 0;
  private lastTime = -1;
  private lastStatus: LoopStatus | null = null;
  private outroStart = -1;
  private shotStart = Number.NEGATIVE_INFINITY;
  private shotEnd = Number.NEGATIVE_INFINITY;
  /** Which way the running close-up swings (+1 / -1), 0 until its first frame. */
  private shotSide = 0;
  /** A close finish, as of the last update. */
  private tense = false;
  /** When the running close-up's hold began (-1 while the camera is still travelling to it). */
  private holdFrom = -1;
  /** Ground distance between the look target and where it's heading, as of the last update. */
  private travelError = 0;
  // Lead (feed-forward) state
  private prevDTx = 0;
  private prevDTz = 0;
  private prevMode: DirectorMode = "wide";
  private readonly velX = new Smoothed();
  private readonly velZ = new Smoothed();
  /** Director clock when each kind of close-up last started. */
  private readonly shownAt: Record<ShotKind, number> = {
    steal: Number.NEGATIVE_INFINITY,
    knockdown: Number.NEGATIVE_INFINITY,
    shield: Number.NEGATIVE_INFINITY,
    command: Number.NEGATIVE_INFINITY,
    deposit: Number.NEGATIVE_INFINITY,
    hit: Number.NEGATIVE_INFINITY,
    pickup: Number.NEGATIVE_INFINITY,
  };
  private scores: [number, number] = [0, 0];
  private fuelToWin = 20;
  private readonly pool: ShotRequest[] = Array.from({ length: POOL_SIZE }, emptyRequest);
  private readonly incoming: ShotRequest = emptyRequest();
  // Desired pose (scratch)
  private dTx = 0;
  private dTy = 0;
  private dTz = 0;
  private dDist = 40;
  private dYaw = 0;
  private dPitch = 0;
  // Live framing (scratch, recomputed every update)
  private liveTx = 0;
  private liveTy = 0;
  private liveTz = 0;
  private liveDist = 40;
  private livePitch = 0;
  /** Which rivals and carriers the live framing includes (hysteresis), index = team * 3 + slot. */
  private readonly framed: boolean[] = [false, false, false, false, false, false];
  /** The rivals among those framed because the camera showed them half under the HUD. */
  private readonly hudFramed: boolean[] = [false, false, false, false, false, false];
  // Box (scratch)
  private minX = 0;
  private maxX = 0;
  private minY = 0;
  private maxY = 0;
  private minZ = 0;
  private maxZ = 0;
  private boxCount = 0;

  constructor(tuning: DirectorTuning = DIRECTOR_TUNING, stage: DirectorStage = defaultStage()) {
    this.tuning = tuning;
    this.stage = stage;
  }

  /** Call on mount and on every resize or orientation change. */
  setViewport(view: DirectorViewport): void {
    const { wide } = view;
    const dx = wide.position[0] - wide.target[0];
    const dy = wide.position[1] - wide.target[1];
    const dz = wide.position[2] - wide.target[2];
    this.wideDistance = Math.max(1, Math.hypot(dx, dy, dz));
    const yaw = Math.atan2(dx, dz);
    // Turning the phone swaps the viewing side: cut to it rather than swinging round the arena.
    if (Math.abs(yaw - this.baseYaw) > 10 * DEG) this.primed = false;
    this.baseYaw = yaw;
    this.basePitch = Math.asin(clamp(dy / this.wideDistance, -1, 1));
    this.wideTarget.x = wide.target[0];
    this.wideTarget.y = wide.target[1];
    this.wideTarget.z = wide.target[2];
    this.widePosition.x = wide.position[0];
    this.widePosition.y = wide.position[1];
    this.widePosition.z = wide.position[2];
    this.tanV = Math.tan((wide.fov * DEG) / 2);
    this.tanH = this.tanV * Math.max(0.1, view.aspect);
    this.insetTop = Math.max(0.05, 1 - 2 * view.insets.top);
    this.insetBottom = Math.max(0.05, 1 - 2 * view.insets.bottom);
    this.insetLeft = Math.max(0.05, 1 - 2 * view.insets.left);
    this.insetRight = Math.max(0.05, 1 - 2 * view.insets.right);
    this.regionHalfX = (view.region.maxX - view.region.minX) / 2;
    this.regionHalfZ = (view.region.maxZ - view.region.minZ) / 2;
    if (!this.hasView) {
      this.hasView = true;
      this.writeWide();
    }
  }

  /** Forget the battle (new battle, remount): the next update snaps instead of gliding. */
  reset(): void {
    this.primed = false;
    this.lastStatus = null;
    this.outroStart = -1;
    this.shotStart = Number.NEGATIVE_INFINITY;
    this.shotEnd = Number.NEGATIVE_INFINITY;
    this.shot.live = false;
    for (const r of this.pool) r.live = false;
    for (const kind of Object.keys(this.shownAt) as ShotKind[]) this.shownAt[kind] = Number.NEGATIVE_INFINITY;
    this.framed.fill(false);
    this.hudFramed.fill(false);
    this.mode = "wide";
  }

  /** Feed every battle event (MatchEvents and loop signals). */
  onEvent(event: BattleEvent): void {
    if (!this.enabled || this.gentle || !this.closeups) return;
    const req = this.incoming;
    if (!shotForEvent(event, this.playerTeam, this.scores, this.fuelToWin, req)) return;
    // Deposits are the steady rhythm of a match: only one that ties it, takes the lead or
    // brings a rocket to the brink is worth a push-in.
    if (req.kind === "deposit" && !req.decisive) return;
    // Routine rival moves stay in the live framing, unless one decides a close finish.
    if (req.priority < this.tuning.minPriority && !(req.decisive && this.tense)) return;
    if (!req.decisive && this.clock - this.shownAt[req.kind] < this.tuning.sameKindGap) return;
    req.expiresAt = this.clock + this.tuning.requestTtl;
    req.live = true;
    // The pool keeps the best requests: a free slot, else replace the weakest if this beats it.
    let slot: ShotRequest | null = null;
    for (const r of this.pool) {
      if (!r.live) {
        slot = r;
        break;
      }
      if (!slot || r.priority < slot.priority) slot = r;
    }
    if (!slot || (slot.live && slot.priority >= req.priority)) return;
    copyRequest(req, slot);
  }

  /** Advance by `dt` seconds; `position` and `target` then hold the camera pose. */
  update(dt: number, frame: DirectorFrame): this {
    const step = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    this.clock += step;
    if (!this.hasView) return this;
    // A new battle restarts the loop clock.
    if (frame.time + 0.25 < this.lastTime) this.reset();
    this.lastTime = frame.time;
    if (frame.status === "outro" && this.lastStatus !== "outro") this.outroStart = this.clock;
    this.lastStatus = frame.status;
    this.fuelToWin = frame.fuelToWin;
    this.tense = isTense(frame.phase, frame.secondsLeft, frame.scores, this.tuning);

    if (!this.enabled) {
      this.mode = "wide";
      this.shot.live = false;
      for (const r of this.pool) r.live = false;
      this.writeWide();
      this.syncSpringsToWide();
      this.scores[0] = frame.scores[0];
      this.scores[1] = frame.scores[1];
      return this;
    }

    const t = this.tuning;
    this.computeLive(frame, step);
    let times: SmoothTimes = this.gentle ? t.smooth.gentle : t.smooth.live;
    this.setDesiredLive();
    const winner: TeamId | null = frame.outcome === "team0" ? 0 : frame.outcome === "team1" ? 1 : null;

    if (this.gentle) {
      this.mode = "live";
      this.shot.live = false;
    } else if (frame.status === "intro") {
      this.mode = "intro";
      times = t.smooth.intro;
      this.desireIntro(frame);
    } else if ((frame.status === "outro" || frame.status === "done") && winner !== null) {
      this.mode = "outro";
      this.shot.live = false;
      times = t.smooth.outro;
      this.desireOutro(frame, winner, times[0]);
    } else if (frame.status === "live") {
      if (!this.closeups) {
        this.shot.live = false;
        for (const r of this.pool) r.live = false;
      }
      this.schedule(frame);
      if (this.shot.live) {
        this.mode = "closeup";
        times = t.smooth.shotIn;
        this.desireCloseup(frame);
      } else {
        this.mode = "live";
        if (this.clock - this.shotEnd < t.returnSeconds) times = t.smooth.shotOut;
      }
    } else {
      this.mode = "live";
      this.shot.live = false;
    }
    this.scores[0] = frame.scores[0];
    this.scores[1] = frame.scores[1];

    // Lead moving subjects so the spring's lag doesn't leave them at the screen edge.
    this.leadMovingTarget(step, times[0]);
    // Travel before pushing in: while the look target still has far to go, stay out far
    // enough to keep the destination on screen (a pan, then a dolly, never a lurch). Not
    // for the match beats: the intro's sweep from crew to crew is the shot.
    if (this.mode !== "outro" && this.mode !== "intro") this.holdOutWhileTravelling();

    if (!this.primed) {
      this.primed = true;
      this.tx.snap(this.dTx);
      this.ty.snap(this.dTy);
      this.tz.snap(this.dTz);
      this.dist.snap(this.dDist);
      this.yaw.snap(this.dYaw);
      this.pitch.snap(this.dPitch);
    } else {
      this.tx.step(this.dTx, times[0], step);
      this.ty.step(this.dTy, times[0], step);
      this.tz.step(this.dTz, times[0], step);
      // Pull out quickly (nothing escapes the frame), push in gently.
      this.dist.step(this.dDist, this.dDist > this.dist.value ? times[1] * this.tuning.pullOutFactor : times[1], step);
      this.yaw.step(this.dYaw, times[2], step);
      this.pitch.step(this.dPitch, times[2], step);
    }
    this.compose();
    return this;
  }

  /**
   * Feed-forward for a moving subject: a critically damped spring trails a target moving
   * at speed v by v * smoothTime, so aim that far ahead. The velocity is the desired
   * target's own (smoothed); jumps (a new shot, a framing change) aren't motion and reset it.
   */
  private leadMovingTarget(dt: number, smoothTime: number): void {
    const t = this.tuning;
    const moving = this.mode === "live" || this.mode === "closeup";
    const dx = this.dTx - this.prevDTx;
    const dz = this.dTz - this.prevDTz;
    this.prevDTx = this.dTx;
    this.prevDTz = this.dTz;
    if (!moving || !(dt > 0) || this.mode !== this.prevMode || Math.hypot(dx, dz) > t.leadJump) {
      this.prevMode = this.mode;
      this.velX.snap(0);
      this.velZ.snap(0);
      return;
    }
    this.velX.step(dx / dt, t.leadSmoothing, dt);
    this.velZ.step(dz / dt, t.leadSmoothing, dt);
    let lx = this.velX.value * smoothTime;
    let lz = this.velZ.value * smoothTime;
    const len = Math.hypot(lx, lz);
    if (len > t.leadMax) {
      lx *= t.leadMax / len;
      lz *= t.leadMax / len;
    }
    this.dTx += lx;
    this.dTz += lz;
  }

  private holdOutWhileTravelling(): void {
    const dx = this.dTx - this.tx.value;
    const dz = this.dTz - this.tz.value;
    this.travelError = Math.hypot(dx, dz);
    const right = Math.abs(dx * Math.cos(this.baseYaw) - dz * Math.sin(this.baseYaw));
    const depth = Math.abs(dx * Math.sin(this.baseYaw) + dz * Math.cos(this.baseYaw));
    const need = Math.max(right / (this.tanH * 0.75), (depth * Math.sin(this.basePitch)) / (this.tanV * 0.75));
    this.dDist = Math.max(this.dDist, Math.min(need, this.wideDistance));
  }

  /** Current distance from the look target (tests). */
  get distance(): number {
    return this.dist.value;
  }

  /** The full-arena distance for this viewport (tests). */
  get fullDistance(): number {
    return this.wideDistance;
  }

  /* ------------------------------------------------------------ internals */

  private writeWide(): void {
    this.position.x = this.widePosition.x;
    this.position.y = this.widePosition.y;
    this.position.z = this.widePosition.z;
    this.target.x = this.wideTarget.x;
    this.target.y = this.wideTarget.y;
    this.target.z = this.wideTarget.z;
  }

  private syncSpringsToWide(): void {
    this.tx.snap(this.wideTarget.x);
    this.ty.snap(this.wideTarget.y);
    this.tz.snap(this.wideTarget.z);
    this.dist.snap(this.wideDistance);
    this.yaw.snap(this.baseYaw);
    this.pitch.snap(this.basePitch);
    this.primed = true;
  }

  private compose(): void {
    const yaw = this.yaw.value;
    const pitch = clamp(this.pitch.value, 12 * DEG, 80 * DEG);
    const d = Math.max(1, this.dist.value);
    const cp = Math.cos(pitch);
    this.target.x = this.tx.value;
    this.target.y = this.ty.value;
    this.target.z = this.tz.value;
    this.position.x = this.target.x + Math.sin(yaw) * cp * d;
    this.position.y = this.target.y + Math.sin(pitch) * d;
    this.position.z = this.target.z + Math.cos(yaw) * cp * d;
  }

  private setDesiredLive(): void {
    this.dTx = this.liveTx;
    this.dTy = this.liveTy;
    this.dTz = this.liveTz;
    this.dDist = this.liveDist;
    this.dYaw = this.baseYaw;
    this.dPitch = this.livePitch;
  }

  private boxReset(): void {
    this.minX = Number.POSITIVE_INFINITY;
    this.maxX = Number.NEGATIVE_INFINITY;
    this.minY = Number.POSITIVE_INFINITY;
    this.maxY = Number.NEGATIVE_INFINITY;
    this.minZ = Number.POSITIVE_INFINITY;
    this.maxZ = Number.NEGATIVE_INFINITY;
    this.boxCount = 0;
  }

  private boxAdd(x: number, y: number, z: number): void {
    if (x < this.minX) this.minX = x;
    if (x > this.maxX) this.maxX = x;
    if (y < this.minY) this.minY = y;
    if (y > this.maxY) this.maxY = y;
    if (z < this.minZ) this.minZ = z;
    if (z > this.maxZ) this.maxZ = z;
    this.boxCount += 1;
  }

  /** Adds every drawn actor in `mask`; returns how many. */
  private boxAddMask(frame: DirectorFrame, mask: number): number {
    let n = 0;
    for (let i = 0; i < 6; i += 1) {
      if (!(mask & (1 << i))) continue;
      const a = frame.actors[i];
      if (!a || !a.visible) continue;
      this.boxAdd(a.x, a.y, a.z);
      n += 1;
    }
    return n;
  }

  /** Grows the box by `margin` on the ground and adds head room on top. */
  private boxPad(margin: number): void {
    this.minX -= margin;
    this.maxX += margin;
    this.minZ -= margin;
    this.maxZ += margin;
    this.maxY += this.tuning.fitHeight;
  }

  /**
   * Closest distance along (yaw, pitch) from the look target (tx, ty, tz) at which the
   * current box (floor to head height) fits inside the viewport minus the HUD insets.
   * Same closed form as world/coords fitDistance, without allocating.
   */
  private fitBox(yaw: number, pitch: number, tx: number, ty: number, tz: number): number {
    const cp = Math.cos(pitch);
    // Forward (camera -> target) and its right/up basis.
    const fx = -Math.sin(yaw) * cp;
    const fy = -Math.sin(pitch);
    const fz = -Math.cos(yaw) * cp;
    const rl = Math.hypot(fz, fx) || 1;
    const rx = -fz / rl;
    const rz = fx / rl;
    const ux = -rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy;
    let distance = 0;
    for (let c = 0; c < 8; c += 1) {
      const ax = (c & 1 ? this.maxX : this.minX) - tx;
      const ay = (c & 2 ? this.maxY : this.minY) - ty;
      const az = (c & 4 ? this.maxZ : this.minZ) - tz;
      const ar = ax * rx + az * rz;
      const au = ax * ux + ay * uy + az * uz;
      const af = ax * fx + ay * fy + az * fz;
      const horizontal = ar >= 0 ? ar / (this.insetRight * this.tanH) : -ar / (this.insetLeft * this.tanH);
      const vertical = au >= 0 ? au / (this.insetTop * this.tanV) : -au / (this.insetBottom * this.tanV);
      const need = Math.max(horizontal - af, vertical - af);
      if (need > distance) distance = need;
    }
    return distance;
  }

  /**
   * Keeps a zoomed view from drifting off the arena: at distance fraction s of the wide
   * distance the look target may stray (1 - s) of the play region's half extent, plus the
   * edge slack, from the wide target. The slack lets actors at the rails sit mid-screen
   * when close; at s = 1 the room is zero, so the widest view is exactly the wide pose.
   */
  private clampToWide(s: number): void {
    const room = clamp01(1 - s);
    const hx = (this.regionHalfX + this.tuning.edgeSlack) * room;
    const hz = (this.regionHalfZ + this.tuning.edgeSlack) * room;
    this.dTx = clamp(this.dTx, this.wideTarget.x - hx, this.wideTarget.x + hx);
    this.dTz = clamp(this.dTz, this.wideTarget.z - hz, this.wideTarget.z + hz);
  }

  /** Live framing for this frame into live* fields. */
  private computeLive(frame: DirectorFrame, dt: number): void {
    const t = this.tuning;
    const team = this.playerTeam;
    const tense = isTense(frame.phase, frame.secondsLeft, frame.scores, t);
    // The player's crew centroid.
    let cx = 0;
    let cz = 0;
    let n = 0;
    this.boxReset();
    for (let i = team * 3; i < team * 3 + 3; i += 1) {
      const a = frame.actors[i];
      if (!a || !a.visible) continue;
      cx += a.x;
      cz += a.z;
      n += 1;
      this.boxAdd(a.x, a.y, a.z);
    }
    if (n === 0) {
      const base = this.stage.bases[team];
      cx = base.x;
      cz = base.z;
      this.boxAdd(base.x - 2, base.y, base.z - 2);
      this.boxAdd(base.x + 2, base.y, base.z + 2);
    } else {
      cx /= n;
      cz /= n;
    }
    // Rivals near the crew, carriers a little further out (any distance in a close finish),
    // and rivals the live camera cuts with the HUD. One already framed stays until it's
    // clearly gone, so the zoom doesn't pump.
    const looking = this.mode === "live";
    for (let i = 0; i < 6; i += 1) {
      const a = frame.actors[i];
      const own = i >= team * 3 && i < team * 3 + 3;
      if (own || !a || !a.visible) {
        this.framed[i] = false;
        this.hudFramed[i] = false;
        continue;
      }
      const near = this.nearestCrewDistance2(frame, a.x, a.z, cx, cz, n);
      const rivalR = this.framed[i] ? t.rivalLeave : t.rivalRadius;
      const carrierR = this.framed[i] ? t.carrierLeave : t.carrierRadius;
      const hudR = this.hudFramed[i] ? t.hudRivalLeave : t.hudRivalRadius;
      const hud = near <= hudR * hudR && (this.hudFramed[i] || (looking && this.halfUnderHud(a.x, a.y, a.z)));
      const framed = near <= rivalR * rivalR || (a.carrying > 0 && (tense || near <= carrierR * carrierR)) || hud;
      this.framed[i] = framed;
      this.hudFramed[i] = hud;
      if (framed) this.boxAdd(a.x, a.y, a.z);
    }
    const bx = (this.minX + this.maxX) / 2;
    const bz = (this.minZ + this.maxZ) / 2;
    this.boxPad(t.liveMargin);

    const minDist = Math.min(
      this.wideDistance,
      this.gentle ? Math.max(t.liveMinDistance, this.wideDistance * t.gentleMinFraction) : t.liveMinDistance,
    );
    const lean = n > 0 ? t.playerLean : 0;
    this.dTx = bx + (cx - bx) * lean;
    this.dTz = bz + (cz - bz) * lean;
    let d = clamp(this.fitBox(this.baseYaw, this.basePitch, this.dTx, this.minY, this.dTz), minDist, this.wideDistance);
    // Pull out at once (nothing escapes the frame) but push in slowly: a crew that bunches
    // and spreads every few seconds mustn't dolly the camera in and out with it.
    if (this.primed) d = Math.max(d, Math.min(this.liveDist, this.wideDistance) - t.livePushInRate * dt);
    let s = d / this.wideDistance;
    this.clampToWide(s);
    // The look target eases from the actors' feet to the wide target's height as the view
    // widens, and the clamp can move it off-centre: refit around where it ends up.
    let ty = this.minY + (this.wideTarget.y - this.minY) * s;
    d = clamp(Math.max(d, this.fitBox(this.baseYaw, this.basePitch, this.dTx, ty, this.dTz)), minDist, this.wideDistance);
    s = d / this.wideDistance;
    this.clampToWide(s);
    ty = this.minY + (this.wideTarget.y - this.minY) * s;
    const zoom = this.wideDistance > minDist ? 1 - (d - minDist) / (this.wideDistance - minDist) : 0;
    this.liveTx = this.dTx;
    this.liveTz = this.dTz;
    this.liveTy = ty;
    this.liveDist = d;
    this.livePitch = this.basePitch + (this.gentle ? 0 : t.liveZoomPitch * clamp01(zoom));
  }

  /**
   * True when an actor standing at (x, y, z) is drawn partly under the HUD by the current
   * camera: its head behind the header while its feet are on screen, or its feet behind
   * the footer while its head is.
   */
  private halfUnderHud(x: number, y: number, z: number): boolean {
    const px = this.position.x;
    const py = this.position.y;
    const pz = this.position.z;
    let fx = this.target.x - px;
    let fy = this.target.y - py;
    let fz = this.target.z - pz;
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl;
    fy /= fl;
    fz /= fl;
    const rl = Math.hypot(fz, fx) || 1;
    const rx = -fz / rl;
    const rz = fx / rl;
    const ux = -rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy;
    const ax = x - px;
    const ay = y - py;
    const az = z - pz;
    const depth = ax * fx + ay * fy + az * fz;
    if (depth <= 0 || Math.abs(ax * rx + az * rz) > depth * this.tanH) return false;
    // Screen heights, -1 (bottom edge) to 1 (top edge).
    const up = ax * ux + ay * uy + az * uz;
    const feet = up / (depth * this.tanV);
    const head = (up + this.tuning.fitHeight * uy) / ((depth + this.tuning.fitHeight * fy) * this.tanV);
    return (head > this.insetTop && feet < 1) || (feet < -this.insetBottom && head > -1);
  }

  private nearestCrewDistance2(frame: DirectorFrame, x: number, z: number, cx: number, cz: number, n: number): number {
    if (n === 0) return (x - cx) * (x - cx) + (z - cz) * (z - cz);
    let best = Number.POSITIVE_INFINITY;
    const team = this.playerTeam;
    for (let i = team * 3; i < team * 3 + 3; i += 1) {
      const a = frame.actors[i];
      if (!a || !a.visible) continue;
      const d2 = (a.x - x) * (a.x - x) + (a.z - z) * (a.z - z);
      if (d2 < best) best = d2;
    }
    return best;
  }

  /**
   * Frames the current box close, at a small angle, no further out than `maxDist`: close-ups
   * and the intro. `keepOnArena` holds the look target over the arena (see clampToWide).
   */
  private desireClose(yawOffset: number, pitchOffset: number, margin: number, minDist: number, maxDist: number, keepOnArena = true): void {
    const t = this.tuning;
    this.boxPad(margin);
    this.dTx = (this.minX + this.maxX) / 2;
    this.dTz = (this.minZ + this.maxZ) / 2;
    this.dTy = this.minY + 1.1;
    this.dYaw = this.baseYaw + yawOffset;
    this.dPitch = this.basePitch + pitchOffset;
    const lo = Math.max(minDist, this.liveDist * t.closeMinFraction);
    const hi = clamp(maxDist, lo, this.wideDistance);
    this.dDist = clamp(this.fitBox(this.dYaw, this.dPitch, this.dTx, this.dTy, this.dTz), lo, hi);
    if (!keepOnArena) return;
    this.clampToWide(this.dDist / this.wideDistance);
    // The clamp can move the look target off the box's centre: refit around where it ends up.
    this.dDist = clamp(Math.max(this.dDist, this.fitBox(this.dYaw, this.dPitch, this.dTx, this.dTy, this.dTz)), lo, hi);
  }

  private desireCloseup(frame: DirectorFrame): void {
    const shot = this.shot;
    this.boxReset();
    const anchored = !Number.isNaN(shot.anchorX);
    if (shot.kind === "deposit") {
      // The pad and the foot of the rocket the cell fuels, not the depositor, who runs
      // straight off again.
      const rocket = this.stage.rockets[shot.mask & crewMask(0) ? 0 : 1];
      if (anchored) this.boxAdd(shot.anchorX, shot.anchorY, shot.anchorZ);
      this.boxAdd(rocket.x, rocket.y, rocket.z);
    } else {
      const drawn = this.boxAddMask(frame, shot.mask);
      // A knockdown keeps the deck edge in shot while the victim drops out of sight.
      if (anchored && (drawn === 0 || shot.kind === "knockdown")) this.boxAdd(shot.anchorX, shot.anchorY, shot.anchorZ);
    }
    if (this.boxCount === 0) {
      // Nothing to look at: hold the live framing.
      this.setDesiredLive();
      return;
    }
    // Swing toward the side of the screen the move is on, so the push-in feels aimed. Chosen
    // once per shot: a subject crossing the middle mustn't flip the camera across.
    if (this.shotSide === 0) this.shotSide = this.sideOf((this.minX + this.maxX) / 2, (this.minZ + this.maxZ) / 2);
    const t = this.tuning;
    // A deposit's pad and rocket stand side by side: on a narrow screen that two-shot may
    // need the live distance, so it only re-aims there. Anything else is a clear push-in.
    // It sits at the end of the arena, so it's framed as is rather than held over the arena.
    const deposit = shot.kind === "deposit";
    const maxDist = deposit ? this.liveDist : this.liveDist * t.closeMaxFraction;
    this.desireClose(this.shotSide * t.closeYaw, t.closePitch, t.closeMargin, t.closeMinDistance, maxDist, !deposit);
  }

  /** +1 when (x, z) is right of the live target on screen, else -1. */
  private sideOf(x: number, z: number): number {
    const rx = Math.cos(this.baseYaw);
    const rz = -Math.sin(this.baseYaw);
    return (x - this.liveTx) * rx + (z - this.liveTz) * rz >= 0 ? 1 : -1;
  }

  private desireIntro(frame: DirectorFrame): void {
    const t = this.tuning;
    if (frame.time >= t.introSweepEnd) {
      // Reveal the whole arena for "Go"; live framing takes over from there.
      this.dTx = this.wideTarget.x;
      this.dTy = this.wideTarget.y;
      this.dTz = this.wideTarget.z;
      this.dDist = this.wideDistance;
      this.dYaw = this.baseYaw;
      this.dPitch = this.basePitch;
      return;
    }
    const team: TeamId = frame.time < t.introHold ? this.playerTeam : this.playerTeam === 0 ? 1 : 0;
    this.boxReset();
    if (this.boxAddMask(frame, crewMask(team)) === 0) {
      const base = this.stage.bases[team];
      this.boxAdd(base.x - 1.5, base.y, base.z - 1.5);
      this.boxAdd(base.x + 1.5, base.y, base.z + 1.5);
    }
    // Each crew with its rocket: a wider two-shot reads around the countdown card.
    const rocket = this.stage.rockets[team];
    this.boxAdd(rocket.x, rocket.y, rocket.z);
    this.boxAdd(rocket.x, rocket.y + Math.max(0, rocket.height - this.tuning.fitHeight), rocket.z);
    // A three-quarter view of the player's crew, then a flatter look at the rivals' faces.
    // As far out as the two-shot needs: the whole crew and rocket, never cut by the edge.
    const own = team === this.playerTeam;
    this.desireClose(own ? 20 * DEG : -8 * DEG, own ? -8 * DEG : -6 * DEG, t.closeMargin, t.closeMinDistance, this.wideDistance, false);
    if (this.tanH <= this.tanV) return;
    // A wide shot's middle is the countdown card: aim off the crew so it stands beside the
    // card, on its own side of the arena (along the camera's right, as in desireOutro).
    const rx = Math.cos(this.dYaw);
    const rz = -Math.sin(this.dYaw);
    const side = (this.dTx - this.wideTarget.x) * rx + (this.dTz - this.wideTarget.z) * rz >= 0 ? 1 : -1;
    const shift = side * t.introWideSpot * this.dDist * this.tanH;
    this.dTx -= shift * rx;
    this.dTz -= shift * rz;
    this.dDist = clamp(Math.max(this.dDist, this.fitBox(this.dYaw, this.dPitch, this.dTx, this.dTy, this.dTz)), 0, this.wideDistance);
  }

  /**
   * Orbits the winner's rocket and follows its whole climb. `smoothTime` is the look
   * target's spring, which trails a target climbing at v with acceleration a by
   * v * smoothTime + a * smoothTime² / 4 once led by the first term, so the target leads the
   * rocket by both (the climb follows from the lift, see arena/motion).
   */
  private desireOutro(frame: DirectorFrame, winner: TeamId, smoothTime: number): void {
    const t = this.tuning;
    const rocket = this.stage.rockets[winner];
    const elapsed = Math.max(0, this.clock - this.outroStart);
    const e = smoothstep(elapsed / t.outroSeconds);
    const lift = Math.max(0, frame.rocketLift[winner]);
    const lead = lift > 0 ? Math.sqrt(2 * LAUNCH_ACCEL * lift) * smoothTime + (LAUNCH_ACCEL * smoothTime * smoothTime) / 4 : 0;
    const wide = this.tanH >= this.tanV;
    const [sx, sy] = wide ? t.outroLandscapeSpot : t.outroPortraitSpot;
    this.dYaw = this.baseYaw + 8 * DEG + Math.min(70 * DEG, t.outroOrbitSpeed * elapsed);
    this.dPitch = this.basePitch - (10 + 8 * e) * DEG;
    this.dDist = t.outroStartDistance + (t.outroEndDistance - t.outroStartDistance) * e + t.outroLiftPullOut * lift;
    if (!wide) this.dDist = Math.max(this.dDist, rocket.height / (2 * t.outroPortraitFill * this.tanV));
    // Aim off the rocket's middle so it lands on that spot: along the camera's right, and up
    // (a height change shows on screen scaled by the pitch's cosine).
    const right = -sx * this.dDist * this.tanH;
    this.dTx = rocket.x + right * Math.cos(this.dYaw);
    this.dTy = rocket.y + rocket.height / 2 + lift + lead - (sy * this.dDist * this.tanV) / Math.cos(this.dPitch);
    this.dTz = rocket.z - right * Math.sin(this.dYaw);
  }

  /** Starts, continues, interrupts or ends close-ups. */
  private schedule(frame: DirectorFrame): void {
    const t = this.tuning;
    const tense = this.tense;
    // Drop stale requests, and ones a close finish doesn't allow.
    for (const r of this.pool) {
      if (r.live && (r.expiresAt < this.clock || (tense && !r.decisive))) r.live = false;
    }
    if (this.shot.live) {
      // The hold starts once the camera has arrived (or has travelled for long enough), so a
      // move across the arena still gets its full close-up.
      const arrived = this.clock > this.shotStart && this.travelError < 1.5;
      if (this.holdFrom < 0 && (arrived || this.clock - this.shotStart >= t.maxTravel)) this.holdFrom = this.clock;
      if (this.holdFrom >= 0 && this.clock >= this.holdFrom + this.shot.duration) {
        this.shot.live = false;
        this.shotEnd = this.clock;
      }
    }
    const best = this.bestRequest();
    if (!best) return;
    if (this.shot.live) {
      const canInterrupt =
        best.priority >= t.interruptMin &&
        best.priority >= this.shot.priority + t.interruptMargin &&
        this.clock - this.shotStart >= t.interruptAfter;
      if (!canInterrupt) return;
    } else if (this.clock - this.shotEnd < t.cooldown || this.clock - this.shotStart < t.minGap) {
      return;
    }
    copyRequest(best, this.shot);
    best.live = false;
    this.shot.live = true;
    this.shotSide = 0;
    this.holdFrom = -1;
    this.shotStart = this.clock;
    this.shownAt[this.shot.kind] = this.clock;
    this.shotsStarted += 1;
  }

  private bestRequest(): ShotRequest | null {
    let best: ShotRequest | null = null;
    for (const r of this.pool) {
      if (r.live && (!best || r.priority > best.priority)) best = r;
    }
    return best;
  }
}

function copyRequest(from: ShotRequest, to: ShotRequest): void {
  to.kind = from.kind;
  to.priority = from.priority;
  to.mask = from.mask;
  to.anchorX = from.anchorX;
  to.anchorY = from.anchorY;
  to.anchorZ = from.anchorZ;
  to.duration = from.duration;
  to.decisive = from.decisive;
  to.expiresAt = from.expiresAt;
  to.live = from.live;
}
