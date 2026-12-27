/**
 * The story's client side, the pure half (no React, no three.js): what the crew's tags, the
 * dialogue sheet, the quest tracker, the compass, the world marker, the journal, the workbench
 * and the chapter's ending show, from game-core's story API (campaign/story.ts, npcs.ts,
 * dialogue.ts, quests.ts, upgrades.ts).
 *
 *   compass      headings (compassDegrees, compassOffset, compassTicks) and the objective and the
 *                lit beacons on the strip, clamped to its ends (stripPlace); distances in words
 *   marker       the world marker: on screen where its point projects, or clamped to the screen's
 *                edge (with the way to turn) when it is off it or behind you (placeMarker); it
 *                fades out as you reach it (markerOpacity)
 *   tracker      the tracked quest's name, its current objective and its count (trackerView)
 *   toasts       quest-start, quest-stage and quest-complete (questToast)
 *   journal      the quests split into active and done (journalGroups), the lore (the audio logs
 *                heard, then game-core's lore entries unlocked: loreEntries), the crew
 *                (crewEntries); completion is game-core's own (campaign.completion)
 *   crew         who has something new to say (hasNewToSay: the conversation talking would open
 *                hasn't been heard)
 *   dialogue     the line typing out (typedLength), the camera framing the speaker (talkShot)
 *   ending       the chapter's closing shot (endingShot, ENDING) and its numbers (playTime)
 *   staff skins  the cosmetics' colours (staffSkin)
 *   the staff    whether Lofi has it yet (hasStaff: chapter 1 starts with it in the ice's
 *                hatch, STAFF_PICKUP's talk point, until you take it)
 *
 * Distances in the sim are mm; everything here hands out metres. Angles: a view yaw is the
 * input/mapping.ts convention (0 looks +z, π/2 looks +x); compass degrees are 0 north (-z), 90
 * east (+x).
 */
import { campaign } from "@lofi/game-core";

type State = campaign.CampaignWorldState;
type Story = campaign.ChapterStory;

/* ------------------------------------------------------------------ compass */

/** A view yaw (radians) as compass degrees (0 north, 90 east), 0..360. */
export function compassDegrees(yaw: number): number {
  const d = 180 - (yaw * 180) / Math.PI;
  return ((d % 360) + 360) % 360;
}

/** Degrees wrapped to -180..180. */
export function wrapDegrees(d: number): number {
  const w = (((d + 180) % 360) + 360) % 360 - 180;
  return w === -180 ? 180 : w;
}

/** The compass degrees from (x, z) toward (tx, tz) (metres). */
export function bearingDegrees(x: number, z: number, tx: number, tz: number): number {
  return compassDegrees(Math.atan2(tx - x, tz - z));
}

/** How far right of the view's middle a heading sits (degrees, -180..180: + right). */
export function compassOffset(heading: number, view: number): number {
  return wrapDegrees(heading - view);
}

/** The strip shows this many degrees either side of the view's middle. */
export const COMPASS_SPAN = 75;
const HEADINGS: readonly { degrees: number; label: string }[] = [
  { degrees: 0, label: "N" },
  { degrees: 45, label: "NE" },
  { degrees: 90, label: "E" },
  { degrees: 135, label: "SE" },
  { degrees: 180, label: "S" },
  { degrees: 225, label: "SW" },
  { degrees: 270, label: "W" },
  { degrees: 315, label: "NW" },
];

/** A tick every 15° (a heading's letters on the eight 45° ones). */
export const COMPASS_TICKS: readonly { degrees: number; label: string | null }[] = Array.from({ length: 24 }, (_, k) => ({
  degrees: k * 15,
  label: HEADINGS.find((h) => h.degrees === k * 15)?.label ?? null,
}));

/** Where a heading goes on the strip (-1 its left end .. 1 its right), or null past the span. */
export function stripPosition(heading: number, view: number, span = COMPASS_SPAN): number | null {
  const off = compassOffset(heading, view);
  return Math.abs(off) <= span ? off / span : null;
}

/** A point on the strip that stays on it: its position clamped to the ends, and which end it is past (-1, 0, 1). */
export function stripPlace(heading: number, view: number, span = COMPASS_SPAN): { at: number; past: -1 | 0 | 1 } {
  const off = compassOffset(heading, view);
  if (off > span) return { at: 1, past: 1 };
  if (off < -span) return { at: -1, past: -1 };
  return { at: off / span, past: 0 };
}

/** A distance in words: "8 m", "240 m", "1.2 km". */
export function formatDistance(metres: number): string {
  const m = Math.max(0, metres);
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(1)} km`;
}

/* ------------------------------------------------------------------ the world marker */

export interface MarkerPlace {
  /** Where the marker's centre goes (px from the view's top left). */
  x: number;
  y: number;
  /** On the screen where its point is (not clamped to an edge). */
  onScreen: boolean;
  /** Clamped: the way to turn to it (radians, 0 straight up the screen, π/2 right). */
  angle: number;
}

export interface MarkerInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/**
 * The world marker's place for a point projected to normalised device coordinates (x, y in
 * -1..1, `behind` when it is behind the camera): on the screen inside the insets, or clamped to
 * the inset rectangle's edge along the line from the middle toward it (behind you: mirrored, so
 * it points the way to turn, and always on the edge, at the foot when straight behind).
 */
export function placeMarker(ndcX: number, ndcY: number, behind: boolean, width: number, height: number, insets: MarkerInsets, out: MarkerPlace): MarkerPlace {
  const cx = (insets.left + (width - insets.right)) / 2;
  const cy = (insets.top + (height - insets.bottom)) / 2;
  const halfW = Math.max(1, (width - insets.right - insets.left) / 2);
  const halfH = Math.max(1, (height - insets.bottom - insets.top) / 2);
  let px = ((ndcX + 1) / 2) * width;
  let py = ((1 - ndcY) / 2) * height;
  if (behind) {
    // Behind the camera the projection is mirrored through the middle.
    px = width - px;
    py = height - py;
  }
  let dx = px - cx;
  let dy = py - cy;
  const inside = !behind && Math.abs(dx) <= halfW && Math.abs(dy) <= halfH;
  if (inside) {
    out.x = px;
    out.y = py;
    out.onScreen = true;
    out.angle = 0;
    return out;
  }
  if (behind) {
    // Straight behind: at the foot of the screen. Otherwise pushed out to the edge.
    if (Math.abs(dx) < 1e-3 && Math.abs(dy) < 1e-3) dy = 1;
    if (dy < 0) dy = -dy;
  }
  const t = Math.min(Math.abs(dx) > 1e-9 ? halfW / Math.abs(dx) : Number.POSITIVE_INFINITY, Math.abs(dy) > 1e-9 ? halfH / Math.abs(dy) : Number.POSITIVE_INFINITY);
  dx *= t;
  dy *= t;
  out.x = cx + dx;
  out.y = cy + dy;
  out.onScreen = false;
  out.angle = Math.atan2(dx, -dy);
  return out;
}

/** The marker this near its point (m) is gone; it's whole from MARKER_FULL on. */
export const MARKER_GONE = 4;
export const MARKER_FULL = 12;

/** The world marker's opacity at `metres` from its point: 0 as you reach it, 1 from MARKER_FULL on. */
export function markerOpacity(metres: number): number {
  if (!Number.isFinite(metres)) return 1;
  return Math.max(0, Math.min(1, (metres - MARKER_GONE) / (MARKER_FULL - MARKER_GONE)));
}

/* ------------------------------------------------------------------ the tracker */

export interface TrackerView {
  quest: string;
  title: string;
  main: boolean;
  /** The current objective's line, and its count ("3/8") when it counts more than one. */
  text: string;
  count: string | null;
  /** The optional objectives still open ("Cut the relay feed…"). */
  optional: string[];
}

/** What the tracker shows for the tracked quest (campaign.trackedQuest), or null. */
export function trackerView(v: campaign.QuestView | null): TrackerView | null {
  if (!v) return null;
  const open = v.objectives.filter((o) => !o.done);
  const main = open.find((o) => !o.optional) ?? open[0] ?? v.objectives[0];
  return {
    quest: v.id,
    title: v.title,
    main: v.main,
    text: main?.text ?? "",
    count: main && main.of > 1 ? `${Math.min(main.progress, main.of)}/${main.of}` : null,
    optional: open.filter((o) => o.optional && o !== main).map((o) => o.text),
  };
}

export function sameTracker(a: TrackerView | null, b: TrackerView | null): boolean {
  if (a === null || b === null) return a === b;
  return a.quest === b.quest && a.title === b.title && a.main === b.main && a.text === b.text && a.count === b.count && a.optional.join("\n") === b.optional.join("\n");
}

/* ------------------------------------------------------------------ toasts */

/** The toast for a quest event (null: none; hidden quests say nothing). `quests`: the chapter's, in order. */
export function questToast(e: Pick<campaign.WorldEvent, "kind" | "index">, quests: readonly Pick<campaign.QuestDef, "title" | "hidden">[]): string | null {
  if (e.kind !== "quest-start" && e.kind !== "quest-stage" && e.kind !== "quest-complete") return null;
  const q = quests[e.index];
  if (!q || q.hidden) return null;
  if (e.kind === "quest-start") return `New quest · ${q.title}`;
  if (e.kind === "quest-stage") return `Quest updated · ${q.title}`;
  return `Quest complete · ${q.title}`;
}

/* ------------------------------------------------------------------ the journal */

export interface JournalGroups {
  active: campaign.JournalEntry[];
  done: campaign.JournalEntry[];
}

/** The journal's quests, the ones under way first (the tracked one at their head), then the ones done; main before side within each. */
export function journalGroups(entries: readonly campaign.JournalEntry[], tracked: string | null = null): JournalGroups {
  const active = entries.filter((e) => e.status === "active");
  const done = entries.filter((e) => e.status === "complete");
  const t = active.findIndex((e) => e.id === tracked);
  if (t > 0) active.unshift(...active.splice(t, 1));
  return { active, done };
}

export interface LoreEntry {
  id: string;
  kind: "log" | "lore";
  title: string;
  /** Where it was found (a district's name), or who it came from (a name); null neither. */
  where: string | null;
  /** The entry's text (an audio log has none yet). */
  text: string | null;
}

/**
 * The lore: the audio logs heard (in the order heard, with where they were), then the chapter's
 * lore entries unlocked (game-core loreJournal: Boulder's decodes, the beacon network), with who
 * they came from.
 */
export function loreEntries(
  logs: readonly { id: string; title: string; district: string | null }[],
  districts: readonly { id: string; name: string }[],
  heard: readonly string[],
  lore: readonly { id: string; title: string; text: string; from: string | null }[],
  names: Readonly<Record<string, { name: string }>>,
): LoreEntry[] {
  const out: LoreEntry[] = [];
  for (const id of heard) {
    const log = logs.find((l) => l.id === id);
    if (!log) continue;
    out.push({ id, kind: "log", title: log.title, where: districts.find((d) => d.id === log.district)?.name ?? null, text: null });
  }
  for (const l of lore) out.push({ id: l.id, kind: "lore", title: l.title, where: l.from ? (names[l.from]?.name ?? null) : null, text: l.text });
  return out;
}

export interface CrewEntry {
  id: string;
  name: string;
  role: string;
  characterId: string | null;
  met: boolean;
  /** Where they are now (their spot's label), null when they aren't anywhere (absent). */
  where: string | null;
}

/** The crew for the journal: everyone with a body (and a recording once heard), met or not, in the chapter's order. */
export function crewEntries(story: Pick<Story, "npcs">, state: Pick<State, "story">): CrewEntry[] {
  const out: CrewEntry[] = [];
  story.npcs.forEach((npc, i) => {
    const st = state.story.npcs[i];
    if (!st || npc.kind === "prop") return;
    if (npc.kind === "recording" && !st.met) return;
    out.push({ id: npc.id, name: npc.name, role: npc.role, characterId: npc.characterId, met: st.met, where: st.spot >= 0 ? (npc.spots[st.spot]?.label ?? null) : null });
  });
  return out;
}

/* ------------------------------------------------------------------ the crew */

/** Whether talk point i has something you haven't heard: the conversation talking would open now hasn't had its first line seen (a prop with a use never does). */
export function hasNewToSay(story: Pick<Story, "npcs" | "dialogue">, state: State, i: number): boolean {
  const npc = story.npcs[i];
  const st = state.story.npcs[i];
  if (!npc || !st || st.spot < 0 || npc.use) return false;
  const c = campaign.pickConversation(story.dialogue, state, i);
  if (c < 0) return false;
  const conv = story.dialogue.conversations[c]!;
  const first = story.dialogue.lines[conv.first];
  return first !== undefined && !state.story.seen.includes(first.id);
}

/* ------------------------------------------------------------------ dialogue */

/** The line types out at this many characters a second. */
const TYPE_CPS = 48;

/** How many of a line's characters show `ms` after it began (all of them under reduced motion). */
export function typedLength(text: string, ms: number, cps = TYPE_CPS, reduced = false): number {
  if (reduced || !Number.isFinite(ms)) return text.length;
  return Math.max(0, Math.min(text.length, Math.floor((ms * cps) / 1000)));
}

/** A dialogue blip every this many characters typed (a space doesn't blip). */
export const BLIP_EVERY = 3;

/** A speaker's voice: the blip's playback rate (a steady pitch per speaker, lower over the radio). */
export function blipRate(speaker: string, via: campaign.LineVia | null): number {
  let h = 0;
  for (let i = 0; i < speaker.length; i += 1) h = (h * 31 + speaker.charCodeAt(i)) >>> 0;
  const rate = 1.25 + (h % 7) * 0.08;
  return via === "radio" ? rate * 0.82 : via === "recording" ? rate * 0.9 : rate;
}

/**
 * The talk shot (m): a two-shot from the side of the line between the two, TALK_DIST out from its
 * middle, slid TALK_SHIFT along it toward the listener (so the speaker's face turns to the lens),
 * the lens at TALK_LENS_Y, aimed TALK_LEAD from the middle toward the speaker at TALK_LOOK_Y (the
 * speaker a little off-centre, the listener in the frame too).
 */
export const TALK_DIST = 3.5;
export const TALK_SHIFT = 0.7;
const TALK_LEAD = 0.3;
export const TALK_LENS_Y = 1.65;
export const TALK_LOOK_Y = 1.4;

export interface Shot {
  x: number;
  y: number;
  z: number;
  tx: number;
  ty: number;
  tz: number;
}

/**
 * The camera on a conversation (m, feet in): a two-shot from `side` of the line between the
 * speaker and the listener (side 1: to the left of speaker-to-listener, -1 the right), `dist` out
 * from its middle (a wall can pull it in: the caller traces it). The reverse shot (the other one
 * speaking) takes -side, so the lens stays on the same side of the line and never crosses it.
 */
export function talkShot(speaker: { x: number; y: number; z: number }, listener: { x: number; y: number; z: number }, side: number, out: Shot, dist = TALK_DIST): Shot {
  let dx = listener.x - speaker.x;
  let dz = listener.z - speaker.z;
  const len = Math.hypot(dx, dz);
  if (len < 1e-3) {
    dx = 0;
    dz = 1;
  } else {
    dx /= len;
    dz /= len;
  }
  // Square to the line, on `side` (left of speaker-to-listener for 1: a body facing +z has its left at +x).
  const k = Math.sign(side || 1);
  const nx = dz * k;
  const nz = -dx * k;
  const mx = (speaker.x + listener.x) / 2;
  const mz = (speaker.z + listener.z) / 2;
  const my = Math.max(speaker.y, listener.y);
  out.x = mx + nx * dist + dx * TALK_SHIFT;
  out.z = mz + nz * dist + dz * TALK_SHIFT;
  out.y = my + TALK_LENS_Y;
  out.tx = mx - dx * TALK_LEAD;
  out.tz = mz - dz * TALK_LEAD;
  out.ty = my + TALK_LOOK_Y;
  return out;
}

/* ------------------------------------------------------------------ the chapter's ending */

/** The ending's beats (s from the chapter-complete event): the camera reaches the rocket, the beacon sweeps, Tashi's message, the card. */
export const ENDING = { reach: 2.4, message: 4.5, card: 10.5 } as const;

/**
 * The closing shot at `t` s (m): from where the camera was (`from`), eased out to the south-east
 * of the rocket and slowly round it, looking at its nose (`rocket`: its foot; `height`: the nose
 * over it).
 */
export function endingShot(t: number, from: Shot, rocket: { x: number; y: number; z: number }, height: number, out: Shot): Shot {
  const k = Math.max(0, Math.min(1, t / ENDING.reach));
  const ease = k * k * (3 - 2 * k);
  const orbit = 0.65 + Math.max(0, t - ENDING.reach) * 0.025;
  const dist = 120;
  const wx = rocket.x + Math.sin(orbit) * dist;
  const wz = rocket.z + Math.cos(orbit) * dist;
  const wy = rocket.y + height * 0.55;
  out.x = from.x + (wx - from.x) * ease;
  out.y = from.y + (wy - from.y) * ease;
  out.z = from.z + (wz - from.z) * ease;
  out.tx = from.tx + (rocket.x - from.tx) * ease;
  out.ty = from.ty + (rocket.y + height * 0.8 - from.ty) * ease;
  out.tz = from.tz + (rocket.z - from.tz) * ease;
  return out;
}

/** Time played in words for the card ("12:05", "1:02:05"). */
export function playTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/* ------------------------------------------------------------------ staff skins */

export interface StaffSkin {
  /** The shaft, the end caps and the end lights (and how brightly those glow). */
  shaft: string;
  caps: string;
  lights: string;
  glow: number;
}

/** The staff as it came out of the ice (staff.ts addStaffParts' own colours). */
const STANDARD_STAFF: StaffSkin = { shaft: "#b06a3a", caps: "#dfe5f2", lights: "#7cc4ff", glow: 1.1 };

const SKINS: Readonly<Record<string, StaffSkin>> = {
  "staff-standard": STANDARD_STAFF,
  "staff-beacon": { shaft: "#784928", caps: "#ffdc6b", lights: "#d4dbec", glow: 1.4 },
  "staff-unplugged": { shaft: "#1a254d", caps: "#4f5e8b", lights: "#7d8cb4", glow: 0.15 },
  "staff-yard": { shaft: "#f51800", caps: "#ffcc25", lights: "#ff6c5c", glow: 1.1 },
  "staff-signal": { shaft: "#1f4656", caps: "#b8f3ff", lights: "#4fecc1", glow: 1.3 },
  "staff-paw": { shaft: "#7d4b29", caps: "#cdd5e8", lights: "#ff9a8f", glow: 1 },
  "staff-nine-lives": { shaft: "#1e2a54", caps: "#e8ecf6", lights: "#ff6c5c", glow: 1.2 },
  "staff-racing-stripe": { shaft: "#e8ecf6", caps: "#ff3721", lights: "#ffdc6b", glow: 1.2 },
  "staff-gold-fin": { shaft: "#1f5f73", caps: "#ffd64f", lights: "#7fe3f0", glow: 1.2 },
  "staff-crew-colours": { shaft: "#ff422e", caps: "#e2e7f3", lights: "#ffd64f", glow: 1.25 },
  "staff-golden-paw": { shaft: "#89522d", caps: "#ffe48a", lights: "#ffbab3", glow: 1.35 },
};

/** A staff skin's colours (the standard staff's for one this client doesn't know). */
export function staffSkin(id: string): StaffSkin {
  return SKINS[id] ?? STANDARD_STAFF;
}

/* ------------------------------------------------------------------ the staff itself */

/** Chapter 1's talk point the staff lies at until you take it (the cracked ice). */
export const STAFF_PICKUP = "pod";

/**
 * Whether Lofi has his staff: in chapter 1 once you've taken it from the ice (game-core's
 * CH1_STAFF_FLAG, which an old save that took it already has); in any other chapter he came with it.
 */
export function hasStaff(chapterId: string, flags: readonly string[]): boolean {
  return chapterId !== "ch1" || campaign.hasFlag(flags, campaign.CH1_STAFF_FLAG);
}
