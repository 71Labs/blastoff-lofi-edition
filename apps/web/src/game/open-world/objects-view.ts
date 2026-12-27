/**
 * The open world's objects as the client sees them: pure maths over game-core's campaign objects
 * (campaign/objects.ts, interactables.ts) and the sim's state. No three.js, no React.
 *
 * - Doors: each door's leaves (`doorLeaves`): a door swings on one hinge, a gate's two leaves
 *   swing the same way from either side, the Blast Gate is one slab that sinks into the road
 *   when open and rises when shut. `leafPose` says where a leaf is for how far open it is drawn.
 *   Cracked rock (`crackedRocks`) has no leaf: it stands whole until a blast brings it down.
 * - The specials (`specials`): the outposts' crew flags (how far up: `flagRaise`), the hatches
 *   (bolted ones from their far side) and the secret tins, each standing where its interactable is.
 * - The hints at a secret (`hintsDrawn`, `hintPulse`): a crack's and a glow's faint breathing
 *   while what they give away is still shut.
 * - Levers and valves (`handles`): where each stands and which way it faces (its back to the
 *   nearest wall), and the handle's pose: a lever's arm thrown from off to on, a valve's wheel
 *   turned by a hold's progress and green once it's open.
 * - What the HUD counts (`hudCounts`), the toast and the sound for a sim event (`eventToast`,
 *   `eventCue`), which events are worth a save (`SAVE_EVENTS`), the lit beacons fast travel can
 *   reach (`travelBeacons`), and a blast's camera shake by distance (`blastShake`).
 *
 * The sim's distances are mm; everything handed out here is metres (and radians: a model's
 * rotation.y, 0 facing +z).
 */
import { campaign, openWorld } from "@lofi/game-core";

type Chapter = campaign.ChapterWorld;
type State = campaign.CampaignWorldState;

const MM = 0.001;

/* ------------------------------------------------------------------ doors */

export interface DoorLeaf {
  /** The door (an index into chapter.objects.doors). */
  door: number;
  style: campaign.DoorStyle;
  /** The hinge (a slab: its end at `a`) on the ground, metres. */
  x: number;
  y: number;
  z: number;
  /** Width across the opening, height (m). */
  w: number;
  h: number;
  /** rotation.y that lays the leaf's local +x from its hinge across the opening. */
  yaw: number;
  /** Which way it swings open (+1, -1); 0 for the Blast Gate's slab, which sinks. */
  swing: number;
}

/** A swinging leaf turns this far at full open (radians). */
export const LEAF_SWING = (100 * Math.PI) / 180;
/** The Blast Gate sinks this much more than its height (m), into the road. */
const SLAB_SINK_EXTRA = 0.15;

/** rotation.y for a model's local +x to point along (ux, uz). */
function yawAlong(ux: number, uz: number): number {
  return Math.atan2(-uz, ux);
}

/** Every door's leaves: one for a door, two for a gate (from either side, swinging the same way), a slab for the Blast Gate. */
export function doorLeaves(objects: Pick<campaign.ChapterObjects, "doors">): DoorLeaf[] {
  const out: DoorLeaf[] = [];
  objects.doors.forEach((d, door) => {
    if (d.style === "cracked") return;
    const ax = d.a.x * MM;
    const az = d.a.z * MM;
    const bx = d.b.x * MM;
    const bz = d.b.z * MM;
    const span = Math.hypot(bx - ax, bz - az);
    if (span <= 0) return;
    const ux = (bx - ax) / span;
    const uz = (bz - az) / span;
    const y = d.y * MM;
    const h = d.h * MM;
    if (d.style === "blast-gate") {
      out.push({ door, style: d.style, x: ax, y, z: az, w: span, h, yaw: yawAlong(ux, uz), swing: 0 });
    } else if (d.style === "gate") {
      out.push({ door, style: d.style, x: ax, y, z: az, w: span / 2, h, yaw: yawAlong(ux, uz), swing: 1 });
      out.push({ door, style: d.style, x: bx, y, z: bz, w: span / 2, h, yaw: yawAlong(-ux, -uz), swing: -1 });
    } else {
      out.push({ door, style: d.style, x: ax, y, z: az, w: span, h, yaw: yawAlong(ux, uz), swing: 1 });
    }
  });
  return out;
}

export interface LeafPose {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

/** Where a leaf is drawn `open` (0 shut .. 1 open) of the way. */
export function leafPose(leaf: DoorLeaf, open: number, out: LeafPose): LeafPose {
  const k = Math.max(0, Math.min(1, open));
  out.x = leaf.x;
  out.z = leaf.z;
  if (leaf.swing === 0) {
    out.y = leaf.y - k * (leaf.h + SLAB_SINK_EXTRA);
    out.yaw = leaf.yaw;
  } else {
    out.y = leaf.y;
    out.yaw = leaf.yaw + leaf.swing * LEAF_SWING * k;
  }
  return out;
}

/** A wall of cracked rock across an opening (metres): its middle on the ground, its span, height and thickness, and rotation.y laying its local +x along the span. */
export interface CrackedRock {
  door: number;
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  /** Through the opening (m): thick enough to read as rock, not a panel. */
  d: number;
  yaw: number;
}

/** The cracked rock doors (style "cracked"): each whole until a blast opens it for good. */
export function crackedRocks(objects: Pick<campaign.ChapterObjects, "doors">): CrackedRock[] {
  const out: CrackedRock[] = [];
  objects.doors.forEach((d, door) => {
    if (d.style !== "cracked") return;
    const ax = d.a.x * MM;
    const az = d.a.z * MM;
    const bx = d.b.x * MM;
    const bz = d.b.z * MM;
    const w = Math.hypot(bx - ax, bz - az);
    if (w <= 0) return;
    out.push({ door, x: (ax + bx) / 2, y: d.y * MM, z: (az + bz) / 2, w, h: d.h * MM, d: 1.4, yaw: yawAlong((bx - ax) / w, (bz - az) / w) });
  });
  return out;
}

/** How fast a drawn door follows its state (shares of the way a second): a leaf swings in ~0.7 s, the Blast Gate takes ~3 s. */
export function doorRate(style: campaign.DoorStyle): number {
  return style === "blast-gate" ? 0.34 : 1.4;
}

/** Eases `from` toward `to` (0..1) at `rate` per second, with a soft start and stop (smootherstep on the linear drive is the caller's). */
export function stepToward(from: number, to: number, rate: number, dt: number): number {
  const step = rate * Math.max(0, dt);
  return to > from ? Math.min(to, from + step) : Math.max(to, from - step);
}

/** Smoothstep (0..1), for drawing a linear drive with a soft start and stop. */
export function smooth(k: number): number {
  const t = Math.max(0, Math.min(1, k));
  return t * t * (3 - 2 * t);
}

/* ------------------------------------------------------------------ levers and valves */

export interface Handle {
  /** Its interactable (an index into chapter.objects.interactables). */
  interactable: number;
  kind: "lever" | "valve";
  x: number;
  y: number;
  z: number;
  /** rotation.y facing out from what it's mounted on (its back to the nearest wall, else north). */
  yaw: number;
}

/** rotation.y facing out from a wall by (x, z, y) mm: away from a solid within reach (m) on one side; null when none is near. */
export function mountFacing(world: Chapter["world"], x: number, z: number, y: number, reach: number): number | null {
  const dirs: [number, number][] = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];
  for (const r of [0.5, 0.9, reach]) {
    for (const [dx, dz] of dirs) {
      const px = x + Math.round(dx * r * 1000);
      const pz = z + Math.round(dz * r * 1000);
      if (openWorld.blocked(world.colliders, px, pz, 150, y + 300, y + 1500, openWorld.FLAG.move)) return Math.atan2(-dx, -dz);
    }
  }
  return null;
}

/** The levers and valves, each standing where its interactable is, facing out from its wall. */
export function handles(chapter: Pick<Chapter, "objects" | "world">): Handle[] {
  const out: Handle[] = [];
  chapter.objects.interactables.forEach((it, i) => {
    if (it.kind !== "lever" && it.kind !== "valve") return;
    const yaw = mountFacing(chapter.world, it.pos.x, it.pos.z, it.pos.y, 1.4) ?? Math.PI;
    out.push({ interactable: i, kind: it.kind, x: it.pos.x * MM, y: it.pos.y * MM, z: it.pos.z * MM, yaw });
  });
  return out;
}

/** A lever's arm, thrown this far either side of upright (radians): back when off, forward when on. */
const LEVER_THROW = (48 * Math.PI) / 180;

/** A lever's arm angle (radians about its pivot) for how far on it's drawn (0 off .. 1 on). */
export function leverAngle(on: number): number {
  return -LEVER_THROW + 2 * LEVER_THROW * smooth(on);
}

/** A valve's wheel turn (radians): a hold turns it once round as it fills; open, it rests one turn round. */
export function valveTurn(state: Pick<State, "props" | "hold">, objects: Pick<campaign.ChapterObjects, "interactables">, interactable: number): number {
  if (state.props.used[interactable] === 1) return Math.PI * 2;
  if (state.hold.target !== interactable) return 0;
  const it = objects.interactables[interactable];
  const of = it?.holdTicks ?? 1;
  return (Math.min(of, state.hold.ticks) / of) * Math.PI * 2;
}

/* ------------------------------------------------------------------ the specials */

export interface Special {
  /** Its interactable (an index into chapter.objects.interactables). */
  interactable: number;
  kind: "crew-flag" | "hatch" | "tin";
  id: string;
  x: number;
  y: number;
  z: number;
  /** rotation.y: its back to the nearest wall (a tin, a hatch's hinge side), else facing south. */
  yaw: number;
  /** Bolted from this side (a hatch worked from its other side). */
  bolted: boolean;
}

/** The crew flags, hatches and tins, each where its interactable stands. */
export function specials(chapter: Pick<Chapter, "objects" | "world">): Special[] {
  const out: Special[] = [];
  chapter.objects.interactables.forEach((it, i) => {
    if (it.kind !== "crew-flag" && it.kind !== "hatch" && it.kind !== "tin") return;
    const yaw = it.kind === "crew-flag" ? 0 : (mountFacing(chapter.world, it.pos.x, it.pos.z, it.pos.y, 1.6) ?? 0);
    out.push({ interactable: i, kind: it.kind, id: it.id, x: it.pos.x * MM, y: it.pos.y * MM, z: it.pos.z * MM, yaw, bolted: it.kind === "hatch" && it.link !== undefined });
  });
  return out;
}

/** How far up its pole a crew flag is (0 furled at the foot .. 1 at the top): raised for good once used, else as far as a hold has got. */
export function flagRaise(state: Pick<State, "props" | "hold">, objects: Pick<campaign.ChapterObjects, "interactables">, interactable: number): number {
  if (state.props.used[interactable] === 1) return 1;
  if (state.hold.target !== interactable) return 0;
  const of = objects.interactables[interactable]?.holdTicks ?? 1;
  return Math.min(1, state.hold.ticks / Math.max(1, of));
}

/** A hatch drawn open (its lid up): the way up has been taken (its flag), or it's in use now; a bolted one never. */
export function hatchOpen(state: Pick<State, "props" | "flags" | "hold">, objects: Pick<campaign.ChapterObjects, "interactables">, sp: Pick<Special, "interactable" | "bolted">): boolean {
  if (sp.bolted) return false;
  if (state.props.used[sp.interactable] === 1) return true;
  const it = objects.interactables[sp.interactable];
  return !!it && it.effects.some((e) => e.kind === "setFlag" && campaign.hasFlag(state.flags, e.flag));
}

/** How far behind a point (m, along -(sin yaw, cos yaw): the way its back faces) the nearest wall is at height y mm; null past `reach` m. */
export function wallDistance(world: Chapter["world"], x: number, z: number, y: number, yaw: number, reach: number): number | null {
  const bx = -Math.sin(yaw);
  const bz = -Math.cos(yaw);
  for (let r = 0.05; r <= reach; r += 0.05) {
    if (openWorld.blocked(world.colliders, x + Math.round(bx * r * 1000), z + Math.round(bz * r * 1000), 40, y + 300, y + 1500, openWorld.FLAG.move)) return r;
  }
  return null;
}

export interface WallLamp {
  x: number;
  y: number;
  z: number;
  /** rotation.y facing out from its wall. */
  yaw: number;
}

/**
 * Lamps on the walls round a light (x, y, z mm): out from it in eight ways, where a wall stands
 * within `reach` m, a lamp just off its face (at most `most`, at least 2 m apart).
 */
export function wallLamps(world: Chapter["world"], x: number, y: number, z: number, reach = 7, most = 4): WallLamp[] {
  const out: WallLamp[] = [];
  const floor = y - 2500;
  for (let k = 0; k < 8 && out.length < most; k += 1) {
    const a = (k / 8) * Math.PI * 2;
    const dx = Math.sin(a);
    const dz = Math.cos(a);
    for (let r = 0.5; r <= reach; r += 0.1) {
      if (!openWorld.blocked(world.colliders, x + Math.round(dx * r * 1000), z + Math.round(dz * r * 1000), 40, floor + 300, floor + 1500, openWorld.FLAG.move)) continue;
      const lx = (x + dx * (r - 0.12) * 1000) * MM;
      const lz = (z + dz * (r - 0.12) * 1000) * MM;
      if (out.every((l) => Math.hypot(l.x - lx, l.z - lz) >= 2)) out.push({ x: lx, y: y * MM, z: lz, yaw: Math.atan2(-dx, -dz) });
      break;
    }
  }
  return out;
}

/* ------------------------------------------------------------------ hints at secrets */

/** A hint drawn while its secret is shut: the cracked rock still standing, the valve not yet turned. */
export function hintsDrawn(chapter: Pick<Chapter, "objects">, state: Pick<State, "props" | "flags">): boolean[] {
  const o = chapter.objects;
  return o.hints.map((h) => {
    const door = o.doors.find((d) => d.id === h.at);
    // Shut until it opens (a blast sets its link flag; the sim opens it as the objects settle).
    if (door) return !campaign.doorOpen(door, state as State) && !(door.blast && door.link !== null && campaign.hasFlag(state.flags, door.link));
    const it = o.interactables.findIndex((x) => x.id === h.at);
    return it < 0 || state.props.used[it] !== 1;
  });
}

/** A hint's faint breathing (its alpha, 0..1): slow, never quite out, so it's there to be found but never shouts. */
export function hintPulse(time: number, phase = 0): number {
  const k = 0.5 + 0.5 * Math.sin(time * 1.9 + phase);
  return 0.35 + 0.65 * k * k;
}

/* ------------------------------------------------------------------ the HUD */

export interface HudCounts {
  hp: number;
  maxHp: number;
  flasks: number;
  maxFlasks: number;
  scrap: number;
  fragments: number;
  totalFragments: number;
  caches: number;
  totalCaches: number;
  /** The crew flags (the outposts) on the island. */
  totalOutposts: number;
}

/** How many caches and crew flags a chapter has: counted once. */
const totals = new WeakMap<object, { caches: number; flags: number }>();
function totalsOf(o: Pick<campaign.ChapterObjects, "interactables">): { caches: number; flags: number } {
  let t = totals.get(o);
  if (!t) {
    t = { caches: o.interactables.filter((it) => it.kind === "cache").length, flags: o.interactables.filter((it) => it.kind === "crew-flag").length };
    totals.set(o, t);
  }
  return t;
}

export function hudCounts(chapter: Pick<Chapter, "objects">, state: State): HudCounts {
  const o = chapter.objects;
  const inv = state.inventory;
  return {
    hp: state.player.hp,
    maxHp: o.rules.playerMaxHp,
    flasks: inv.flasks,
    maxFlasks: inv.maxFlasks,
    scrap: inv.scrap,
    fragments: inv.fragments,
    totalFragments: o.fragments.length,
    caches: inv.caches,
    totalCaches: totalsOf(o).caches,
    totalOutposts: totalsOf(o).flags,
  };
}

export function sameCounts(a: HudCounts, b: HudCounts): boolean {
  return (
    a.hp === b.hp &&
    a.maxHp === b.maxHp &&
    a.flasks === b.flasks &&
    a.maxFlasks === b.maxFlasks &&
    a.scrap === b.scrap &&
    a.fragments === b.fragments &&
    a.totalFragments === b.totalFragments &&
    a.caches === b.caches &&
    a.totalCaches === b.totalCaches &&
    a.totalOutposts === b.totalOutposts
  );
}

/** A key's name for a toast ("motor-pool" -> "Motor Pool key"). */
export function keyName(id: string): string {
  return `${id
    .split("-")
    .filter(Boolean)
    .map((w) => w[0]!.toUpperCase() + w.slice(1))
    .join(" ")} key`;
}

/** "+30 scrap, a flask": what a special's effects give (its toast's reward). */
function rewardLine(effects: readonly campaign.Effect[]): string {
  const parts: string[] = [];
  for (const e of effects) {
    if (e.kind !== "give" || e.n <= 0) continue;
    if (e.item === "scrap") parts.push(`+${e.n} scrap`);
    else if (e.item === "flasks") parts.push(e.n === 1 ? "a flask" : `${e.n} flasks`);
  }
  return parts.join(", ");
}

/**
 * The audio logs' titles by id (chapter 1's content), for the toasts; and each crew flag's: its
 * outpost's name (`outpost:<id>`) and reward (`reward:<id>`), its own message muted
 * (`quiet:<text>`: the outpost's toast says it).
 */
export function logTitles(chapter: Chapter): Map<string, string> {
  const out = new Map<string, string>();
  for (const it of chapter.objects.interactables) {
    if (it.kind !== "crew-flag") continue;
    const enc = chapter.encounters?.defs.find((d) => d.kind === "outpost" && campaign.crewFlagId(d.id) === it.id);
    if (enc) out.set(`outpost:${it.id}`, enc.name);
    out.set(`reward:${it.id}`, rewardLine(it.effects));
    for (const e of it.effects) if (e.kind === "message") out.set(`quiet:${e.text}`, "");
  }
  try {
    const defs = campaign.ch1ObjectDefs({
      structures: chapter.structures,
      climbs: chapter.climbs,
      traversal: chapter.traversal,
      piers: chapter.piers,
      standY: (x, z) => openWorld.standY(chapter.world, x, z),
    });
    for (const log of defs.logs) out.set(log.id, log.title);
  } catch {
    // Another chapter's content: the toasts say "Audio log" without a title.
  }
  return out;
}

/** The line a toast shows for a sim event (null: none). `titles`: the audio logs' by id, the camps' as camp:<id>. */
export function eventToast(e: campaign.WorldEvent, counts: Pick<HudCounts, "totalFragments" | "totalCaches"> & Partial<Pick<HudCounts, "totalOutposts">>, titles: ReadonlyMap<string, string>): string | null {
  switch (e.kind) {
    case "pickup":
      return `+${e.amount ?? 0} scrap`;
    case "fragment":
      return `Signal fragment · ${e.amount ?? 0} of ${counts.totalFragments}`;
    case "cache":
      return `Momo cache · ${e.amount ?? 0} of ${counts.totalCaches}`;
    case "beacon-lit":
      return "Beacon lit";
    case "audio-log": {
      const title = e.id ? titles.get(e.id) : undefined;
      return title ? `Audio log · ${title}` : "Audio log played";
    }
    case "message":
      // A crew flag's own line: its outpost's toast says it.
      return e.text && !titles.has(`quiet:${e.text}`) ? e.text : null;
    case "discovery":
      return e.text ? `Discovered · ${e.text}` : "Discovered";
    case "outpost": {
      const name = (e.id && titles.get(`outpost:${e.id}`)) || "Outpost";
      const reward = (e.id && titles.get(`reward:${e.id}`)) || "";
      const of = counts.totalOutposts ? ` · ${e.amount ?? 0} of ${counts.totalOutposts}` : "";
      return `${name} taken${reward ? ` · ${reward}` : ""}${of}`;
    }
    case "item":
      return e.id?.startsWith("key:") && (e.amount ?? 0) > 0 ? `Got the ${keyName(e.id.slice(4))}` : null;
    case "encounter-cleared": {
      // The camps' names come in `titles` as camp:<id> (foes-view campTitles).
      const name = (e.id && titles.get(`camp:${e.id}`)) || "Camp";
      const reward = e.amount ?? 0;
      return reward > 0 ? `${name} cleared · +${reward} scrap` : `${name} cleared`;
    }
    default:
      return null;
  }
}

/** The events a save follows (a beacon lit or rested at, loot taken for good, a door or lever moved). */
export const SAVE_EVENTS: ReadonlySet<campaign.WorldEventKind> = new Set<campaign.WorldEventKind>(["beacon-lit", "rest", "cache", "fragment", "audio-log", "door-open", "door-close", "flag", "outpost", "tin", "discovery"]);

export type ObjectCue =
  | "agent.hit"
  | "agent.knockdown"
  | "fuel.pickup"
  | "fuel.deposit"
  | "fuel.drop"
  | "move.dash"
  | "rocket.launch"
  | "ui.tap"
  | "ui.confirm"
  | "ui.back"
  | "battle.go"
  | "ability.magnet"
  | "ability.fly"
  | "shot.deflect"
  | "shot.fire"
  | "ability.freeze"
  | "battle.countdown"
  | "timer.warning"
  | "shot.confirm"
  | "battle.overtime"
  | "battle.win"
  | "fuel.spawn";

export interface CuePlay {
  cue: ObjectCue;
  volume: number;
  rate: number;
}

/** The sound for a sim event (the game's existing cues; null: none). `distance` (m) from you quietens the far ones. */
export function eventCue(e: campaign.WorldEvent, distance = 0): CuePlay | null {
  const far = Math.max(0.15, 1 - Math.max(0, distance - 6) / 60);
  switch (e.kind) {
    case "strike":
      return { cue: "move.dash", volume: 0.55, rate: 1.25 };
    case "crate-break":
      return { cue: "agent.hit", volume: 0.8 * far, rate: 0.72 };
    case "barrel-ignite":
      return { cue: "shot.deflect", volume: 0.55 * far, rate: 0.7 };
    case "explode":
      return { cue: "rocket.launch", volume: 0.95 * far, rate: 1.7 };
    case "pickup":
      return { cue: "fuel.pickup", volume: 0.7, rate: 1.1 };
    case "fragment":
      return { cue: "fuel.deposit", volume: 0.75, rate: 1.25 };
    case "cache":
    case "tin":
      return { cue: "fuel.deposit", volume: 0.8, rate: 0.9 };
    case "outpost":
      return { cue: "battle.go", volume: 0.7, rate: 1.15 };
    case "door-open":
    case "door-close":
      return { cue: "fuel.drop", volume: 0.55 * far, rate: 0.6 };
    case "door-blocked":
    case "locked":
    case "lift-no-power":
      return { cue: "ui.back", volume: 0.6, rate: 1 };
    case "hold-start":
      return { cue: "ui.tap", volume: 0.6, rate: 0.9 };
    case "flag":
      return { cue: "ui.confirm", volume: 0.6, rate: 0.85 };
    case "audio-log":
      return { cue: "ui.confirm", volume: 0.7, rate: 1 };
    case "beacon-lit":
      return { cue: "battle.go", volume: 0.8, rate: 1 };
    case "rest":
      return { cue: "fuel.deposit", volume: 0.6, rate: 0.75 };
    case "flask":
      return { cue: "ability.magnet", volume: 0.5, rate: 1.2 };
    case "fast-travel":
      return { cue: "ability.fly", volume: 0.6, rate: 1 };
    case "player-hurt":
      return { cue: "agent.hit", volume: 0.75, rate: 1 };
    case "player-down":
      return { cue: "agent.knockdown", volume: 0.9, rate: 0.8 };
    default:
      return null;
  }
}

/** Where an event happened (m), for its sound's distance and a blast's shake; null when it's yours or has no place. */
export function eventPlace(chapter: Pick<Chapter, "objects">, e: campaign.WorldEvent): { x: number; y: number; z: number } | null {
  const o = chapter.objects;
  const at = (p: { x: number; y: number; z: number } | undefined) => (p ? { x: p.x * MM, y: p.y * MM, z: p.z * MM } : null);
  switch (e.kind) {
    case "crate-break":
      return at(o.crates[e.index]);
    case "barrel-ignite":
    case "explode":
      return at(o.barrels[e.index]);
    case "door-open":
    case "door-close": {
      const d = o.doors[e.index];
      return d ? { x: ((d.a.x + d.b.x) / 2) * MM, y: d.y * MM, z: ((d.a.z + d.b.z) / 2) * MM } : null;
    }
    default:
      return null;
  }
}

/** A blast's camera shake (0..1) at `distance` m: full within 4 m, nothing past 40 m. */
export function blastShake(distance: number): number {
  const k = Math.max(0, Math.min(1, 1 - (distance - 4) / 36));
  return k * k;
}

/* ------------------------------------------------------------------ fast travel */

export interface TravelBeacon {
  /** An index into chapter.objects.beacons. */
  index: number;
  id: string;
  /** Its district's name ("Motor Pool"). */
  name: string;
}

/** The lit beacons (fast travel's destinations), in the chapter's order, by their districts' names. */
export function travelBeacons(chapter: Pick<Chapter, "objects" | "districts">, state: Pick<State, "props">): TravelBeacon[] {
  const o = chapter.objects;
  const out: TravelBeacon[] = [];
  o.beacons.forEach((b, index) => {
    if (state.props.used[b.interactable] !== 1) return;
    const district = chapter.districts.find((d) => d.id === b.district);
    out.push({ index, id: b.id, name: district?.name ?? b.name });
  });
  return out;
}

/** Fast travel can go now: on your feet (or swimming), not at the wheel, holding on or in a trial. */
export function canFastTravel(state: State): boolean {
  const mode = state.player.mode;
  return !state.trial.active && (mode === "ground" || mode === "lift" || mode === "swim");
}

/* ------------------------------------------------------------------ toasts */

export interface Toast {
  id: number;
  text: string;
  /** When it went up (ms, the caller's clock). */
  at: number;
}

/** How long a toast stays up (ms), and how many show at once. */
const TOAST_MS = 2800;
const MAX_TOASTS = 3;

/**
 * The HUD's toasts ("+5 scrap", "Beacon lit", "Saved"): pushed from anywhere, shown newest last,
 * the same line again within a moment only freshening the one up. `version` counts changes.
 */
export class ToastQueue {
  items: Toast[] = [];
  version = 0;
  private next = 1;

  push(text: string, now: number): void {
    const last = this.items[this.items.length - 1];
    if (last && last.text === text && now - last.at < 600) {
      last.at = now;
    } else {
      // The same line still up moves to the end rather than showing twice.
      this.items = this.items.filter((t) => t.text !== text);
      this.items.push({ id: this.next, text, at: now });
      this.next += 1;
      if (this.items.length > MAX_TOASTS) this.items.splice(0, this.items.length - MAX_TOASTS);
    }
    this.version += 1;
  }

  /** Drops the ones past their time; true when any went. */
  prune(now: number): boolean {
    const before = this.items.length;
    this.items = this.items.filter((t) => now - t.at < TOAST_MS);
    if (this.items.length === before) return false;
    this.version += 1;
    return true;
  }
}
