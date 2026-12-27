/**
 * Chapter 1's dressing: where the kit's props (open-props.ts) stand, district by district, plus
 * the pieces built in place (string lights, cables, fuel lines, guard rails, painted lines),
 * deterministically from the chapter (no React, no randomness: hashes of the spot).
 *
 *   Thaw Cove and Meltwater Cove   camps: a fire, a tent or an igloo, logs to sit on; skis, sledges
 *                                  and fishing holes, a flag cairn, a tea stall, flotsam on the tide line
 *   Motor Pool                     car lifts at the hangar doors, tyres, drums, tool carts,
 *                                  workbenches, jerry cans by the pumps, oil stains
 *   Container Yard                 straddle-carrier tyre tracks and yellow lane lines between the
 *                                  stacks, cones at the lane ends, pallets, a hatched box under the crane
 *   Crew Quarters                  string lights over the avenue and the square, picnic tables,
 *                                  washing lines, bikes and potted plants at the doors, benches
 *   Signal Hill                    cables from the mast, yagis, a tripod dish, junction boxes,
 *                                  solar panels, ice crystals down its slopes
 *   Pump Station                   pipe racks, valve stands, pressure vessels, steam vents, puddles
 *   Basalt Coast                   basalt columns and rock pools on the rocky shore, kelp off it,
 *                                  driftwood on the beaches
 *   Launch Plaza                   floodlight towers, barriers on the dock's rim, fuel lines from
 *                                  the tanks to the pads, hazard stripes, the gantry's work lamps
 *   the six beacons                one kit each: a pale pad with a red ring, a cabinet, a panel
 *   the roads                      street lamps on the paved roads, bollards on the tracks, guard
 *                                  rails where a road runs along a drop
 *
 * Dressing is visual only: the sim has no colliders for it. So nothing goes on a road, a
 * structure, a pier, a ladder's foot, a pad, a lift, a trial's start, a vehicle's spot, an
 * interactable, the Rocket Dock's floor, or anywhere the sim says isn't open ground
 * (groundFooting: a solid within a body's radius); the bigger pieces keep to the edges.
 */
import { campaign, openWorld } from "@lofi/game-core";
import { Matrix4, Vector3 } from "three";
import { box, color as colourOf, xf } from "@/game/scene/builder";
import { PAINT } from "./greybox";
import { bar, blob, tube, type Kit, type PropRange } from "@/game/scene/camp";
import { TOY, type PropKind } from "./open-props";
import { G, hash2, valueNoise, type Surface } from "./terrain-surface";

type Chapter = Pick<campaign.ChapterWorld, "world" | "coast" | "structures" | "piers" | "spawns" | "roads" | "objects" | "traversal" | "trials" | "districts">;

export interface PropPlace {
  kind: PropKind;
  x: number;
  y: number;
  z: number;
  yaw: number;
  scale: number;
  /** 0..999: the low tier keeps the small props whose roll is under its share. */
  keep: number;
}

/** A piece built in place (world metres): one geometry, drawn while its middle is in range. */
export interface PlacedPiece {
  id: string;
  range: PropRange;
  build: (kit: Kit) => void;
}

export interface Dressing {
  props: PropPlace[];
  pieces: PlacedPiece[];
  /** Where steam and cold air rise (OpenAir): the vents, the cracked ice. */
  plumes: { x: number; y: number; z: number }[];
  /** Mist banks round Signal Hill's flanks (OpenAir): centre, size (m) and a phase. */
  mist: { x: number; y: number; z: number; size: number; phase: number }[];
  /** Gulls wheeling over the coast (OpenAir): each flock's middle, its orbit and how many. */
  flocks: { x: number; y: number; z: number; radius: number; count: number }[];
}

const MM = 0.001;
const I = new Matrix4();

interface Area {
  x: number;
  z: number;
  r?: number;
  minX?: number;
  maxX?: number;
  minZ?: number;
  maxZ?: number;
}

interface Spot {
  x: number;
  z: number;
  r: number;
}

class Dresser {
  readonly props: PropPlace[] = [];
  readonly pieces: PlacedPiece[] = [];
  readonly plumes: Dressing["plumes"] = [];
  private readonly f: Chapter["world"]["field"];
  private readonly blocked: Uint8Array;
  private readonly reserved = new Map<number, Spot[]>();
  private readonly taken = new Map<number, Spot[]>();
  readonly water: number;

  constructor(
    readonly ch: Chapter,
    readonly surface: Surface,
  ) {
    this.f = ch.world.field;
    this.water = ch.world.waterMilli * MM;
    this.blocked = this.blockStructures();
    this.reserve();
  }

  /* ---- the ground */

  private vertex(x: number, z: number): number {
    const f = this.f;
    const cell = f.cellMilli * MM;
    const ix = Math.min(f.cellsX, Math.max(0, Math.round((x - f.originXMilli * MM) / cell)));
    const iz = Math.min(f.cellsZ, Math.max(0, Math.round((z - f.originZMilli * MM) / cell)));
    return iz * (f.cellsX + 1) + ix;
  }

  inside(x: number, z: number, margin = 8): boolean {
    const f = this.f;
    const x0 = f.originXMilli * MM;
    const z0 = f.originZMilli * MM;
    const w = f.cellsX * f.cellMilli * MM;
    const d = f.cellsZ * f.cellMilli * MM;
    return x > x0 + margin && x < x0 + w - margin && z > z0 + margin && z < z0 + d - margin;
  }

  height(x: number, z: number): number {
    return openWorld.heightAt(this.f, Math.round(x * 1000), Math.round(z * 1000)) * MM;
  }

  ground(x: number, z: number): number {
    return this.f.ground[this.vertex(x, z)]!;
  }

  coast(x: number, z: number): number {
    return this.ch.coast[this.vertex(x, z)]! * MM;
  }

  slope(x: number, z: number): number {
    return this.surface.slope[this.vertex(x, z)]!;
  }

  /** Metres from the nearest road's edge (negative on it). */
  roadEdge(x: number, z: number): number {
    return this.surface.roads.edge[this.vertex(x, z)]!;
  }

  /** The way to the sea from (x, z): down the coast distance's slope (unit), or null where it's flat. */
  seaward(x: number, z: number): [number, number] | null {
    const gx = this.coast(x + 2, z) - this.coast(x - 2, z);
    const gz = this.coast(x, z + 2) - this.coast(x, z - 2);
    const len = Math.hypot(gx, gz);
    return len < 1e-3 ? null : [-gx / len, -gz / len];
  }

  /* ---- what may not be dressed */

  private blockStructures(): Uint8Array {
    const f = this.f;
    const cell = f.cellMilli * MM;
    const ox = f.originXMilli * MM;
    const oz = f.originZMilli * MM;
    const blocked = new Uint8Array(f.cellsX * f.cellsZ);
    const mark = (minX: number, maxX: number, minZ: number, maxZ: number): void => {
      const ix0 = Math.max(0, Math.floor((minX - ox) / cell));
      const ix1 = Math.min(f.cellsX - 1, Math.floor((maxX - ox) / cell));
      const iz0 = Math.max(0, Math.floor((minZ - oz) / cell));
      const iz1 = Math.min(f.cellsZ - 1, Math.floor((maxZ - oz) / cell));
      for (let iz = iz0; iz <= iz1; iz += 1) for (let ix = ix0; ix <= ix1; ix += 1) blocked[iz * f.cellsX + ix] = 1;
    };
    for (const s of this.ch.structures) {
      const odd = s.facing % 2 === 1;
      const margin = 0.6;
      const hw = (odd ? s.d : s.w) / 2000 + margin;
      const hd = (odd ? s.w : s.d) / 2000 + margin;
      mark(s.x * MM - hw, s.x * MM + hw, s.z * MM - hd, s.z * MM + hd);
    }
    for (const p of this.ch.piers) {
      const r = p.halfWidth * MM + 1;
      mark(Math.min(p.a.x, p.b.x) * MM - r, Math.max(p.a.x, p.b.x) * MM + r, Math.min(p.a.z, p.b.z) * MM - r, Math.max(p.a.z, p.b.z) * MM + r);
    }
    for (const lift of this.ch.traversal.lifts) {
      if (lift.area.shape !== "box") continue;
      const a = lift.area;
      mark(a.minX * MM - 1.5, a.maxX * MM + 1.5, a.minZ * MM - 1.5, a.maxZ * MM + 1.5);
    }
    // The Rocket Dock's floor and ramps (the Frostwarden's arena).
    mark(-20, 20, -352, -308);
    return blocked;
  }

  private isBlocked(x: number, z: number): boolean {
    const f = this.f;
    const cell = f.cellMilli * MM;
    const ix = Math.floor((x - f.originXMilli * MM) / cell);
    const iz = Math.floor((z - f.originZMilli * MM) / cell);
    if (ix < 0 || iz < 0 || ix >= f.cellsX || iz >= f.cellsZ) return true;
    return this.blocked[iz * f.cellsX + ix] === 1;
  }

  private static key(x: number, z: number): number {
    return Math.floor(x / 16) * 4096 + Math.floor(z / 16);
  }

  private addSpot(map: Map<number, Spot[]>, s: Spot): void {
    const reach = Math.ceil(s.r / 16);
    const bx = Math.floor(s.x / 16);
    const bz = Math.floor(s.z / 16);
    for (let dx = -reach; dx <= reach; dx += 1) {
      for (let dz = -reach; dz <= reach; dz += 1) {
        const k = (bx + dx) * 4096 + (bz + dz);
        const list = map.get(k) ?? [];
        list.push(s);
        map.set(k, list);
      }
    }
  }

  private near(map: Map<number, Spot[]>, x: number, z: number, r: number): boolean {
    const list = map.get(Dresser.key(x, z));
    if (!list) return false;
    for (const s of list) if (Math.hypot(s.x - x, s.z - z) < s.r + r) return true;
    return false;
  }

  private reserve(): void {
    const ch = this.ch;
    const add = (x: number, z: number, r: number) => this.addSpot(this.reserved, { x, z, r });
    const start = ch.spawns.start;
    add(start.x * MM, start.z * MM, 3);
    for (const b of ch.spawns.beacons) add(b.x * MM, b.z * MM, 3.4);
    for (const v of ch.spawns.vehicles) add(v.x * MM, v.z * MM, 4);
    for (const i of ch.objects.interactables) add(i.pos.x * MM, i.pos.z * MM, 2.2);
    for (const p of [...ch.objects.crates, ...ch.objects.barrels]) add(p.x * MM, p.z * MM, 1.4);
    for (const fr of ch.objects.fragments) add(fr.x * MM, fr.z * MM, 1.5);
    const tr = ch.traversal;
    for (const l of tr.ladders) add(l.x * MM, l.z * MM, 2.5);
    for (const p of tr.pads) add(p.x * MM, p.z * MM, p.radius * MM + 1.8);
    for (const z of tr.ziplines) {
      add(z.a.x * MM, z.a.z * MM, 2.2);
      add(z.b.x * MM, z.b.z * MM, 2.2);
    }
    for (const t of ch.trials) add(t.start.x * MM, t.start.z * MM, 7);
  }

  /**
   * Whether a prop of radius r may stand at (x, z): on the field, off the structures and roads,
   * clear of what's reserved and of the props already placed, and on open land the sim agrees
   * is open (no solid within a body's radius, not water, not too steep).
   */
  free(x: number, z: number, r: number, roadClear = 1.5, land = true): boolean {
    if (!this.inside(x, z)) return false;
    if (this.isBlocked(x, z)) return false;
    if (this.roadEdge(x, z) < roadClear + r * 0.5) return false;
    if (this.near(this.reserved, x, z, r) || this.near(this.taken, x, z, r * 0.9)) return false;
    if (land) {
      const footing = openWorld.groundFooting(this.ch.world, Math.round(x * 1000), Math.round(z * 1000));
      if (footing !== openWorld.FOOTING.land) return false;
    }
    return true;
  }

  /** Places a prop (its y the ground's unless given) and marks its room taken. */
  put(kind: PropKind, x: number, z: number, yaw: number, r = 1, opts: { y?: number; scale?: number } = {}): void {
    const y = opts.y ?? this.height(x, z);
    this.props.push({ kind, x, y, z, yaw, scale: opts.scale ?? 1, keep: Math.floor(hash2(Math.round(x * 10), Math.round(z * 10), 77) * 1000) });
    this.addSpot(this.taken, { x, z, r });
  }

  /** `put` at the first free spot at or near (x, z) (rings out to `reach` m); false when there's none. */
  near_put(kind: PropKind, x: number, z: number, yaw: number, r: number, reach = 4, roadClear = 1.5): boolean {
    for (let ring = 0; ring <= reach; ring += 1) {
      const n = ring === 0 ? 1 : 8;
      for (let k = 0; k < n; k += 1) {
        const a = (k / n) * Math.PI * 2 + ring;
        const px = x + Math.cos(a) * ring;
        const pz = z + Math.sin(a) * ring;
        if (this.free(px, pz, r, roadClear)) {
          this.put(kind, px, pz, yaw, r);
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Candidates on a grid over an area (each jittered by hashes of its cell), kept by `pick`:
   * it returns the kind to put (and its radius and yaw) or null.
   */
  scatter(area: Area, step: number, salt: number, pick: (x: number, z: number, roll: number) => { kind: PropKind; r: number; yaw: number; y?: number; land?: boolean; roadClear?: number } | null, cap = Infinity): number {
    const minX = area.minX ?? area.x - area.r!;
    const maxX = area.maxX ?? area.x + area.r!;
    const minZ = area.minZ ?? area.z - area.r!;
    const maxZ = area.maxZ ?? area.z + area.r!;
    let placed = 0;
    for (let gz = Math.floor(minZ / step); gz * step <= maxZ; gz += 1) {
      for (let gx = Math.floor(minX / step); gx * step <= maxX; gx += 1) {
        if (placed >= cap) return placed;
        const x = (gx + 0.15 + 0.7 * hash2(gx, gz, salt)) * step;
        const z = (gz + 0.15 + 0.7 * hash2(gx, gz, salt + 1)) * step;
        if (area.r !== undefined && Math.hypot(x - area.x, z - area.z) > area.r) continue;
        if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
        const choice = pick(x, z, hash2(gx, gz, salt + 2));
        if (!choice) continue;
        if (!this.free(x, z, choice.r, choice.roadClear ?? 1.5, choice.land ?? true)) continue;
        this.put(choice.kind, x, z, choice.yaw, choice.r, { y: choice.y });
        placed += 1;
      }
    }
    return placed;
  }

  /** Marks room taken without a prop (a piece's pole stands there). */
  claim(x: number, z: number, r: number): void {
    this.addSpot(this.taken, { x, z, r });
  }

  piece(id: string, range: PropRange, build: (kit: Kit) => void): void {
    this.pieces.push({ id, range, build });
  }
}

/** A facing's outward step (0 +z south, 1 +x east, 2 -z north, 3 -x west). */
const FACES: readonly (readonly [number, number])[] = [
  [0, 1],
  [1, 0],
  [0, -1],
  [-1, 0],
];
const pickOf = <T>(list: readonly T[], roll: number): T => list[Math.min(list.length - 1, Math.floor(roll * list.length))]!;
const yawToward = (dx: number, dz: number): number => Math.atan2(dx, dz);
const r2 = (x: number, z: number, salt: number) => hash2(Math.round(x * 7), Math.round(z * 7), salt);

/* ------------------------------------------------------------------ pieces */

/** A catenary from a to b (world m), sagging `sag` m, with glowing bulbs every ~1 m. */
function festoon(k: Kit, a: Vector3, b: Vector3, sag: number, poles: boolean): void {
  const len = a.distanceTo(b);
  const n = Math.max(4, Math.round(len));
  const at = (t: number): [number, number, number] => [a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t - sag * 4 * t * (1 - t), a.z + (b.z - a.z) * t];
  const bulbs = [TOY.warmHot, TOY.warm, TOY.coralLight, TOY.warmHot, "#9fe8ff"];
  for (let i = 0; i < n; i += 1) {
    bar(k.matte, at(i / n), at((i + 1) / n), 0.018, PAINT.black);
    const p = at((i + 0.5) / n);
    blob(k.glow, p[0], p[1] - 0.09, p[2], 0.055, 0.075, 0.055, bulbs[i % bulbs.length]!);
  }
  if (poles) {
    for (const p of [a, b]) {
      tube(k.metal, [p.x, p.y - 4.4, p.z], [p.x, p.y + 0.15, p.z], 0.05, "#394874");
      k.matte.add(box(), xf(I, { p: [p.x, p.y - 4.35, p.z], s: [0.3, 0.12, 0.3] }), PAINT.concreteDark);
    }
  }
}

/** A cable lying along the ground through `points` (world m), a few cm up, wandering a little. */
function groundCable(d: Dresser, k: Kit, points: readonly [number, number][], radius = 0.022, paint: string = "#202c55"): void {
  for (let s = 0; s + 1 < points.length; s += 1) {
    const [x0, z0] = points[s]!;
    const [x1, z1] = points[s + 1]!;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(len / 1.5));
    let prev: [number, number, number] | null = null;
    for (let i = 0; i <= n; i += 1) {
      const t = i / n;
      const wob = Math.sin(t * Math.PI * 3 + s) * 0.18 * Math.sin(t * Math.PI);
      const x = x0 + (x1 - x0) * t - ((z1 - z0) / len) * wob;
      const z = z0 + (z1 - z0) * t + ((x1 - x0) / len) * wob;
      const p: [number, number, number] = [x, d.height(x, z) + radius + 0.01, z];
      if (prev) tube(k.matte, prev, p, radius, paint, 5);
      prev = p;
    }
  }
}

/** A pipe run on sleepers through `points` (world m) at `lift` over the ground: two pipes side by side. */
function pipeRun(d: Dresser, k: Kit, points: readonly [number, number][], lift: number, paints: readonly string[]): void {
  for (let s = 0; s + 1 < points.length; s += 1) {
    const [x0, z0] = points[s]!;
    const [x1, z1] = points[s + 1]!;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const nx = -(z1 - z0) / len;
    const nz = (x1 - x0) / len;
    const n = Math.max(1, Math.round(len / 3));
    for (let i = 0; i < n; i += 1) {
      const ta = i / n;
      const tb = (i + 1) / n;
      const ax = x0 + (x1 - x0) * ta;
      const az = z0 + (z1 - z0) * ta;
      const bx = x0 + (x1 - x0) * tb;
      const bz = z0 + (z1 - z0) * tb;
      const ya = d.height(ax, az) + lift;
      const yb = d.height(bx, bz) + lift;
      paints.forEach((paint, p) => {
        const o = (p - (paints.length - 1) / 2) * 0.32;
        tube(k.metal, [ax + nx * o, ya, az + nz * o], [bx + nx * o, yb, bz + nz * o], p === 0 ? 0.12 : 0.09, paint, 8);
      });
      // A sleeper under each joint.
      const yaw = Math.atan2(nx, nz);
      k.matte.add(box(), xf(I, { p: [ax, ya - lift / 2 - 0.02, az], r: [0, yaw, 0], s: [0.25, lift + 0.04, 0.9] }), PAINT.concreteDark);
    }
  }
}

/** Stripes painted on the ground along a polyline: alternating yellow and black dashes `width` wide. */
function hazardLine(d: Dresser, k: Kit, points: readonly [number, number][], width: number, dash = 0.9, colours: readonly string[] = [TOY.yellow, PAINT.black]): void {
  for (let s = 0; s + 1 < points.length; s += 1) {
    const [x0, z0] = points[s]!;
    const [x1, z1] = points[s + 1]!;
    const len = Math.hypot(x1 - x0, z1 - z0);
    const n = Math.max(1, Math.round(len / dash));
    const yaw = Math.atan2(x1 - x0, z1 - z0);
    for (let i = 0; i < n; i += 1) {
      const t = (i + 0.5) / n;
      const x = x0 + (x1 - x0) * t;
      const z = z0 + (z1 - z0) * t;
      k.matte.add(box(), xf(I, { p: [x, d.height(x, z) + 0.025, z], r: [0, yaw, 0], s: [width, 0.02, len / n] }), colours[i % colours.length]!);
    }
  }
}

/** A flat strip on the ground from a to b (world m), `width` across. */
function groundStrip(d: Dresser, k: Kit, a: [number, number], b: [number, number], width: number, paint: string, lift = 0.022): void {
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const n = Math.max(1, Math.round(len / 6));
  const yaw = Math.atan2(b[0] - a[0], b[1] - a[1]);
  for (let i = 0; i < n; i += 1) {
    const t = (i + 0.5) / n;
    const x = a[0] + (b[0] - a[0]) * t;
    const z = a[1] + (b[1] - a[1]) * t;
    k.matte.add(box(), xf(I, { p: [x, d.height(x, z) + lift, z], r: [0, yaw, 0], s: [width, 0.02, len / n + 0.02] }), paint);
  }
}

/* ------------------------------------------------------------------ the districts */

function crashBeach(d: Dresser): void {
  const sea = (x: number, z: number): number => {
    const s = d.seaward(x, z) ?? [0.6, 0.8];
    // Feet to the sea: the kit's head end (+z) away from it.
    return yawToward(-s[0], -s[1]);
  };
  const tents: PropKind[] = ["tent-coral", "tent-blue", "tent-yellow"];
  const sledges: PropKind[] = ["sledge-coral", "sledge-yellow", "sledge-blue"];
  const camps = (area: Area, salt: number, cap: number) => {
    let made = 0;
    d.scatter(area, 14, salt, (x, z, roll) => {
      if (made >= cap || d.ground(x, z) !== G.sand) return null;
      const c = d.coast(x, z);
      if (c < 7 || c > 36 || roll > 0.6 || !d.free(x, z, 0.9, 1.5)) return null;
      const yaw = sea(x, z);
      made += 1;
      // The fire first, then a tent behind it, logs to sit on and what's lying about.
      d.put("campfire", x, z, roll * 6, 0.8);
      const cos = Math.cos(yaw);
      const sin = Math.sin(yaw);
      const side = (o: number, fwd: number): [number, number] => [x + cos * o + sin * fwd, z - sin * o + cos * fwd];
      const [tx, tz] = side(0.4, 3.4);
      if (d.free(tx, tz, 1.5, 1.5)) d.put(roll < 0.12 ? "igloo" : pickOf(tents, r2(x, z, 4)), tx, tz, yaw + Math.PI, 1.5);
      for (const o of [-1.7, 1.7]) {
        const [lx, lz] = side(o, 0.2);
        if (d.free(lx, lz, 0.6, 1.5)) d.put("log-seat", lx, lz, yaw + Math.PI / 2 + (r2(lx, lz, 6) - 0.5) * 0.5, 0.6);
      }
      const extra = r2(x, z, 9);
      const [ex, ez] = side(-2.9, 2.2);
      if (!d.free(ex, ez, 1.0, 1.5)) return null;
      if (extra < 0.3) d.put("snow-yeti", ex, ez, yaw + Math.PI + 0.4, 0.6);
      else if (extra < 0.6) d.put(pickOf(sledges, extra * 7), ex, ez, yaw + extra * 5, 1.1);
      else if (extra < 0.8) d.put("snowballs", ex, ez, extra * 9, 0.4);
      return null;
    });
  };
  camps({ x: 305, z: 372, r: 62 }, 401, 9);
  camps({ x: 380, z: 414, r: 42 }, 431, 4);

  // Skis by the huts, a rack by the pier, sledges and fishing holes down on the ice.
  const skis: PropKind[] = ["skis-coral", "skis-yellow", "skis-blue"];
  for (const [x, z] of [[343, 357], [298, 392], [358, 346]] as const) d.near_put(pickOf(skis, r2(x, z, 1)), x, z, sea(x, z) + Math.PI, 0.5, 5);
  d.near_put("ski-rack", 329, 385, sea(329, 385) + Math.PI / 2, 1.6, 6);
  d.scatter({ x: 352, z: 398, r: 34 }, 6, 461, (x, z, roll) => {
    const c = d.coast(x, z);
    if (c < 1.5 || c > 6 || roll > 0.5) return null;
    return { kind: roll < 0.25 ? "fishing-hole" : pickOf(sledges, roll * 2), r: 1.4, yaw: sea(x, z) + Math.PI / 2 + (roll - 0.25) };
  }, 4);
  // A cairn of prayer flags on the tide line, and the tea stall behind the huts.
  d.scatter({ x: 322, z: 388, r: 30 }, 7, 471, (x, z) => {
    const c = d.coast(x, z);
    return c > 7 && c < 13 ? { kind: "flag-cairn", r: 1.2, yaw: sea(x, z) + Math.PI } : null;
  }, 1);
  d.near_put("tea-stall", 274, 372, yawToward(1, 0.4), 3.2, 10);
  // Flotsam along the tide line.
  d.scatter({ x: 330, z: 390, r: 115 }, 5, 481, (x, z, roll) => {
    const g = d.ground(x, z);
    if (g !== G.sand && g !== G.wetSand) return null;
    const c = d.coast(x, z);
    if (c < 0.4 || c > 7 || roll > 0.45) return null;
    return { kind: roll < 0.22 ? "driftwood" : roll < 0.32 ? "buoy" : "planks", r: 1.2, yaw: roll * 31 };
  });
}

function motorPool(d: Dresser): void {
  // A tyre wall and the garage's clutter at its south end, by the Coast Road's way in.
  for (let k = 0; k < 6; k += 1) d.near_put(k % 2 ? "tyre-stack" : "tyre-pile", 341 + k * 1.6, 82.5 + (k % 2) * 0.4, k, 0.7, 1, 1);
  d.near_put("workbench", 352, 72, Math.PI, 1.3, 3, 1.5);
  d.near_put("tool-cart", 355, 75, 0.4, 0.8, 3, 1.5);
  d.near_put("drums-b", 346, 76, 1.2, 0.9, 3, 1.5);
  // Car lifts at the hangar doors (their posts across the car's way in, from the west).
  for (const z of [14, 34, 56]) d.near_put("car-lift", 336.5, z, Math.PI / 2, 2.1, 3, 0.5);
  // Between and beside the hangars: tyres, drums, carts, workbenches.
  const yard: PropKind[] = ["tyre-stack", "tyre-pile", "drums-a", "drums-b", "drums-c", "tool-cart", "workbench", "pallets", "tyre-stack", "jerry-cans"];
  d.scatter({ x: 0, z: 0, minX: 268, maxX: 372, minZ: -4, maxZ: 84 }, 5.5, 501, (x, z, roll) => {
    if (roll > 0.42) return null;
    const kind = pickOf(yard, roll / 0.42);
    return { kind, r: kind === "workbench" ? 1.3 : 1.0, yaw: Math.round(r2(x, z, 3) * 4) * (Math.PI / 2) + (r2(x, z, 4) - 0.5) * 0.3, roadClear: 2 };
  });
  // Jerry cans by the fuel pumps; drums round the tanks.
  for (const [x, z] of [[302.5, 33], [302.5, 45]] as const) d.near_put("jerry-cans", x, z, Math.PI / 2, 0.6, 2);
  for (const [x, z] of [[306, 18], [303, 76], [290, 63]] as const) d.near_put(pickOf(["drums-a", "drums-b", "drums-c"] as const, r2(x, z, 2)), x, z, r2(x, z, 3) * 6, 0.9, 3);
  // Oil stains on the apron and where the cars wait.
  d.scatter({ x: 0, z: 0, minX: 270, maxX: 370, minZ: 0, maxZ: 82 }, 5, 511, (x, z, roll) => (roll < 0.2 ? { kind: "oil-stain", r: 1.0, yaw: roll * 40, roadClear: -1.5 } : null));
  for (const v of d.ch.spawns.vehicles) {
    if (v.district !== "motor-pool") continue;
    const x = v.x * MM + 0.6;
    const z = v.z * MM - 0.4;
    d.put("oil-stain", x, z, r2(x, z, 1) * 6, 0.1, { scale: 0.8 });
  }
  d.scatter({ x: 0, z: 0, minX: 270, maxX: 370, minZ: 0, maxZ: 82 }, 9, 521, (x, z, roll) => (roll < 0.1 ? { kind: "cone", r: 0.4, yaw: roll * 40, roadClear: 0.8 } : null));
}

function containerYard(d: Dresser): void {
  // The lanes between the rows of stacks: tyre tracks and yellow lane lines, cones at their ends.
  const rows = [183, 194, 205, 216, 227, 238];
  const blocks: [number, number][] = [
    [4, 48],
    [72, 116],
  ];
  d.piece("yard-lanes", "mid", (k) => {
    for (const z0 of rows) {
      const lane = z0 + 5.5;
      for (const [x0, x1] of blocks) {
        for (const o of [-1.35, 1.35]) groundStrip(d, k, [x0, lane + o], [x1, lane + o], 0.55, "#6474a0", 0.021);
        for (const o of [-2.9, 2.9]) groundStrip(d, k, [x0, lane + o], [x1, lane + o], 0.14, TOY.yellow, 0.024);
      }
    }
    // A hatched box under the crane.
    const c = { x: 95, z: 255 };
    hazardLine(d, k, [[c.x - 6, c.z - 6], [c.x + 6, c.z - 6], [c.x + 6, c.z + 6], [c.x - 6, c.z + 6], [c.x - 6, c.z - 6]], 0.35);
  });
  for (const z0 of rows) {
    const lane = z0 + 5.5;
    for (const x of [2.5, 50, 70, 118]) {
      d.near_put("cone", x, lane - 1.6, 0, 0.4, 1, 0.5);
      d.near_put("cone", x, lane + 1.6, 0, 0.4, 1, 0.5);
    }
  }
  d.scatter({ x: 0, z: 0, minX: 0, maxX: 120, minZ: 172, maxZ: 268 }, 8, 551, (x, z, roll) => {
    if (roll > 0.2) return null;
    return { kind: pickOf(["pallets", "drums-a", "drums-c", "pallets", "cable-reel", "generator"] as const, roll / 0.2), r: 1.2, yaw: Math.round(roll * 40) * (Math.PI / 2), roadClear: 2 };
  });
}

function crewQuarters(d: Dresser): void {
  // String lights across Launch Avenue between its lamps, and an X over the square.
  const lamp = (x: number, z: number) => new Vector3(x, d.height(x, z) + 4.35, z);
  d.piece("crew-festoons", "tall", (k) => {
    const pairs: [number, number, number, number][] = [
      [44.7, -33.1, 31, -30.5],
      [41.5, -50.8, 27.7, -48.2],
      [48.4, -8.9, 34.5, -7.3],
      [50.5, 8.9, 36.6, 10.6],
      [44.7, -33.1, 41.5, -50.8],
      [31, -30.5, 27.7, -48.2],
    ];
    for (const [ax, az, bx, bz] of pairs) festoon(k, lamp(ax, az), lamp(bx, bz), 0.6, false);
  });
  const corners: [number, number][] = [];
  for (const [x, z] of [[52.5, -31], [71.5, -49], [71.5, -31], [52.5, -49]] as const) {
    for (let ring = 0; ring <= 3; ring += 1) {
      const px = x + (ring % 2 ? 1 : -1) * ring * 0.7;
      const pz = z + (ring > 1 ? 1 : 0) * ring * 0.7;
      if (d.free(px, pz, 0.4, 1)) {
        corners.push([px, pz]);
        d.claim(px, pz, 0.4);
        break;
      }
    }
  }
  if (corners.length === 4) {
    d.piece("square-festoons", "tall", (k) => {
      const top = (p: [number, number]) => new Vector3(p[0], d.height(p[0], p[1]) + 4.4, p[1]);
      festoon(k, top(corners[0]!), top(corners[1]!), 0.8, true);
      festoon(k, top(corners[2]!), top(corners[3]!), 0.8, true);
    });
  }
  // Benches round the fountain, facing it.
  for (let k = 0; k < 4; k += 1) {
    const a = (k / 4) * Math.PI * 2 + Math.PI / 4;
    const x = 62 + Math.cos(a) * 6.2;
    const z = -40 + Math.sin(a) * 6.2;
    d.near_put("bench", x, z, yawToward(62 - x, -40 - z), 1.0, 1, 1);
  }
  // At each house: bikes and pots by the door, a washing line round the back.
  for (const s of d.ch.structures) {
    if (s.district !== "crew-quarters" || s.kind !== "house") continue;
    const [fx, fz] = FACES[s.facing]!;
    const cx = s.x * MM;
    const cz = s.z * MM;
    const half = (s.d * MM) / 2;
    const width = (s.w * MM) / 2;
    const front = half + 0.9;
    const tx = -fz;
    const tz = fx;
    const face = yawToward(fx, fz);
    const roll = r2(cx, cz, 11);
    for (const side of [-1, 1]) {
      const x = cx + fx * front + tx * side * 1.1;
      const z = cz + fz * front + tz * side * 1.1;
      if (r2(x, z, 12) < 0.75) d.near_put(pickOf(["pot-green", "pot-coral", "pot-yellow"] as const, r2(x, z, 13)), x, z, 0, 0.35, 1, 0.2);
    }
    if (roll < 0.6) {
      const x = cx + fx * front + tx * (width - 0.6);
      const z = cz + fz * front + tz * (width - 0.6);
      d.near_put(pickOf(["bike-coral", "bike-teal", "bike-yellow"] as const, roll / 0.6), x, z, face + Math.PI / 2 + 0.1, 0.7, 2, 0.4);
    }
    if (roll > 0.35) {
      const back = half + 3.5;
      const x = cx - fx * back;
      const z = cz - fz * back;
      const yaw = face + Math.PI / 2;
      const ends = [-3, 3].map((o) => [x + Math.cos(yaw) * o, z - Math.sin(yaw) * o] as const);
      if (d.free(x, z, 1.2, 2.5) && ends.every(([ex, ez]) => d.free(ex, ez, 0.4, 2))) d.put(pickOf(["washing-line-a", "washing-line-b", "washing-line-c"] as const, roll), x, z, yaw, 3.2);
    }
  }
  // Picnic tables and bins about the village.
  const village: Area = { x: 40, z: -20, r: 62 };
  d.scatter(village, 11, 601, (x, z, roll) => (roll < 0.2 ? { kind: "picnic-table", r: 1.6, yaw: roll * 15, roadClear: 3 } : null), 7);
  d.scatter(village, 13, 611, (x, z, roll) => (roll < 0.18 ? { kind: roll < 0.08 ? "bin" : "bench", r: 0.9, yaw: roll * 40, roadClear: 1.2 } : null), 8);
}

function signalHill(d: Dresser): void {
  const hill = { x: -240, z: -20 };
  // Cables from the mast's foot to the shed, the antenna, the lookout and the beacon's kit.
  d.piece("hill-cables", "mid", (k) => {
    groundCable(d, k, [[-244.2, -11.5], [-247, -18], [-249.5, -22.6]]);
    groundCable(d, k, [[-243.8, -10.4], [-237, -9.6], [-230.6, -8.6]]);
    groundCable(d, k, [[-243.8, -9.6], [-235, -7], [-227.6, -9.4]], 0.018, "#2c3965");
    groundCable(d, k, [[-244.2, -12.2], [-240, -18], [-235.6, -23.4]]);
  });
  const clutter: [PropKind, number][] = [
    ["yagi", 0.8],
    ["yagi", 0.8],
    ["tripod-dish", 1.0],
    ["junction-box", 0.5],
    ["junction-box", 0.5],
    ["junction-box", 0.5],
    ["solar-panel", 1.2],
    ["solar-panel", 1.2],
  ];
  clutter.forEach(([kind, r], i) => {
    for (let t = 0; t < 12; t += 1) {
      const a = i * 2.39 + t * 0.53;
      const rad = (kind === "junction-box" ? 6 : 12) + (t % 4) * 2.5;
      const x = hill.x + Math.cos(a) * rad;
      const z = hill.z + Math.sin(a) * rad;
      if (d.free(x, z, r, 1.5)) {
        d.put(kind, x, z, kind === "solar-panel" ? Math.PI : yawToward(x - hill.x, z - hill.z), r);
        break;
      }
    }
  });
  // Ice crystals down its slopes (and thinner over the snowfields).
  const crystals: PropKind[] = ["crystals-a", "crystals-b", "crystals-c"];
  d.scatter({ x: hill.x, z: hill.z, r: 150 }, 4.5, 621, (x, z, roll) => {
    const g = d.ground(x, z);
    if (g !== G.grass && g !== G.dirt) return null;
    if (d.slope(x, z) > 0.75) return null;
    const meadow = valueNoise(x, z, 30, 623);
    if (roll > meadow * 0.7) return null;
    return { kind: pickOf(crystals, valueNoise(x, z, 18, 627)), r: 0.5, yaw: roll * 20, roadClear: 0.8 };
  });
  d.scatter({ x: 0, z: 0, r: 520 }, 13, 631, (x, z, roll) => {
    if (Math.hypot(x - hill.x, z - hill.z) < 150) return null;
    const g = d.ground(x, z);
    if (g !== G.grass || d.slope(x, z) > 0.6) return null;
    const meadow = valueNoise(x, z, 45, 633);
    if (meadow < 0.6 || roll > (meadow - 0.6) * 1.6) return null;
    return { kind: pickOf(crystals, valueNoise(x, z, 22, 637)), r: 0.5, yaw: roll * 20, roadClear: 1 };
  });
}

function pumpStation(d: Dresser): void {
  const rect: Area = { x: 0, z: 0, minX: -186, maxX: -114, minZ: -237, maxZ: -163 };
  // Between the two tanks, where the pipeline comes in: racks, a vessel, valves, a vent, a generator.
  d.near_put("pipe-rack", -119, -213, 0, 3.4, 3, 1.5);
  d.near_put("pressure-vessel", -118, -191, Math.PI / 2, 2, 3, 1.5);
  d.near_put("valve-stand", -129, -205, 0.6, 0.9, 2, 1);
  d.near_put("valve-stand", -129, -199, 2.1, 0.9, 2, 1);
  d.near_put("generator", -137, -212, Math.PI / 2, 1.4, 3, 1.5);
  if (d.near_put("steam-vent", -141, -194, 0.3, 1, 3, 1)) {
    const v = d.props[d.props.length - 1]!;
    d.plumes.push({ x: v.x, y: v.y + 0.3, z: v.z });
  }
  d.scatter(rect, 9, 701, (x, z, roll) => (roll < 0.45 ? { kind: "pipe-rack", r: 3.4, yaw: Math.round(roll * 10) % 2 ? 0 : Math.PI / 2, roadClear: 2 } : null), 5);
  d.scatter(rect, 7, 711, (x, z, roll) => (roll < 0.35 ? { kind: "valve-stand", r: 0.9, yaw: roll * 18, roadClear: 1.5 } : null), 6);
  d.scatter(rect, 11, 721, (x, z, roll) => (roll < 0.4 ? { kind: "pressure-vessel", r: 2.0, yaw: Math.round(roll * 10) % 2 ? 0 : Math.PI / 2, roadClear: 2 } : null), 2);
  const vents = d.scatter(rect, 8, 731, (x, z, roll) => (roll < 0.3 ? { kind: "steam-vent", r: 1.0, yaw: roll * 18, roadClear: 1 } : null), 4);
  const placed = d.props.slice(d.props.length - vents);
  for (const v of placed) d.plumes.push({ x: v.x, y: v.y + 0.3, z: v.z });
  d.scatter(rect, 6, 741, (x, z, roll) => (roll < 0.22 ? { kind: "puddle", r: 1.2, yaw: roll * 30, roadClear: -2 } : null), 12);
  d.scatter(rect, 7, 751, (x, z, roll) => (roll < 0.25 ? { kind: pickOf(["drums-a", "drums-b", "junction-box", "jerry-cans", "generator", "cable-reel"] as const, roll / 0.25), r: 1.0, yaw: roll * 30, roadClear: 1.5 } : null), 14);
}

function basaltCoast(d: Dresser): void {
  const beach = (x: number, z: number) => Math.hypot(x - 320, z - 380) < 130;
  // Basalt columns on the rocky shore, standing out of the shallows too.
  d.scatter({ x: 0, z: 0, r: 520 }, 8, 801, (x, z, roll) => {
    if (beach(x, z)) return null;
    const c = d.coast(x, z);
    if (c < -5 || c > 5) return null;
    const g = d.ground(x, z);
    const rocky = g === G.rock || g === G.seabed || d.slope(x, z) > 0.5;
    if (!rocky) return null;
    const band = valueNoise(x, z, 40, 803);
    if (roll > band * 0.75) return null;
    const y = d.height(x, z);
    if (y < d.water - 2.2) return null;
    return { kind: pickOf(["basalt-a", "basalt-b", "basalt-c"] as const, r2(x, z, 805)), r: 1.8, yaw: roll * 30, y, land: false, roadClear: 3 };
  });
  // Rock pools above the tide line.
  d.scatter({ x: 0, z: 0, r: 520 }, 12, 811, (x, z, roll) => {
    if (beach(x, z)) return null;
    const c = d.coast(x, z);
    if (c < 0.8 || c > 7 || roll > 0.3) return null;
    const g = d.ground(x, z);
    if (g !== G.rock && g !== G.wetSand && g !== G.sand) return null;
    return { kind: "rock-pool", r: 1.6, yaw: roll * 30, roadClear: 3 };
  });
  // Kelp off the rocky coasts, floating at the surface.
  d.scatter({ x: 0, z: 0, r: 560 }, 9, 821, (x, z, roll) => {
    if (beach(x, z)) return null;
    const depth = d.water - d.height(x, z);
    if (depth < 0.6 || depth > 6) return null;
    const c = d.coast(x, z);
    if (c > -3 || c < -45) return null;
    if (roll > valueNoise(x, z, 35, 823) * 0.6) return null;
    return { kind: "kelp", r: 1.5, yaw: roll * 30, y: d.water + 0.005, land: false, roadClear: 0 };
  });
  // Driftwood on the other beaches.
  d.scatter({ x: 0, z: 0, r: 520 }, 7, 831, (x, z, roll) => {
    if (beach(x, z)) return null;
    const g = d.ground(x, z);
    if (g !== G.sand && g !== G.wetSand) return null;
    const c = d.coast(x, z);
    if (c < 0.4 || c > 8 || roll > 0.35) return null;
    return { kind: roll < 0.24 ? "driftwood" : roll < 0.28 ? "buoy" : "planks", r: 1.2, yaw: roll * 31 };
  });
}

function launchPlaza(d: Dresser): void {
  const centre = { x: 0, z: -340 };
  // Floodlight towers at the plaza's corners, lamp banks to its middle.
  for (const [x, z] of [[-50, -254], [50, -256], [-50, -432], [50, -432]] as const) d.near_put("flood-tower", x, z, yawToward(centre.x - x, centre.z - z), 1.2, 6, 2);
  // Barriers along the dock's rim, east and west (its ramps run north and south).
  for (const x of [-21.5, 21.5]) for (const z of [-342, -336.5, -331, -325.5, -320, -314.5]) d.near_put("jersey", x, z, Math.PI / 2, 1.0, 1, 1);
  // Barriers lining the avenue from the gate to the dock, and two more floodlights by it.
  for (const x of [-7.5, 7.5]) for (let z = -252; z >= -300; z -= 6) d.near_put("jersey", x, z, Math.PI / 2, 1.0, 1, 0.5);
  for (const [x, z] of [[-14, -300], [14, -296], [-34, -378], [36, -372]] as const) d.near_put("flood-tower", x, z, yawToward(-x, -340 - z), 1.2, 4, 2);
  // The launch crew's kit about the plaza: fuel carts, generators, cable reels.
  d.scatter({ x: 0, z: 0, minX: -55, maxX: 55, minZ: -436, maxZ: -262 }, 8, 911, (x, z, roll) => {
    if (roll > 0.22) return null;
    return { kind: pickOf(["fuel-cart", "generator", "cable-reel", "fuel-cart", "jersey"] as const, roll / 0.22), r: 1.8, yaw: Math.round(roll * 40) * (Math.PI / 2) + (roll - 0.1), roadClear: 2 };
  });
  d.piece("plaza-lines", "mid", (k) => {
    // Fuel lines from the tanks along the east side to the pads by the rocket.
    pipeRun(d, k, [[34, -301], [27, -301], [27, -385], [30, -389]], 0.28, [PAINT.steel, TOY.yellow]);
    pipeRun(d, k, [[34, -312.5], [25, -312.5]], 0.28, [PAINT.steel]);
    // Hazard stripes round the dock's rim (gaps for its ramps) and along the gate's line.
    hazardLine(d, k, [[-6, -309.5], [-19, -309.5], [-19, -350.5], [-6, -350.5]], 0.45);
    hazardLine(d, k, [[6, -309.5], [19, -309.5], [19, -350.5], [6, -350.5]], 0.45);
    hazardLine(d, k, [[-30, -238.5], [-11, -238.5]], 0.45);
    hazardLine(d, k, [[11, -238.5], [30, -238.5]], 0.45);
  });
  // The gantry's work lamps up its rocket face and its back, a red light on top.
  const gantry = d.ch.structures.find((s) => s.kind === "gantry");
  if (gantry) {
    const gx = gantry.x * MM;
    const gz = gantry.z * MM;
    const base = gantry.y * MM;
    const half = Math.max(gantry.w, gantry.d) * MM * 0.5;
    const top = base + gantry.h * MM;
    for (let y = base + 8; y < top - 3; y += 9) {
      for (const dz of [-half * 0.6, half * 0.6]) {
        d.put("work-lamp", gx - half - 0.15, gz + dz, -Math.PI / 2, 0.01, { y });
        d.put("work-lamp", gx + half + 0.15, gz + dz, Math.PI / 2, 0.01, { y: y + 4 });
      }
    }
    for (const [ox, oz] of [[-1, -1], [1, 1]] as const) d.put("aviation-light", gx + ox * half * 0.8, gz + oz * half * 0.8, 0, 0.01, { y: top + 0.1 });
  }
  d.scatter({ x: 0, z: 0, minX: -55, maxX: 55, minZ: -436, maxZ: -246 }, 9, 901, (x, z, roll) => (roll < 0.1 ? { kind: pickOf(["cone", "drums-a", "pallets", "cone", "junction-box"] as const, roll / 0.1), r: 0.9, yaw: roll * 40, roadClear: 1.5 } : null));
}

function lighthouse(d: Dresser): void {
  d.near_put("bench", 326, -346, Math.PI / 2, 1, 3, 1);
  d.near_put("planks", 344, -330, 0.4, 1, 3, 1);
  d.near_put("buoy", 332, -322, 0, 0.6, 3, 1);
}

function beacons(d: Dresser): void {
  for (const b of d.ch.spawns.beacons) {
    const x = b.x * MM;
    const z = b.z * MM;
    // Turn the kit so its cabinet (2.75 m east) and panel (2.7 m west) stand on open ground.
    let yaw = 0;
    for (let k = 0; k < 8; k += 1) {
      const a = (k * Math.PI) / 4;
      const cab = [x + Math.cos(a) * 2.75, z - Math.sin(a) * 2.75] as const;
      const pan = [x - Math.cos(a) * 2.7, z + Math.sin(a) * 2.7] as const;
      const ok = (p: readonly [number, number]) => openWorld.groundFooting(d.ch.world, Math.round(p[0] * 1000), Math.round(p[1] * 1000)) === openWorld.FOOTING.land && d.roadEdge(p[0], p[1]) > 0.5;
      if (ok(cab) && ok(pan)) {
        yaw = a;
        break;
      }
    }
    d.put("beacon-kit", x, z, yaw, 3.2);
  }
}

/* ------------------------------------------------------------------ the roads */

function insideDistrict(d: Dresser, x: number, z: number, pad = 0): boolean {
  return d.ch.districts.some((dist) => Math.hypot(dist.centre.x * MM - x, dist.centre.z * MM - z) < dist.radius * MM + pad);
}

function roadside(d: Dresser): void {
  const MAX_RAIL = 44;
  for (const road of d.ch.roads) {
    const n = road.xs.length;
    if (n < 2) continue;
    const half = (road.halfWidthMilli + road.shoulderMilli) * MM;
    const paved = road.surface === "asphalt";
    const every = paved ? 46 : 28;
    let next = every * 0.5;
    let side = 1;
    // Rails: runs of samples where the ground falls away beside the road.
    let run = null as { side: number; pts: [number, number, number][] } | null;
    let railIndex = 0;
    const flush = () => {
      if (run && run.pts.length >= 3) {
        const pts = run.pts;
        const s = run.side;
        d.piece(`rail-${road.id}-${railIndex++}`, "mid", (k) => guardRail(k, pts, s));
      }
      run = null;
    };
    for (let i = 0; i < n; i += 1) {
      const x = road.xs[i]! * MM;
      const z = road.zs[i]! * MM;
      const y = road.ys[i]! * MM;
      const s = road.ss[i]! * MM;
      const j = Math.min(n - 1, i + 1);
      const k = Math.max(0, i - 1);
      let tx = (road.xs[j]! - road.xs[k]!) * MM;
      let tz = (road.zs[j]! - road.zs[k]!) * MM;
      const tl = Math.hypot(tx, tz) || 1;
      tx /= tl;
      tz /= tl;
      // Left of travel: (-tz, tx).
      const nx = -tz;
      const nz = tx;
      if (s >= next && !insideDistrict(d, x, z, 6)) {
        const off = half + (paved ? 1.1 : 0.7);
        const px = x + nx * off * side;
        const pz = z + nz * off * side;
        const kind: PropKind = paved ? "street-lamp" : "bollard";
        // The lamp's arm reaches over the road.
        if (d.free(px, pz, 0.5, 0.4)) d.put(kind, px, pz, yawToward(-nx * side, -nz * side), 0.6);
        next = s + every;
        side = -side;
      }
      // A guard rail where the ground 4 m past the shoulder lies 2.5 m under the road.
      let railSide = 0;
      for (const sd of [1, -1]) {
        const ox = x + nx * (half + 4) * sd;
        const oz = z + nz * (half + 4) * sd;
        if (!d.inside(ox, oz, 2)) continue;
        const drop = y - d.height(ox, oz);
        if (drop > 2.5 && d.height(ox, oz) > d.water - 50) railSide = sd;
      }
      if (railSide !== 0 && !insideDistrict(d, x, z, -10)) {
        const rx = x + nx * (half + 0.45) * railSide;
        const rz = z + nz * (half + 0.45) * railSide;
        const ry = Math.max(y, d.height(rx, rz));
        if (!run || run.side !== railSide || run.pts.length * 4 > MAX_RAIL) {
          const last = run?.side === railSide ? run.pts[run.pts.length - 1] : undefined;
          flush();
          run = { side: railSide, pts: last ? [last] : [] };
        }
        run!.pts.push([rx, ry, rz]);
      } else flush();
    }
    flush();
  }
}

/** A W-beam guard rail through `pts` (world m): posts every ~2 m, the rail at 0.7 m. */
function guardRail(k: Kit, pts: readonly [number, number, number][], _side: number): void {
  for (let i = 0; i + 1 < pts.length; i += 1) {
    const a = pts[i]!;
    const b = pts[i + 1]!;
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    const posts = Math.max(1, Math.round(len / 2));
    for (let p = 0; p < posts; p += 1) {
      const t = p / posts;
      const x = a[0] + (b[0] - a[0]) * t;
      const y = a[1] + (b[1] - a[1]) * t;
      const z = a[2] + (b[2] - a[2]) * t;
      k.metal.add(box(), xf(I, { p: [x, y + 0.3, z], s: [0.1, 1.0, 0.1] }), PAINT.steelDark);
    }
    const yaw = Math.atan2(b[0] - a[0], b[2] - a[2]);
    const mid: [number, number, number] = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + 0.68, (a[2] + b[2]) / 2];
    const pitch = Math.atan2(b[1] - a[1], len);
    k.metal.add(box(), xf(I, { p: mid, r: [-pitch, yaw, 0], s: [0.06, 0.32, len + 0.05] }), (p) => colourOf(Math.abs(p.y - mid[1]) < 0.05 ? PAINT.steelDark : "#8997bd"));
  }
}

/* ------------------------------------------------------------------ the air */

/**
 * Signal Hill's height-fog: banks of mist in a ring round its flanks, between about 18 and 40 m
 * up, wherever the ground under a bank is well below it (so it hangs in the air off the slope).
 */
function hillMist(d: Dresser): Dressing["mist"] {
  const out: Dressing["mist"] = [];
  const hill = { x: -240, z: -20 };
  for (let k = 0; k < 110; k += 1) {
    const a = k * 2.399963;
    const r = 42 + 110 * hash2(k, 3, 951);
    const x = hill.x + Math.cos(a) * r;
    const z = hill.z + Math.sin(a) * r;
    if (!d.inside(x, z, 20)) continue;
    const y = 16 + 26 * hash2(k, 5, 953);
    const ground = d.height(x, z);
    if (ground > y - 5 || ground < d.water - 1) continue;
    out.push({ x, y, z, size: 32 + 26 * hash2(k, 7, 955), phase: hash2(k, 9, 957) });
  }
  return out;
}

/** The gulls: over the sea stacks, the sea caves, West Bay, Meltwater Cove, the lighthouse and the pier. */
const FLOCKS: Dressing["flocks"] = [
  { x: 405, y: 30, z: -320, radius: 22, count: 7 },
  { x: -345, y: 26, z: -370, radius: 26, count: 6 },
  { x: -395, y: 18, z: 125, radius: 30, count: 6 },
  { x: 372, y: 15, z: 410, radius: 24, count: 6 },
  { x: 338, y: 40, z: -342, radius: 14, count: 4 },
  { x: 350, y: 12, z: 386, radius: 12, count: 3 },
];

/* ------------------------------------------------------------------ the chapter */

export function dressChapter(ch: Chapter, surface: Surface): Dressing {
  const d = new Dresser(ch, surface);
  beacons(d);
  crashBeach(d);
  motorPool(d);
  containerYard(d);
  crewQuarters(d);
  signalHill(d);
  pumpStation(d);
  launchPlaza(d);
  lighthouse(d);
  roadside(d);
  basaltCoast(d);
  // Cold air off the cracked ice.
  const wreck = ch.structures.find((s) => s.kind === "block" && s.block === "wreck");
  if (wreck) d.plumes.push({ x: wreck.x * MM - 2.2, y: wreck.y * MM + 2.2, z: wreck.z * MM });
  return { props: d.props, pieces: d.pieces, plumes: d.plumes, mist: hillMist(d), flocks: FLOCKS };
}
