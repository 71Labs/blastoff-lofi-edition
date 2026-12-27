/**
 * Unit tests for the action camera director (camera-director.ts). Run with every web-side
 * test (see session/__tests__/vitest.config.mjs):
 *
 *   cd packages/game-core && pnpm exec vitest run \
 *     --config ../../apps/web/src/game/session/__tests__/vitest.config.mjs battle
 */
import { ARENA_LAYOUT, NODES, type NodeId } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { IGNITION_SECONDS, rocketLaunchPose } from "../../arena/motion";
import type { BattleEvent, CameraPose, Orientation } from "../../contracts";
import { DEFAULT_INSETS, PLAY_REGION, cameraPose, nodeToWorld } from "../../world/coords";
import {
  CameraDirector,
  DIRECTOR_TUNING,
  Smoothed,
  createDirectorFrame,
  defaultStage,
  isTense,
  shotForEvent,
  type DirectorFrame,
  type ShotRequest,
} from "../camera-director";

const DT = 1 / 60;
const stage = defaultStage();
const HUD: Record<Orientation, { top: number; bottom: number }> = {
  portrait: { top: 0.17, bottom: 0.22 },
  landscape: { top: 0.18, bottom: 0.23 },
};

function viewport(orientation: Orientation = "portrait", width = 360, height = 780) {
  const aspect = width / height;
  const insets = { ...DEFAULT_INSETS[orientation], ...HUD[orientation] };
  return { wide: cameraPose(orientation, aspect, insets), aspect, insets, region: PLAY_REGION };
}

function director(options: { enabled?: boolean; gentle?: boolean; orientation?: Orientation } = {}) {
  const d = new CameraDirector();
  d.enabled = options.enabled ?? true;
  d.gentle = options.gentle ?? false;
  d.setViewport(options.orientation === "landscape" ? viewport("landscape", 800, 360) : viewport());
  return d;
}

/** A live frame with each actor at [x, z] (null = not drawn). Index = team * 3 + slot. */
function liveFrame(positions: ([number, number] | null)[], patch: Partial<DirectorFrame> = {}): DirectorFrame {
  const frame = createDirectorFrame();
  frame.status = "live";
  frame.time = 10;
  positions.forEach((p, i) => {
    const a = frame.actors[i]!;
    a.visible = p !== null;
    if (p) {
      a.x = p[0];
      a.z = p[1];
    }
  });
  return Object.assign(frame, patch);
}

/** Everyone clustered near the centre lane, mid-arena. */
const CLUSTER: [number, number][] = [
  [0, 3],
  [1, 2],
  [-1, 2.5],
  [0.5, -1],
  [-0.5, -1.5],
  [1.5, -0.5],
];

/** Each crew on its own base. */
const AT_BASES: [number, number][] = [
  [stage.bases[0].x - 0.6, stage.bases[0].z],
  [stage.bases[0].x, stage.bases[0].z + 0.4],
  [stage.bases[0].x + 0.6, stage.bases[0].z],
  [stage.bases[1].x - 0.6, stage.bases[1].z],
  [stage.bases[1].x, stage.bases[1].z - 0.4],
  [stage.bases[1].x + 0.6, stage.bases[1].z],
];

/** The player's crew spread to three corners of the play area. */
const SPREAD: [number, number][] = [
  [PLAY_REGION.minX + 1, PLAY_REGION.maxZ - 1],
  [PLAY_REGION.maxX - 1, PLAY_REGION.minZ + 1],
  [PLAY_REGION.minX + 1, PLAY_REGION.minZ + 1],
  [0, 0],
  [0, 0],
  [0, 0],
];

/** Moves the actors of `frame` to `positions` in place (a new frame would restart the clock). */
function place(frame: DirectorFrame, positions: ([number, number] | null)[]): DirectorFrame {
  positions.forEach((p, i) => {
    const a = frame.actors[i]!;
    a.visible = p !== null;
    if (p) {
      a.x = p[0];
      a.z = p[1];
    }
  });
  return frame;
}

function run(d: CameraDirector, frame: DirectorFrame, seconds: number, onStep?: (d: CameraDirector) => void): void {
  const steps = Math.round(seconds / DT);
  for (let i = 0; i < steps; i += 1) {
    frame.time += DT;
    d.update(DT, frame);
    onStep?.(d);
  }
}

const steal: BattleEvent = { kind: "steal", tick: 1, team: 0, slot: 0, from: { team: 1, slot: 0 }, count: 1, cellIds: [1], node: "mid" };
const rivalHit: BattleEvent = { kind: "hit", tick: 1, team: 1, slot: 1, node: "mid", by: null };
const rivalDeposit: BattleEvent = { kind: "deposit", tick: 1, team: 1, slot: 2, cellId: 3, node: "mid", score: 3 };

const horizontal = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.hypot(a.x - b.x, a.z - b.z);

type Vec = { x: number; y: number; z: number };

/**
 * Where a world point lands on screen for a camera at `from` looking at `to`: x and y in
 * -1..1 across the view (1 = the right or top edge).
 */
function project(from: Vec, to: Vec, p: Vec, fov: number, aspect: number): { x: number; y: number } {
  const tanV = Math.tan((fov * Math.PI) / 360);
  const tanH = tanV * aspect;
  const fx = to.x - from.x;
  const fy = to.y - from.y;
  const fz = to.z - from.z;
  const fl = Math.hypot(fx, fy, fz);
  const [nx, ny, nz] = [fx / fl, fy / fl, fz / fl];
  const rl = Math.hypot(nz, nx);
  const [rx, rz] = [-nz / rl, nx / rl];
  const [ux, uy, uz] = [-rz * ny, rz * nx - rx * nz, rx * ny];
  const [ax, ay, az] = [p.x - from.x, p.y - from.y, p.z - from.z];
  const depth = ax * nx + ay * ny + az * nz;
  return { x: (ax * rx + az * rz) / (depth * tanH), y: (ax * ux + ay * uy + az * uz) / (depth * tanV) };
}

const vec = (v: readonly number[]): Vec => ({ x: v[0]!, y: v[1]!, z: v[2]! });
const onScreen = (d: CameraDirector, p: Vec, view: { wide: CameraPose; aspect: number } = viewport()) =>
  project(d.position, d.target, p, view.wide.fov, view.aspect);

/** Drawn height of a character, metres. */
const ACTOR_HEIGHT = 2.3;

describe("Smoothed", () => {
  it("settles on a fixed target without overshooting", () => {
    const s = new Smoothed(0);
    let last = 0;
    for (let i = 0; i < 240; i += 1) {
      const v = s.step(10, 0.5, DT);
      expect(v).toBeGreaterThanOrEqual(last);
      expect(v).toBeLessThanOrEqual(10);
      last = v;
    }
    expect(last).toBeGreaterThan(9.99);
  });

  it("is frame-rate independent", () => {
    const a = new Smoothed(0);
    const b = new Smoothed(0);
    for (let i = 0; i < 30; i += 1) a.step(5, 0.4, 1 / 30);
    for (let i = 0; i < 144; i += 1) b.step(5, 0.4, 1 / 144);
    expect(a.value).toBeCloseTo(b.value, 6);
    expect(a.velocity).toBeCloseTo(b.velocity, 6);
  });
});

describe("shotForEvent", () => {
  const out = (): ShotRequest => ({
    kind: "hit",
    priority: 0,
    mask: 0,
    anchorX: 0,
    anchorY: 0,
    anchorZ: 0,
    duration: 0,
    decisive: false,
    expiresAt: 0,
    live: false,
  });

  it("ranks the player's moves above the rival's", () => {
    const mine = out();
    const theirs = out();
    expect(shotForEvent({ ...rivalHit, team: 0 }, 0, [0, 0], 20, mine)).toBe(true);
    expect(shotForEvent(rivalHit, 0, [0, 0], 20, theirs)).toBe(true);
    expect(mine.priority).toBeGreaterThan(theirs.priority);
    expect(mine.duration).toBeGreaterThanOrEqual(1.2);
    expect(mine.duration).toBeLessThanOrEqual(2);
  });

  it("frames both sides of a steal and marks it decisive", () => {
    const r = out();
    shotForEvent(steal, 0, [0, 0], 20, r);
    expect(r.mask).toBe((1 << 0) | (1 << 3));
    expect(r.decisive).toBe(true);
  });

  it("ignores background events and single pickups", () => {
    const r = out();
    expect(shotForEvent({ kind: "spawn", tick: 0, cellId: 1, node: "mid" }, 0, [0, 0], 20, r)).toBe(false);
    expect(shotForEvent({ kind: "countdown", value: 2 }, 0, [0, 0], 20, r)).toBe(false);
    expect(shotForEvent({ kind: "pickup", tick: 0, team: 0, slot: 0, cellId: 1, node: "mid", carrying: 1 }, 0, [0, 0], 20, r)).toBe(false);
    expect(shotForEvent({ kind: "pickup", tick: 0, team: 0, slot: 0, cellId: 1, node: "mid", carrying: 3 }, 0, [0, 0], 20, r)).toBe(true);
  });

  it("calls a deposit that ties or takes the lead decisive", () => {
    const r = out();
    shotForEvent({ ...rivalDeposit, team: 0, score: 18 }, 0, [17, 18], 20, r);
    expect(r.decisive).toBe(true);
    shotForEvent({ ...rivalDeposit, team: 0, score: 5 }, 0, [4, 12], 20, r);
    expect(r.decisive).toBe(false);
  });
});

describe("isTense", () => {
  it("is the close final seconds and all of overtime", () => {
    expect(isTense("regulation", 5, [10, 11])).toBe(true);
    expect(isTense("regulation", 5, [4, 11])).toBe(false);
    expect(isTense("regulation", 40, [10, 10])).toBe(false);
    expect(isTense("overtime", 18, [12, 12])).toBe(true);
    expect(isTense("finished", 0, [12, 12])).toBe(false);
  });
});

describe("CameraDirector: fixed and live framing", () => {
  it("holds the exact wide pose when the action camera is off", () => {
    const d = director({ enabled: false });
    const view = viewport();
    const frame = liveFrame(CLUSTER);
    d.onEvent(steal);
    run(d, frame, 2);
    expect(d.mode).toBe("wide");
    expect(d.shotsStarted).toBe(0);
    expect([d.position.x, d.position.y, d.position.z]).toEqual(view.wide.position);
    expect([d.target.x, d.target.y, d.target.z]).toEqual(view.wide.target);
  });

  it("keeps whole characters anywhere in the arena clear of the HUD in the wide pose", () => {
    for (const [orientation, width, height] of [
      ["portrait", 412, 915],
      ["portrait", 360, 780],
      ["landscape", 915, 412],
      ["landscape", 780, 360],
    ] as const) {
      const view = viewport(orientation, width, height);
      const from = vec(view.wide.position);
      const to = vec(view.wide.target);
      for (const x of [PLAY_REGION.minX, PLAY_REGION.maxX]) {
        for (const z of [PLAY_REGION.minZ, PLAY_REGION.maxZ]) {
          const head = project(from, to, { x, y: ACTOR_HEIGHT, z }, view.wide.fov, view.aspect);
          const feet = project(from, to, { x, y: 0, z }, view.wide.fov, view.aspect);
          // Screen y runs -1 (bottom) to 1 (top); the HUD covers `inset` of the height at each end.
          expect(head.y).toBeLessThanOrEqual(1 - 2 * view.insets.top + 1e-6);
          expect(feet.y).toBeGreaterThanOrEqual(-1 + 2 * view.insets.bottom - 1e-6);
        }
      }
      // The upper deck stands 3.2 m up, at the back of a landscape view.
      for (const id of Object.keys(NODES) as NodeId[]) {
        const p = nodeToWorld(id);
        const head = project(from, to, { x: p.x, y: p.y + ACTOR_HEIGHT, z: p.z }, view.wide.fov, view.aspect);
        expect(head.y).toBeLessThanOrEqual(1 - 2 * view.insets.top + 1e-6);
      }
    }
  });

  it("pushes in on a bunched crew and never closer than the live limit", () => {
    const d = director();
    run(d, liveFrame(CLUSTER), 4);
    expect(d.mode).toBe("live");
    expect(d.distance).toBeLessThan(d.fullDistance * 0.7);
    expect(d.distance).toBeGreaterThanOrEqual(DIRECTOR_TUNING.liveMinDistance - 1e-6);
  });

  it("pulls out to the full-arena pose when the crew spreads", () => {
    const d = director();
    run(d, liveFrame(SPREAD), 6);
    expect(d.distance).toBeGreaterThan(d.fullDistance * 0.97);
    expect(d.distance).toBeLessThanOrEqual(d.fullDistance + 1e-6);
    const wide = viewport().wide;
    expect(Math.hypot(d.target.x - wide.target[0], d.target.z - wide.target[2])).toBeLessThan(1);
  });

  it("frames the player's crew over far-away rivals", () => {
    const d = director();
    run(d, liveFrame(AT_BASES), 4);
    // Team 0's base is at world +Z: the look target stays on that half.
    expect(d.target.z).toBeGreaterThan(stage.bases[0].z - 8);
    expect(d.distance).toBeLessThan(d.fullDistance * 0.8);
  });

  it("moves smoothly when an actor teleports (no jitter, no jumps)", () => {
    const d = director();
    const frame = liveFrame(CLUSTER);
    run(d, frame, 3);
    frame.actors[1]!.x = PLAY_REGION.maxX - 1;
    frame.actors[1]!.z = PLAY_REGION.minZ + 1;
    let last = { ...d.position };
    let biggest = 0;
    run(d, frame, 3, (dir) => {
      const moved = Math.hypot(dir.position.x - last.x, dir.position.y - last.y, dir.position.z - last.z);
      biggest = Math.max(biggest, moved / dir.distance);
      last = { ...dir.position };
    });
    // Under 3% of the viewing distance per frame at 60 fps, even for a cross-arena jump.
    expect(biggest).toBeLessThan(0.03);
  });

  it("leads a running crew so it stays near the middle of the screen", () => {
    const d = director();
    const frame = liveFrame(CLUSTER);
    run(d, frame, 3);
    // Everyone runs sideways at 7 m/s (about the drawn run speed) for a second.
    let worst = 0;
    run(d, frame, 1, (dir) => {
      for (const a of frame.actors) a.x -= 7 * DT;
      const cx = frame.actors.slice(0, 3).reduce((sum, a) => sum + a.x, 0) / 3;
      worst = Math.max(worst, Math.abs(dir.target.x - cx) / dir.distance);
    });
    // The lag stays a small fraction of the view (portrait shows about 0.13 * distance each side).
    expect(worst).toBeLessThan(0.08);
  });

  it("keeps the landscape view inside the full-arena distance", () => {
    const d = director({ orientation: "landscape" });
    run(d, liveFrame(SPREAD), 5);
    expect(d.distance).toBeLessThanOrEqual(d.fullDistance + 1e-6);
    run(d, liveFrame(CLUSTER), 5);
    expect(d.distance).toBeLessThan(d.fullDistance);
  });

  it("doesn't pump the zoom when the crew bunches and spreads every few seconds", () => {
    const d = director();
    const frame = liveFrame(SPREAD);
    run(d, frame, 3);
    let lo = Number.POSITIVE_INFINITY;
    let hi = 0;
    for (let i = 0; i < 6; i += 1) {
      run(d, place(frame, i % 2 === 0 ? CLUSTER : SPREAD), 2, (dir) => {
        if (i < 2) return;
        lo = Math.min(lo, dir.distance);
        hi = Math.max(hi, dir.distance);
      });
    }
    // It pulls out at once but eases in slowly: a small drift, not a dolly to the crew and back.
    expect(hi - lo).toBeLessThan(DIRECTOR_TUNING.livePushInRate * 2 + 1);
  });

  it("keeps framing a rival until it's clearly gone (no zoom pumping at the edge of the range)", () => {
    // The player's crew bunched mid-arena; one rival approaches along the lane and backs off.
    const crew: [number, number][] = [
      [0, 6],
      [1, 5],
      [-1, 5.5],
    ];
    const at = (frame: DirectorFrame, dz: number) => place(frame, [...crew, [0, 5 - dz], null, null]);
    const near = DIRECTOR_TUNING.rivalRadius - 1;
    const edge = (DIRECTOR_TUNING.rivalRadius + DIRECTOR_TUNING.rivalLeave) / 2;
    // The distance rule alone (framing a rival the HUD cuts has its own test).
    const byDistance = () => {
      const d = new CameraDirector({ ...DIRECTOR_TUNING, hudRivalRadius: 0, hudRivalLeave: 0 });
      d.setViewport(viewport());
      return d;
    };
    // Came within range, then drifted back to the edge: still framed.
    const stayed = byDistance();
    const frame = at(liveFrame([]), near);
    run(stayed, frame, 3);
    run(stayed, at(frame, edge), 6);
    // Was never in range: not framed, so the camera is closer.
    const never = byDistance();
    run(never, at(liveFrame([]), edge), 9);
    expect(stayed.distance).toBeGreaterThan(never.distance + 1);
    // Well out of range: dropped (the push-in back to the crew has begun).
    run(stayed, at(frame, DIRECTOR_TUNING.rivalLeave + 2), 1);
    const before = stayed.distance;
    run(stayed, frame, 2);
    expect(stayed.distance).toBeLessThan(before - 1);
  });

  it("frames a rival further out whole rather than cut by the HUD", () => {
    const view = viewport("portrait", 412, 915);
    // How much of a rival standing `gap` metres up the screen from the player's crew is drawn
    // under the header once the camera settles: 0 = none (clear, or wholly off screen).
    const cut = (tuning: typeof DIRECTOR_TUNING, gap: number) => {
      const d = new CameraDirector(tuning);
      d.setViewport(view);
      const frame = liveFrame([[0, 8], [1, 7], [-1, 7.5], [0.5, 7.5 - gap], null, null]);
      run(d, frame, 8);
      const rival = frame.actors[3]!;
      const feet = onScreen(d, rival, view).y;
      const head = onScreen(d, { ...rival, y: rival.y + ACTOR_HEIGHT }, view).y;
      const hudEdge = 1 - 2 * view.insets.top;
      return feet >= 1 ? 0 : Math.max(0, Math.min(head, 1) - Math.max(feet, hudEdge));
    };
    const gaps = [13, 14, 15, 16, 17, 18, 19];
    // Framing only the rivals within rivalLeave leaves some of these behind the scoreboard...
    const without = { ...DIRECTOR_TUNING, hudRivalRadius: 0, hudRivalLeave: 0 };
    expect(Math.max(...gaps.map((gap) => cut(without, gap)))).toBeGreaterThan(0.02);
    // ...which the camera frames whole instead.
    for (const gap of gaps) expect(cut(DIRECTOR_TUNING, gap)).toBeLessThan(0.005);
  });
});

describe("CameraDirector: close-ups", () => {
  it("pushes in on a key move, then eases back to live framing", () => {
    const d = director();
    const frame = liveFrame(AT_BASES);
    run(d, frame, 4);
    const live = d.distance;
    d.onEvent(steal);
    run(d, frame, 1.2);
    expect(d.mode).toBe("closeup");
    expect(d.shot.kind).toBe("steal");
    expect(d.distance).toBeLessThan(live * 0.9);
    expect(d.distance).toBeGreaterThanOrEqual(DIRECTOR_TUNING.closeMinDistance - 1e-6);
    run(d, frame, 3.5);
    expect(d.mode).toBe("live");
    expect(Math.abs(d.distance - live)).toBeLessThan(0.5);
  });

  it("keeps the subject on screen while it travels and pushes in", () => {
    const d = director();
    const view = viewport();
    const tanV = Math.tan((view.wide.fov * Math.PI) / 360);
    const tanH = tanV * view.aspect;
    // The player's crew at home; a rival is knocked down at the far end.
    const frame = liveFrame(AT_BASES);
    run(d, frame, 5);
    const start = d.distance;
    const subject = frame.actors[5]!;
    d.onEvent({ kind: "knockdown", tick: 1, team: 1, slot: 2, from: ARENA_LAYOUT.bases[1].node, to: ARENA_LAYOUT.bases[1].node, by: null, recoveryTicks: 20 });
    // Off screen at first (the live framing is on the player's crew); once in view it stays.
    let entered = -1;
    let worst = 0;
    let steps = 0;
    run(d, frame, 1.5, (dir) => {
      steps += 1;
      // Project the subject's chest into the camera's view.
      const fx = dir.target.x - dir.position.x;
      const fy = dir.target.y - dir.position.y;
      const fz = dir.target.z - dir.position.z;
      const fl = Math.hypot(fx, fy, fz);
      const [nx, ny, nz] = [fx / fl, fy / fl, fz / fl];
      const rl = Math.hypot(nz, nx);
      const [rx, rz] = [-nz / rl, nx / rl];
      const [ux, uy, uz] = [-rz * ny, rz * nx - rx * nz, rx * ny];
      const ax = subject.x - dir.position.x;
      const ay = subject.y + 1.1 - dir.position.y;
      const az = subject.z - dir.position.z;
      const depth = ax * nx + ay * ny + az * nz;
      const sx = Math.abs(ax * rx + az * rz) / (depth * tanH);
      const sy = Math.abs(ax * ux + ay * uy + az * uz) / (depth * tanV);
      const edge = Math.max(sx, sy);
      if (entered < 0 && edge < 0.9) entered = steps;
      if (entered >= 0) worst = Math.max(worst, edge);
    });
    expect(entered).toBeGreaterThan(0);
    // In view within half a second.
    expect(entered * DT).toBeLessThan(0.5);
    expect(d.mode).toBe("closeup");
    expect(d.distance).toBeLessThan(start * 0.85);
    // Never beyond the screen edge (1.0 is the edge of the view).
    expect(worst).toBeLessThan(0.95);
  });

  it("picks the most important of simultaneous moves", () => {
    const d = director();
    const frame = liveFrame(CLUSTER);
    run(d, frame, 2);
    d.onEvent(rivalHit);
    d.onEvent(steal);
    d.onEvent(rivalDeposit);
    run(d, frame, DT);
    expect(d.shot.kind).toBe("steal");
  });

  it("never ping-pongs: a burst of moves gets spaced-out close-ups", () => {
    const d = director();
    const frame = liveFrame(CLUSTER);
    run(d, frame, 2);
    const starts: number[] = [];
    let seen = d.shotsStarted;
    let elapsed = 0;
    for (let i = 0; i < 26 / DT; i += 1) {
      if (i % 15 === 0) d.onEvent(i % 30 === 0 ? rivalHit : { ...rivalHit, team: 0 });
      frame.time += DT;
      elapsed += DT;
      d.update(DT, frame);
      if (d.shotsStarted !== seen) {
        seen = d.shotsStarted;
        starts.push(elapsed);
      }
    }
    expect(starts.length).toBeGreaterThanOrEqual(2);
    expect(starts.length).toBeLessThanOrEqual(4);
    for (let i = 1; i < starts.length; i += 1) {
      expect(starts[i]! - starts[i - 1]!).toBeGreaterThanOrEqual(DIRECTOR_TUNING.minGap - 1e-6);
    }
  });

  it("leaves routine deposits (either team's) to the live framing", () => {
    const d = director();
    const frame = liveFrame(CLUSTER);
    run(d, frame, 2);
    d.onEvent(rivalDeposit);
    d.onEvent({ ...rivalDeposit, team: 0 });
    run(d, frame, 1);
    expect(d.shotsStarted).toBe(0);
    // The player's deposit that takes the lead is worth a push-in.
    d.onEvent({ ...rivalDeposit, team: 0, score: 1 });
    run(d, frame, DT);
    expect(d.shotsStarted).toBe(1);
    expect(d.shot.kind).toBe("deposit");
  });

  it("frames the pad and the rocket for a deposit, not the depositor running off", () => {
    for (const [orientation, width, height] of [
      ["landscape", 915, 412],
      ["portrait", 412, 915],
    ] as const) {
      const view = viewport(orientation, width, height);
      const d = new CameraDirector();
      d.setViewport(view);
      const pad = stage.bases[0];
      const rocket = stage.rockets[0];
      // The depositor on the pad, the rest of the crew up the arena, the rivals at home.
      const frame = liveFrame([[pad.x, pad.z], [0, 4], [-6, 0], ...AT_BASES.slice(3)]);
      run(d, frame, 3);
      d.onEvent({ ...rivalDeposit, team: 0, slot: 0, node: ARENA_LAYOUT.bases[0].node, score: 1 });
      // The depositor sprints back up the lane at 7 m/s through the close-up.
      let worst = 0;
      let elapsed = 0;
      run(d, frame, 1.2, (dir) => {
        elapsed += DT;
        frame.actors[0]!.z -= 7 * DT;
        if (elapsed < 0.7) return;
        for (const p of [
          { x: pad.x, y: pad.y, z: pad.z },
          { x: rocket.x, y: rocket.y, z: rocket.z },
        ]) {
          const s = onScreen(dir, p, view);
          worst = Math.max(worst, Math.abs(s.x), Math.abs(s.y));
        }
      });
      expect(d.mode).toBe("closeup");
      expect(d.shot.kind).toBe("deposit");
      expect(horizontal(d.target, { x: (pad.x + rocket.x) / 2, z: (pad.z + rocket.z) / 2 })).toBeLessThan(3);
      // The pad and the rocket stay in the view.
      expect(worst).toBeLessThan(0.9);
    }
  });

  it("varies the shots: the same kind of routine move isn't shown twice in a row", () => {
    const d = director();
    const frame = liveFrame(CLUSTER);
    run(d, frame, 2);
    const myHit: BattleEvent = { ...rivalHit, team: 0 };
    d.onEvent(myHit);
    run(d, frame, 4.5);
    d.onEvent(myHit);
    run(d, frame, 1);
    expect(d.shotsStarted).toBe(1);
    d.onEvent({ kind: "knockdown", tick: 1, team: 0, slot: 1, from: "mid", to: "mid", by: null, recoveryTicks: 20 });
    run(d, frame, DT);
    expect(d.shotsStarted).toBe(2);
    expect(d.shot.kind).toBe("knockdown");
  });

  it("drops a move that went stale during the cooldown", () => {
    const d = director();
    const frame = liveFrame(CLUSTER);
    run(d, frame, 2);
    d.onEvent(steal);
    run(d, frame, 0.3);
    d.onEvent(rivalHit);
    run(d, frame, 6);
    expect(d.shotsStarted).toBe(1);
  });

  it("lets only a much bigger move interrupt, and not straight away", () => {
    const d = director();
    const frame = liveFrame(CLUSTER);
    run(d, frame, 2);
    d.onEvent({ ...rivalHit, team: 0 });
    run(d, frame, 0.2);
    expect(d.shot.kind).toBe("hit");
    d.onEvent(steal);
    run(d, frame, 0.2);
    expect(d.shot.kind).toBe("hit");
    run(d, frame, 0.4);
    d.onEvent(steal);
    run(d, frame, DT * 2);
    expect(d.shot.kind).toBe("steal");
    d.onEvent({ ...rivalHit, team: 0 });
    run(d, frame, 0.8);
    expect(d.shot.kind).toBe("steal");
  });

  it("holds the live framing in a close finish unless the move is decisive", () => {
    const d = director();
    const frame = liveFrame(CLUSTER, { secondsLeft: 6, scores: [17, 18] });
    run(d, frame, 2);
    d.onEvent({ ...rivalHit, team: 0 });
    run(d, frame, 2);
    expect(d.shotsStarted).toBe(0);
    d.onEvent({ ...rivalDeposit, team: 0, score: 18 });
    run(d, frame, DT);
    expect(d.shotsStarted).toBe(1);
    expect(d.shot.kind).toBe("deposit");
  });

  it("shows the rival's routine deposit only when it decides a close finish", () => {
    const d = director();
    const frame = liveFrame(CLUSTER, { secondsLeft: 6, scores: [18, 17] });
    run(d, frame, 2);
    d.onEvent({ ...rivalDeposit, score: 18 });
    run(d, frame, DT);
    expect(d.shotsStarted).toBe(1);
    const early = director();
    const calm = liveFrame(CLUSTER, { secondsLeft: 70, scores: [0, 0] });
    run(early, calm, 2);
    early.onEvent({ ...rivalDeposit, score: 1 });
    run(early, calm, 1);
    expect(early.shotsStarted).toBe(0);
  });
});

describe("CameraDirector: reduced motion", () => {
  it("frames gently: no close-ups, no angle changes, never very close", () => {
    const d = director({ gentle: true });
    const frame = liveFrame(CLUSTER);
    const minDistance = Math.max(DIRECTOR_TUNING.liveMinDistance, d.fullDistance * DIRECTOR_TUNING.gentleMinFraction);
    const wide = viewport().wide;
    const baseYaw = Math.atan2(wide.position[0] - wide.target[0], wide.position[2] - wide.target[2]);
    d.onEvent(steal);
    run(d, frame, 5, (dir) => {
      expect(dir.mode).toBe("live");
      expect(dir.distance).toBeGreaterThanOrEqual(minDistance - 1e-6);
      const yaw = Math.atan2(dir.position.x - dir.target.x, dir.position.z - dir.target.z);
      expect(Math.abs(yaw - baseYaw)).toBeLessThan(1e-6);
    });
    expect(d.shotsStarted).toBe(0);
  });
});

describe("CameraDirector: match beats", () => {
  it("sweeps from the player's crew to the rivals during the countdown", () => {
    const d = director();
    const frame = liveFrame(AT_BASES, { status: "intro", time: 0 });
    run(d, frame, 0.8);
    expect(d.mode).toBe("intro");
    // On the crew and its rocket (the next test checks they're all in shot).
    expect(horizontal(d.target, stage.bases[0])).toBeLessThan(6);
    const introClose = d.distance;
    // The sweep is a pan at two-shot range, not a pull-out to the whole arena and back.
    let farthest = 0;
    run(d, frame, 1.3, (dir) => {
      farthest = Math.max(farthest, dir.distance);
    });
    expect(horizontal(d.target, stage.bases[1])).toBeLessThan(6);
    expect(farthest).toBeLessThan(d.fullDistance * 0.6);
    // "Go" shows the whole arena, then live framing takes over.
    run(d, frame, 2.95 - frame.time);
    expect(d.mode).toBe("intro");
    expect(d.distance).toBeGreaterThan(Math.max(introClose, farthest));
    frame.status = "live";
    run(d, frame, 2);
    expect(d.mode).toBe("live");
  });

  it("fits each crew and its rocket in the intro's two-shots", () => {
    for (const [orientation, width, height] of [
      ["portrait", 412, 915],
      ["landscape", 915, 412],
    ] as const) {
      const view = viewport(orientation, width, height);
      const d = new CameraDirector();
      d.setViewport(view);
      const frame = liveFrame(AT_BASES, { status: "intro", time: 0 });
      for (const [team, until] of [
        [0, DIRECTOR_TUNING.introHold - 0.05],
        [1, DIRECTOR_TUNING.introSweepEnd - 0.05],
      ] as const) {
        run(d, frame, until - frame.time);
        const rocket = stage.rockets[team];
        const points: Vec[] = [
          { x: rocket.x, y: rocket.y, z: rocket.z },
          { x: rocket.x, y: rocket.y + rocket.height, z: rocket.z },
        ];
        for (const a of frame.actors.slice(team * 3, team * 3 + 3)) {
          points.push({ x: a.x, y: a.y, z: a.z }, { x: a.x, y: a.y + ACTOR_HEIGHT, z: a.z });
        }
        const side = Math.sign(onScreen(d, points[0]!, view).x);
        for (const p of points) {
          const s = onScreen(d, p, view);
          expect(Math.abs(s.x)).toBeLessThan(1);
          expect(Math.abs(s.y)).toBeLessThan(1);
          // A wide screen's countdown card covers the middle (about 0.14 of the half width
          // each side on 915x412): the crew and rocket stand beside it, on their own side.
          if (orientation === "landscape") expect(s.x * side).toBeGreaterThan(0.16);
        }
      }
    }
  });

  it("orbits the winner's rocket and keeps it in shot, clear of the result card, through the whole launch", () => {
    for (const orientation of ["portrait", "landscape"] as const) {
      const view = orientation === "portrait" ? viewport("portrait", 412, 915) : viewport("landscape", 915, 412);
      const d = new CameraDirector();
      d.setViewport(view);
      const frame = liveFrame(AT_BASES);
      run(d, frame, 2);
      frame.status = "outro";
      frame.phase = "finished";
      frame.outcome = "team1";
      const rocket = stage.rockets[1];
      const top = 1 - 2 * view.insets.top;
      const bottom = -1 + 2 * view.insets.bottom;
      let yaw1 = 0;
      let worst = 0;
      let nearestMiddle = Number.POSITIVE_INFINITY;
      let highestNose = Number.NEGATIVE_INFINITY;
      let elapsed = 0;
      // The launch starts with the outro: the real climb (ignition, then 9 m/s²) for 4.5 s.
      run(d, frame, 4.5, (dir) => {
        elapsed += DT;
        frame.rocketLift[1] = rocketLaunchPose(elapsed, false).lift;
        if (elapsed <= IGNITION_SECONDS) {
          yaw1 = Math.atan2(dir.position.x - dir.target.x, dir.position.z - dir.target.z);
          return;
        }
        // Once the camera has come round from the live framing (about two smoothing times).
        if (elapsed < 1.8) return;
        const lift = frame.rocketLift[1];
        const nose = onScreen(dir, { x: rocket.x, y: rocket.y + lift + rocket.height, z: rocket.z }, view);
        const tail = onScreen(dir, { x: rocket.x, y: rocket.y + lift, z: rocket.z }, view);
        // Inside the view and between the HUD's top and bottom bands.
        worst = Math.max(worst, Math.abs(nose.x), Math.abs(tail.x), nose.y / top, tail.y / bottom);
        nearestMiddle = Math.min(nearestMiddle, Math.abs(nose.x), Math.abs(tail.x));
        highestNose = Math.max(highestNose, nose.y);
      });
      expect(d.mode).toBe("outro");
      expect(frame.rocketLift[1]).toBeGreaterThan(40);
      expect(worst).toBeLessThan(0.95);
      // The result card sits in the middle: the rocket climbs beside it on a wide screen,
      // below it on a tall one.
      if (orientation === "landscape") expect(nearestMiddle).toBeGreaterThan(0.35);
      else expect(highestNose).toBeLessThan(-0.1);
      const yaw2 = Math.atan2(d.position.x - d.target.x, d.position.z - d.target.z);
      expect(Math.abs(yaw2 - yaw1)).toBeGreaterThan(0.3);
    }
  });

  it("snaps (no glide) when a new battle restarts the clock", () => {
    const d = director();
    const frame = liveFrame(SPREAD);
    frame.time = 60;
    run(d, frame, 3);
    const next = liveFrame(AT_BASES, { status: "intro", time: 0 });
    d.update(DT, next);
    expect(horizontal(d.target, stage.bases[0])).toBeLessThan(6);
  });

  it("never produces NaN", () => {
    const d = director();
    const frame = createDirectorFrame();
    for (let i = 0; i < 600; i += 1) {
      frame.time += DT;
      if (i === 100) frame.status = "live";
      if (i % 40 === 0) d.onEvent(i % 80 === 0 ? steal : rivalDeposit);
      d.update(i % 7 === 0 ? 0 : DT, frame);
      for (const v of [d.position.x, d.position.y, d.position.z, d.target.x, d.target.y, d.target.z]) {
        expect(Number.isFinite(v)).toBe(true);
      }
    }
  });
});
