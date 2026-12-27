/**
 * The open world's sound manifest (apps/web/public/audio/open-world/manifest.json, written by the
 * assets pipeline; the contract is the audio spec): one entry per id, its group, its files'
 * base URL (plus .m4a), how many variants (<id>-1 … <id>-N), its loop points,
 * its length, the trim to apply (dB) and, for an engine loop, the RPM it was recorded at. An entry
 * may instead alias another id's files at a scaled rate (optional `alias` and `rateScale`).
 *
 * Pure: parsing (tolerant: a bad entry is dropped, never the whole file), the URL of a variant, a
 * variant picked at random without repeating the last one, dB to gain.
 */
import { asset } from "@/game/asset";

export type SoundGroup = "music" | "radio" | "sting" | "vehicle" | "ambience" | "foley" | "object" | "combat";
const SOUND_GROUPS: readonly SoundGroup[] = ["music", "radio", "sting", "vehicle", "ambience", "foley", "object", "combat"];

export interface SoundEntry {
  group: SoundGroup;
  /** URL without the extension, e.g. "/audio/open-world/vehicle/veh-skid". */
  base: string;
  /** 1: one file; N > 1: <base>-1 … <base>-N. */
  variants: number;
  loop: boolean;
  /** Seconds, for loops (loopEnd 0: the whole file). */
  loopStart: number;
  loopEnd: number;
  /** Seconds (0: unknown). */
  duration: number;
  /** The trim the runtime applies, dB. */
  gainDb: number;
  /** Engine loops: the RPM the loop was "recorded" at (0: unknown). */
  rpmRef: number;
  /** Set when this id plays another id's files (the pipeline's stand-in for a take that failed QC). */
  alias?: string;
  /** The playback-rate factor an alias asks for (1: none). For an engine loop it is already folded into rpmRef. */
  rateScale?: number;
}

export interface SoundManifest {
  version: number;
  sounds: Readonly<Record<string, SoundEntry>>;
}

export const EMPTY_MANIFEST: SoundManifest = Object.freeze({ version: 1, sounds: Object.freeze({}) });

export const MANIFEST_URL = asset("/audio/open-world/manifest.json");

const num = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/** The manifest from its JSON (already parsed); entries that don't fit the contract are left out. */
export function parseManifest(json: unknown): SoundManifest {
  if (!json || typeof json !== "object") return EMPTY_MANIFEST;
  const raw = (json as { sounds?: unknown }).sounds;
  if (!raw || typeof raw !== "object") return EMPTY_MANIFEST;
  const sounds: Record<string, SoundEntry> = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    if (!value || typeof value !== "object") continue;
    const v = value as Record<string, unknown>;
    const group = v.group as SoundGroup;
    if (!SOUND_GROUPS.includes(group) || typeof v.base !== "string" || v.base.length === 0) continue;
    const variants = Math.max(1, Math.floor(num(v.variants, 1)));
    const duration = Math.max(0, num(v.duration));
    const loopStart = Math.max(0, num(v.loopStart));
    let loopEnd = Math.max(0, num(v.loopEnd));
    if (loopEnd <= loopStart) loopEnd = 0;
    sounds[id] = {
      group,
      base: v.base.replace(/\.m4a$/i, ""),
      variants,
      loop: v.loop === true,
      loopStart,
      loopEnd,
      duration,
      gainDb: Math.max(-60, Math.min(24, num(v.gainDb))),
      rpmRef: Math.max(0, num(v.rpmRef)),
    };
  }
  // Aliases: the target's files and loop points, this id's group and trim, the rate scaled. For an
  // engine loop the scale is folded into rpmRef (rate = rpm / rpmRef × rateScale). One hop only.
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const v = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
    const alias = v.alias;
    if (typeof alias !== "string" || alias === id || !sounds[alias] || sounds[alias]!.alias) continue;
    const target = sounds[alias]!;
    const rateScale = Math.max(0.25, Math.min(4, num(v.rateScale, 1) || 1));
    sounds[id] = {
      ...target,
      group: SOUND_GROUPS.includes(v.group as SoundGroup) ? (v.group as SoundGroup) : target.group,
      gainDb: Math.max(-60, Math.min(24, num(v.gainDb, target.gainDb))),
      rpmRef: target.rpmRef > 0 ? target.rpmRef / rateScale : 0,
      alias,
      rateScale,
    };
  }
  return { version: Math.floor(num((json as { version?: unknown }).version, 1)), sounds };
}

/** The URL of variant `v` (1-based; ignored for a single file). */
export function variantUrl(entry: Pick<SoundEntry, "base" | "variants">, v: number): string {
  return asset(entry.variants > 1 ? `${entry.base}-${Math.min(entry.variants, Math.max(1, v))}.m4a` : `${entry.base}.m4a`);
}

/** A variant (1..n) at random, not the last one played when there's a choice. */
export function pickVariant(n: number, last: number, rand: () => number = Math.random): number {
  if (n <= 1) return 1;
  let v = 1 + Math.floor(rand() * (n - 1));
  if (v >= last) v += 1;
  return Math.min(n, Math.max(1, v));
}

export const dbToGain = (db: number): number => Math.pow(10, db / 20);
