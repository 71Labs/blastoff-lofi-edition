/**
 * Campaign: foes, one tick at a time (encounters.ts decides which are ticked and which may press
 * the attack). Integer mm, 60 Hz, deterministic: foes act in index order, each reading the state
 * as the ones before it left it.
 *
 *   sentry   a melee walker (moveBody, the open-world body rules at its own paces). Idle at its post
 *            or walking its patrol; it notices the player within 14 m inside a ±60° cone with a
 *            clear line; then it chases (nav paths inside its camp's leash, straight when the walk
 *            is clear) and, holding a token within 2.4 m, TELLS for 0.8 s (its aim locked at the
 *            start), swings (ACTIVE for 0.1 s: 14 within 3 m inside ±60° of the aim, once), and
 *            RECOVERS for 1.2 s. Every second attack is a combo of 2 (the second tells 0.45 s,
 *            re-aimed). Poise 3 (light 1, heavy 3) staggers it for 0.5 s (a tell is cut off), then
 *            it can't be staggered again for 2 s; never mid-swing.
 *   drone    a spotter that flies 5 m over the ground at its standoff (9 m from the player). Holding
 *            a token, within 16 m with a clear line, it TELLS a bolt for 1.0 s at a circle on the
 *            ground where the player stood (1.8 m), the bolt lands (18 inside the circle; under
 *            Rally's shield it's reflected: 40 to the drone), then it DIPS to 1.5 m for 1.5 s to
 *            recharge (RECOVER: the melee window; a heavy strike or two lights down it), and climbs
 *            back. Strikes reach it only while it is dipped (heights).
 *
 * Without a token a foe holds back: a walker keeps 5-9 m off and circles; a drone keeps 4 m
 * further out and doesn't fire. Foes keep apart (they steer off each other and never step into
 * one another or the player).
 */
import { FLAG, blocked } from "../open-world/colliders";
import { inside } from "../open-world/field";
import { clearWalk, standY } from "../open-world/footing";
import { aimToward, isqrt, lengthMilli, roundDiv } from "../open-world/imath";
import { type Body, moveBody } from "../open-world/move";
import { type NavGrid, findPath, navCellAt, nearestNavCell, smoothPath } from "../open-world/nav";
import type { OpenWorldRules } from "../open-world/rules";
import { lineOfSight } from "../open-world/sight";
import { type CombatCtx, type FoeState, damagePlayer, emitCombat, foeCentre, hitFoe } from "./combat";
import { aimGap } from "./interactables";
import type { CampaignWorldState } from "./sim";

/** What the foes need (encounters.ts builds it with the combat context). */
export interface FoesCtx {
  cx: CombatCtx;
  nav: NavGrid;
  /** Per kind: the body rules a walker moves by at its walk and its run. */
  walkRules: Record<string, Readonly<OpenWorldRules>>;
  runRules: Record<string, Readonly<OpenWorldRules>>;
  /** Per encounter: its leash circle (x, z, r). */
  leash: { x: number; z: number; r: number }[];
  /** Per foe: its patrol route (empty: it guards its post). */
  patrols: { x: number; y: number; z: number }[][];
  t: FoeTimes;
  /** Path searches left this tick (encounters.ts resets it). */
  searches: number;
  /**
   * The elites' and bosses' own tick (bosses.ts, set by the sim): true when it has ticked foe i
   * itself; false lets the walker's tick go on (a Bulwark walks, notices and chases as a sentry).
   */
  special: ((fc: FoesCtx, state: CampaignWorldState, i: number) => boolean) | null;
}

/** The movement numbers shared by every foe (mm, ticks). */
export interface FoeTimes {
  /** Ring a foe without a token keeps (mm). */
  holdMin: number;
  holdMax: number;
  /** A point counts as reached within this. */
  reach: number;
  /** Ticks between plans. */
  repath: number;
  /** Within this a straight clear walk is taken instead of a path. */
  direct: number;
  /** A search expands at most this many cells. */
  maxExpand: number;
  /** Ticks without getting 0.3 m further before it plans again (and a patrol skips its point). */
  stuck: number;
  /** How far up or down it notices the player. */
  detectRise: number;
}

const scratch: Body = { x: 0, y: 0, z: 0, vy: 0, yaw: 0, mode: "land" };

const d2 = (ax: number, az: number, bx: number, bz: number): number => (ax - bx) * (ax - bx) + (az - bz) * (az - bz);

/** The player is somewhere a foe can fight it: alive, on foot (not at the wheel). */
export function playerTargetable(state: CampaignWorldState): boolean {
  const p = state.player;
  return !p.dead && p.hp > 0 && p.mode !== "drive";
}

/* ------------------------------------------------------------------ noticing */

/** Whether foe i sees the player now (range, cone, height, a clear line from its eyes to the chest). */
export function foeSees(fc: FoesCtx, state: CampaignWorldState, i: number): boolean {
  if (!playerTargetable(state)) return false;
  const f = state.foes[i]!;
  const k = fc.cx.foeRules[f.kind];
  const b = state.player.body;
  if (d2(f.x, f.z, b.x, b.z) > k.sightMilli * k.sightMilli) return false;
  const eye = f.kind === "drone" ? f.y : f.y + 1600;
  const chest = b.y + 1200;
  if (Math.abs(eye - chest) > fc.t.detectRise) return false;
  if (k.sightCone < 128 && (f.x !== b.x || f.z !== b.z) && aimGap(aimToward(b.x - f.x, b.z - f.z), f.yaw) > k.sightCone) return false;
  return lineOfSight(fc.cx.world, f.x, eye, f.z, b.x, chest, b.z);
}

/* ------------------------------------------------------------------ walking */

/** Plans foe i's way to (tx, tz): a straight clear walk (goal -2), else an A* path within its leash (goal: the cell). */
function plan(fc: FoesCtx, state: CampaignWorldState, i: number, tx: number, tz: number): void {
  const f = state.foes[i]!;
  f.replan = fc.t.repath;
  f.path = [];
  f.pathAt = 0;
  if (d2(f.x, f.z, tx, tz) <= fc.t.direct * fc.t.direct && clearWalk(fc.cx.world, f.x, f.z, tx, tz)) {
    f.goal = -2;
    return;
  }
  if (fc.searches <= 0) {
    // Out of searches this tick: straight on for now, ask again next tick.
    f.goal = -1;
    f.replan = 1;
    return;
  }
  fc.searches -= 1;
  const nav = fc.nav;
  const from = nearestNavCell(nav, f.x, f.z, 2, f.y);
  const to = nearestNavCell(nav, tx, tz, 3);
  f.goal = to;
  if (from < 0 || to < 0) return;
  const path = findPath(nav, from, to, { maxExpand: fc.t.maxExpand, leash: fc.leash[f.encounter]! });
  if (path) f.path = smoothPath(nav, f.x, f.z, path);
}

/** Where foe i heads next on its way to (tx, tz): its path's next waypoint, or the point itself. */
function nextPoint(fc: FoesCtx, state: CampaignWorldState, i: number, tx: number, tz: number): [number, number] {
  const f = state.foes[i]!;
  const nav = fc.nav;
  if (f.replan > 0) f.replan -= 1;
  // A path that no longer leads where it's going (the target moved to another cell), or due a look again.
  const stale = f.goal >= 0 && f.goal !== navCellAt(nav, tx, tz) && f.replan === 0;
  if (f.goal === -1 || stale || (f.goal === -2 && f.replan === 0)) plan(fc, state, i, tx, tz);
  if (f.goal >= 0) {
    const reach = fc.t.reach;
    while (f.pathAt < f.path.length) {
      const c = f.path[f.pathAt]!;
      if (d2(nav.wpX[c]!, nav.wpZ[c]!, f.x, f.z) > reach * reach) break;
      f.pathAt += 1;
    }
    if (f.pathAt < f.path.length) {
      const c = f.path[f.pathAt]!;
      return [nav.wpX[c]!, nav.wpZ[c]!];
    }
  }
  return [tx, tz];
}

/** The stick (-1000..1000) toward (dx, dz) at `pace` mm a tick, slowing to land on it, plus the push off other foes. */
function steer(fc: FoesCtx, state: CampaignWorldState, i: number, dx: number, dz: number, pace: number): [number, number] {
  const f = state.foes[i]!;
  const len = lengthMilli(dx, dz);
  let sx = 0;
  let sz = 0;
  if (len > 0) {
    const scale = Math.min(1000, roundDiv(len * 1000, Math.max(1, pace)));
    sx = roundDiv(dx * scale, len);
    sz = roundDiv(dz * scale, len);
  }
  // Keep apart: each live foe of the same kind within 2 radii + 0.6 m pushes it off.
  const k = fc.cx.foeRules[f.kind];
  const sep = 2 * k.radiusMilli + 600;
  for (let j = 0; j < state.foes.length; j += 1) {
    if (j === i) continue;
    const g = state.foes[j]!;
    if (g.mode === "dead" || g.kind !== f.kind || (g.encounter !== f.encounter && !fc.cx.present(state, j))) continue;
    const ox = f.x - g.x;
    const oz = f.z - g.z;
    if (Math.abs(ox) >= sep || Math.abs(oz) >= sep) continue;
    const d = isqrt(ox * ox + oz * oz);
    if (d >= sep) continue;
    const push = roundDiv((sep - d) * 1000, sep);
    if (d === 0) sx += j < i ? push : -push;
    else {
      sx += roundDiv(ox * push, d);
      sz += roundDiv(oz * push, d);
    }
  }
  const s = lengthMilli(sx, sz);
  if (s > 1000) {
    sx = roundDiv(sx * 1000, s);
    sz = roundDiv(sz * 1000, s);
  }
  return [sx + 0, sz + 0];
}

/** Whether foe i, moved from (bx, bz), ended in the player's room or another foe's and nearer than it was. */
function crowded(fc: FoesCtx, state: CampaignWorldState, i: number, bx: number, bz: number): boolean {
  const f = state.foes[i]!;
  const rules = fc.cx.foeRules;
  const r = rules[f.kind].radiusMilli;
  const p = state.player;
  if (!p.dead && p.mode !== "drive") {
    const b = p.body;
    const room = r + fc.cx.world.rules.bodyRadiusMilli;
    const fy = foeCentre(fc.cx, f);
    if (Math.abs(fy - (b.y + 900)) < 1800) {
      const now = d2(f.x, f.z, b.x, b.z);
      if (now < room * room && now < d2(bx, bz, b.x, b.z)) return true;
    }
  }
  for (let j = 0; j < state.foes.length; j += 1) {
    if (j === i) continue;
    const g = state.foes[j]!;
    if (g.mode === "dead" || g.kind !== f.kind || (g.encounter !== f.encounter && !fc.cx.present(state, j))) continue;
    const room = r + rules[g.kind].radiusMilli;
    const now = d2(f.x, f.z, g.x, g.z);
    if (now < room * room && now < d2(bx, bz, g.x, g.z)) return true;
  }
  return false;
}

/** Moves walker i toward (tx, tz) by moveBody at its walk or its run (paths, the push off others, never into a body). True once it is there. */
export function walkTo(fc: FoesCtx, state: CampaignWorldState, i: number, tx: number, tz: number, run: boolean): boolean {
  const f = state.foes[i]!;
  if (d2(f.x, f.z, tx, tz) <= fc.t.reach * fc.t.reach) {
    settle(fc, f);
    return true;
  }
  const [px, pz] = nextPoint(fc, state, i, tx, tz);
  const rules = (run ? fc.runRules : fc.walkRules)[f.kind]!;
  const pace = roundDiv(rules.runMilliPerSecond, rules.tickHz);
  const [sx, sz] = steer(fc, state, i, px - f.x, pz - f.z, pace);
  const bx = f.x;
  const bz = f.z;
  load(f);
  moveBody(fc.cx.world, scratch, sx === 0 && sz === 0 ? null : { dx: sx, dz: sz }, rules);
  store(f);
  if (crowded(fc, state, i, bx, bz)) {
    f.x = bx;
    f.z = bz;
    load(f);
    moveBody(fc.cx.world, scratch, null, rules);
    store(f);
  }
  unstuck(fc, state, i);
  return false;
}

/** A walker standing: its footing settles (it falls if there's nothing under it). */
export function settle(fc: FoesCtx, f: FoeState): void {
  if (f.kind === "drone") return;
  load(f);
  moveBody(fc.cx.world, scratch, null, fc.walkRules[f.kind]!);
  store(f);
}

function load(f: FoeState): void {
  scratch.x = f.x;
  scratch.y = f.y;
  scratch.z = f.z;
  scratch.vy = f.vy;
  scratch.yaw = f.yaw;
  scratch.mode = f.ground;
}

function store(f: FoeState): void {
  f.x = scratch.x;
  f.y = scratch.y;
  f.z = scratch.z;
  f.vy = scratch.vy;
  f.yaw = scratch.yaw;
  f.ground = scratch.mode;
}

/** No headway for a while: plan again (a patrol skips to its next point). */
function unstuck(fc: FoesCtx, state: CampaignWorldState, i: number): void {
  const f = state.foes[i]!;
  if (d2(f.x, f.z, f.lastX, f.lastZ) >= 300 * 300) {
    f.lastX = f.x;
    f.lastZ = f.z;
    f.stuck = 0;
    return;
  }
  f.stuck += 1;
  if (f.stuck < fc.t.stuck) return;
  f.stuck = 0;
  f.lastX = f.x;
  f.lastZ = f.z;
  f.goal = -1;
  if (f.mode === "patrol") {
    const route = fc.patrols[i]!;
    if (route.length > 0) f.patrolAt = (f.patrolAt + 1) % route.length;
  }
}

/** Faces (x, z) from where it stands. */
export function face(f: FoeState, x: number, z: number): void {
  if (x !== f.x || z !== f.z) f.yaw = aimToward(x - f.x, z - f.z);
}

/* ------------------------------------------------------------------ flying */

/** A drone's floor at (x, z): the ground (or a deck) or the water. */
function floorAt(fc: FoesCtx, x: number, z: number): number {
  return Math.max(standY(fc.cx.world, x, z), fc.cx.world.waterMilli);
}

/** Flies drone i toward (tx, tz) at `speed` mm a tick and toward `height` over the floor; never through a solid at its height. True once there. */
function flyTo(fc: FoesCtx, state: CampaignWorldState, i: number, tx: number, tz: number, speed: number, height: number): boolean {
  const f = state.foes[i]!;
  const k = fc.cx.foeRules[f.kind];
  const kt = fc.cx.foeTicks[f.kind];
  const w = fc.cx.world;
  const dx = tx - f.x;
  const dz = tz - f.z;
  const len = lengthMilli(dx, dz);
  const [sx, sz] = steer(fc, state, i, dx, dz, speed);
  let vx = roundDiv(sx * speed, 1000);
  let vz = roundDiv(sz * speed, 1000);
  if (len <= speed && len > 0 && sx === roundDiv(dx * 1000, len)) {
    vx = dx;
    vz = dz;
  }
  const free = (x: number, z: number): boolean => inside(w.field, x, z) && !blocked(w.colliders, x, z, k.radiusMilli, f.y - 600, f.y + 600, FLAG.move) && floorAt(fc, x, z) + 600 <= f.y;
  const bx = f.x;
  const bz = f.z;
  if (vx !== 0 || vz !== 0) {
    if (free(f.x + vx, f.z + vz)) {
      f.x += vx;
      f.z += vz;
    } else if (vx !== 0 && free(f.x + vx, f.z)) f.x += vx;
    else if (vz !== 0 && free(f.x, f.z + vz)) f.z += vz;
    if (crowded(fc, state, i, bx, bz)) {
      f.x = bx;
      f.z = bz;
    }
    if (len > 0) f.yaw = aimToward(dx, dz);
  }
  // Toward its height over the floor here (and never under 0.6 m over it).
  const floor = floorAt(fc, f.x, f.z);
  const want = floor + height;
  if (f.y < want) f.y = Math.min(want, f.y + kt.climb);
  else if (f.y > want) f.y = Math.max(want, f.y - kt.climb);
  f.y = Math.max(f.y, floor + 600);
  return d2(f.x, f.z, tx, tz) <= fc.t.reach * fc.t.reach;
}

/* ------------------------------------------------------------------ attacking */

export function startTell(fc: FoesCtx, state: CampaignWorldState, i: number, swing: number): void {
  const f = state.foes[i]!;
  const kt = fc.cx.foeTicks[f.kind];
  const b = state.player.body;
  f.mode = "tell";
  f.swing = swing;
  f.hit = false;
  if (swing === 0) f.attacks += 1;
  f.timer = swing === 0 ? kt.tell : kt.comboTell;
  face(f, b.x, b.z);
  f.aim = f.yaw;
  if (f.kind === "drone") {
    f.boltX = b.x;
    f.boltY = b.y;
    f.boltZ = b.z;
  }
  emitCombat(state, "foe-tell", i, { id: f.id, amount: f.timer });
}

/** A sentry's swing while active: the player inside its reach and cone (heights) takes it, once. */
function swingHits(fc: FoesCtx, state: CampaignWorldState, i: number): void {
  const f = state.foes[i]!;
  if (f.hit || !playerTargetable(state)) return;
  const k = fc.cx.foeRules[f.kind];
  const b = state.player.body;
  if (d2(f.x, f.z, b.x, b.z) > k.reachMilli * k.reachMilli) return;
  if (Math.abs(foeCentre(fc.cx, f) - (b.y + fc.cx.rules.centreMilli)) >= fc.cx.rules.reachRiseMilli) return;
  if ((b.x !== f.x || b.z !== f.z) && aimGap(aimToward(b.x - f.x, b.z - f.z), f.aim) > k.cone) return;
  f.hit = true;
  damagePlayer(fc.cx, state, k.damage, i);
}

/** A drone's bolt lands on its circle: the player inside it takes it (or reflects it under Rally). */
function boltLands(fc: FoesCtx, state: CampaignWorldState, i: number): void {
  const f = state.foes[i]!;
  const k = fc.cx.foeRules[f.kind];
  const b = state.player.body;
  emitCombat(state, "bolt", i, { id: f.id });
  f.hit = true;
  if (!playerTargetable(state)) return;
  if (d2(f.boltX, f.boltZ, b.x, b.z) > k.boltRadiusMilli * k.boltRadiusMilli || Math.abs(b.y - f.boltY) >= fc.cx.rules.reachRiseMilli) return;
  const c = state.player.combat;
  if (c.shield > 0 && c.invuln === 0) {
    emitCombat(state, "reflect", i, { id: f.id, amount: fc.cx.rules.rallyReflectDamage });
    hitFoe(fc.cx, state, i, fc.cx.rules.rallyReflectDamage, true);
    return;
  }
  damagePlayer(fc.cx, state, k.damage, i);
}

/* ------------------------------------------------------------------ the tick */

/** A walker's or a drone's tick (it's ticked: its encounter is awake). */
export function stepFoe(fc: FoesCtx, state: CampaignWorldState, i: number): void {
  const f = state.foes[i]!;
  if (f.mode === "dead") return;
  if (f.hurt < HURT_CAP) f.hurt += 1;
  if (f.guard > 0) f.guard -= 1;
  // Poise wears off after 2 s without a hit.
  if (f.hurt >= 120) f.poise = 0;
  if (fc.special !== null && fc.special(fc, state, i)) return;
  if (f.kind === "drone") stepDrone(fc, state, i);
  else stepWalker(fc, state, i);
}

/** Ticks since a foe was last hit counts up to this (a fresh foe's value). */
export const HURT_CAP = 600;
/** A foe walking home that isn't there after this long (it got stuck) is put there. */
const RETURN_TICKS = 30 * 60;

export function stepWalker(fc: FoesCtx, state: CampaignWorldState, i: number): void {
  const f = state.foes[i]!;
  const k = fc.cx.foeRules[f.kind];
  const kt = fc.cx.foeTicks[f.kind];
  const b = state.player.body;
  switch (f.mode) {
    case "idle":
      if (walkTo(fc, state, i, f.home.x, f.home.z, false)) f.yaw = f.home.yaw;
      return;
    case "patrol": {
      const route = fc.patrols[i]!;
      if (route.length === 0) {
        f.mode = "idle";
        return;
      }
      const at = route[f.patrolAt % route.length]!;
      if (walkTo(fc, state, i, at.x, at.z, false)) {
        f.patrolAt = (f.patrolAt + 1) % route.length;
        f.goal = -1;
      }
      return;
    }
    case "alert":
      settle(fc, f);
      face(f, b.x, b.z);
      if (f.timer > 0) f.timer -= 1;
      if (f.timer === 0) toChase(f);
      return;
    case "return":
      // Walking home; one that can't get there in RETURN_TICKS is put there.
      f.timer += 1;
      if (f.timer > RETURN_TICKS) {
        f.x = f.home.x;
        f.y = f.home.y;
        f.z = f.home.z;
        f.vy = 0;
      }
      if (walkTo(fc, state, i, f.home.x, f.home.z, false)) {
        f.timer = 0;
        f.yaw = f.home.yaw;
        f.mode = fc.patrols[i]!.length > 0 ? "patrol" : "idle";
        f.patrolAt = 0;
        f.goal = -1;
        f.path = [];
        f.pathAt = 0;
      }
      return;
    case "chase": {
      if (f.timer > 0) f.timer -= 1;
      if (!playerTargetable(state)) {
        settle(fc, f);
        return;
      }
      const d = d2(f.x, f.z, b.x, b.z);
      const level = Math.abs(foeCentre(fc.cx, f) - (b.y + fc.cx.rules.centreMilli)) < fc.cx.rules.reachRiseMilli;
      if (f.token) {
        if (d <= k.engageMilli * k.engageMilli && level && f.timer === 0) {
          settle(fc, f);
          startTell(fc, state, i, 0);
          return;
        }
        if (d > (k.engageMilli - 600) * (k.engageMilli - 600) || !level) walkTo(fc, state, i, b.x, b.z, true);
        else settle(fc, f);
      } else hold(fc, state, i);
      if (d < 10_000 * 10_000) face(f, b.x, b.z);
      return;
    }
    case "tell":
      settle(fc, f);
      f.yaw = f.aim;
      f.timer -= 1;
      if (f.timer > 0) return;
      // The telegraph is over: the swing is live from this tick.
      f.mode = "active";
      f.timer = kt.active;
      f.hit = false;
      emitCombat(state, "foe-swing", i, { id: f.id, amount: f.swing });
      swingTick(fc, state, i);
      return;
    case "active":
      settle(fc, f);
      swingTick(fc, state, i);
      return;
    case "recover":
    case "stagger":
      settle(fc, f);
      f.timer -= 1;
      if (f.timer <= 0) toChase(f);
      return;
    default:
      return;
  }
}

/** One tick of a live swing: its volume hits (once), then it runs out into the combo's second swing or the recovery. */
function swingTick(fc: FoesCtx, state: CampaignWorldState, i: number): void {
  const f = state.foes[i]!;
  const kt = fc.cx.foeTicks[f.kind];
  swingHits(fc, state, i);
  f.timer -= 1;
  if (f.timer > 0) return;
  if (f.swing === 0 && f.attacks % 2 === 0 && playerTargetable(state)) startTell(fc, state, i, 1);
  else {
    f.mode = "recover";
    f.timer = kt.recover;
    f.swing = 0;
  }
}

export function toChase(f: FoeState): void {
  f.mode = "chase";
  f.timer = 0;
  f.goal = -1;
  f.target = 0;
}

/** Without a token: keep holdMin..holdMax off the player, circling (each foe its own way round). */
function hold(fc: FoesCtx, state: CampaignWorldState, i: number): void {
  const f = state.foes[i]!;
  const b = state.player.body;
  const dx = f.x - b.x;
  const dz = f.z - b.z;
  const d = Math.max(1, lengthMilli(dx, dz));
  const t = fc.t;
  if (d > t.holdMax) {
    walkTo(fc, state, i, b.x, b.z, true);
    return;
  }
  // Out to the ring if too near; else round it.
  const way = i % 2 === 0 ? 1 : -1;
  let tx: number;
  let tz: number;
  if (d < t.holdMin) {
    tx = b.x + roundDiv(dx * t.holdMin, d);
    tz = b.z + roundDiv(dz * t.holdMin, d);
  } else {
    tx = f.x + roundDiv(-dz * way * 2000, d);
    tz = f.z + roundDiv(dx * way * 2000, d);
  }
  f.goal = -2;
  f.replan = 5;
  walkTo(fc, state, i, tx, tz, false);
}

function stepDrone(fc: FoesCtx, state: CampaignWorldState, i: number): void {
  const f = state.foes[i]!;
  const k = fc.cx.foeRules[f.kind];
  const kt = fc.cx.foeTicks[f.kind];
  const b = state.player.body;
  const walk = roundDiv(k.walkMilliPerSecond, fc.cx.world.rules.tickHz);
  switch (f.mode) {
    case "idle":
      if (flyTo(fc, state, i, f.home.x, f.home.z, walk, k.hoverMilli)) f.yaw = f.home.yaw;
      return;
    case "patrol": {
      const route = fc.patrols[i]!;
      if (route.length === 0) {
        f.mode = "idle";
        return;
      }
      const at = route[f.patrolAt % route.length]!;
      if (flyTo(fc, state, i, at.x, at.z, walk, k.hoverMilli)) f.patrolAt = (f.patrolAt + 1) % route.length;
      return;
    }
    case "alert":
      flyTo(fc, state, i, f.x, f.z, 0, k.hoverMilli);
      face(f, b.x, b.z);
      if (f.timer > 0) f.timer -= 1;
      if (f.timer === 0) toChase(f);
      return;
    case "return":
      f.timer += 1;
      if (f.timer > RETURN_TICKS) {
        f.x = f.home.x;
        f.z = f.home.z;
        f.y = f.home.y;
      }
      if (flyTo(fc, state, i, f.home.x, f.home.z, walk, k.hoverMilli) && f.y === floorAt(fc, f.x, f.z) + k.hoverMilli) {
        f.timer = 0;
        f.yaw = f.home.yaw;
        f.mode = fc.patrols[i]!.length > 0 ? "patrol" : "idle";
        f.patrolAt = 0;
      }
      return;
    case "chase": {
      if (f.timer > 0) f.timer -= 1;
      if (!playerTargetable(state)) {
        flyTo(fc, state, i, f.x, f.z, 0, k.hoverMilli);
        return;
      }
      const dx = f.x - b.x;
      const dz = f.z - b.z;
      const d = Math.max(1, lengthMilli(dx, dz));
      const hovering = f.y >= floorAt(fc, f.x, f.z) + k.hoverMilli - 500;
      if (f.token && f.timer === 0 && hovering && d <= k.boltRangeMilli && lineOfSight(fc.cx.world, f.x, f.y, f.z, b.x, b.y + 1200, b.z)) {
        startTell(fc, state, i, 0);
        return;
      }
      // Hold off at the standoff (further without a token), circling slowly.
      const want = k.standoffMilli + (f.token ? 0 : 4000);
      const way = i % 2 === 0 ? 1 : -1;
      const tx = b.x + roundDiv(dx * want, d) + roundDiv(-dz * way * 1500, d);
      const tz = b.z + roundDiv(dz * want, d) + roundDiv(dx * way * 1500, d);
      flyTo(fc, state, i, tx, tz, d > want + 6000 ? kt.fly : walk, k.hoverMilli);
      face(f, b.x, b.z);
      return;
    }
    case "tell":
      flyTo(fc, state, i, f.x, f.z, 0, k.hoverMilli);
      face(f, f.boltX, f.boltZ);
      f.timer -= 1;
      if (f.timer <= 0) {
        f.mode = "active";
        f.timer = kt.active;
        boltLands(fc, state, i);
      }
      return;
    case "active":
      flyTo(fc, state, i, f.x, f.z, 0, k.hoverMilli);
      f.timer -= 1;
      if (f.timer <= 0) {
        f.mode = "recover";
        f.timer = kt.dip;
        emitCombat(state, "foe-dip", i, { id: f.id });
      }
      return;
    case "recover":
      // Dipped low to recharge: the melee window.
      flyTo(fc, state, i, f.x, f.z, 0, k.dipMilli);
      f.timer -= 1;
      if (f.timer <= 0) {
        toChase(f);
        f.timer = kt.cooldown;
      }
      return;
    default:
      return;
  }
}

/** Puts a drone that fell where it is, on the floor. */
export function droneDown(fc: FoesCtx, f: FoeState): void {
  if (f.kind === "drone") f.y = floorAt(fc, f.x, f.z);
}
