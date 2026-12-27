/**
 * The open world's save (game-core campaign/save.ts) in the browser's localStorage, one per
 * owner: `lofi.campaign.open.ch1.v2:<owner>`. No React, no three.js.
 *
 * - `loadOpenSave`: the chapter's state from the owner's save (game-core `restore`). A save that
 *   isn't JSON or isn't a save starts fresh and says so quietly (`note: "corrupt"`); storage that
 *   refuses to be read starts fresh too.
 * - `writeOpenSave`: `snapshot` as JSON; never throws (a full or blocked storage just says false).
 * - `clearOpenSave`: Restart chapter.
 */
import { campaign } from "@lofi/game-core";

const OPEN_SAVE_PREFIX = "lofi.campaign.open.ch1.v2";

/** The storage calls a save needs (localStorage, or a stand-in in tests). */
export type SaveStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function openSaveKey(owner: string): string {
  return `${OPEN_SAVE_PREFIX}:${owner}`;
}

export type LoadNote = "fresh" | "restored" | "corrupt" | "blocked";

export interface LoadedSave {
  state: campaign.CampaignWorldState;
  /** Progress across chapters, written back with every save. */
  progress: campaign.CampaignProgress;
  note: LoadNote;
}

const NO_PROGRESS: campaign.CampaignProgress = { unlocked: 0, selected: 0, cleared: [], checkpoints: [] };

function progressOf(save: campaign.CampaignSaveV2): campaign.CampaignProgress {
  return { unlocked: save.unlocked, selected: save.selected, cleared: [...save.cleared], checkpoints: [...save.checkpoints] };
}

/** The owner's chapter state: their save restored, or a new game. */
export function loadOpenSave(chapter: campaign.ChapterWorld, owner: string, storage: SaveStorage | null): LoadedSave {
  let raw: string | null = null;
  try {
    raw = storage?.getItem(openSaveKey(owner)) ?? null;
  } catch {
    return { state: campaign.createWorldState(chapter), progress: NO_PROGRESS, note: "blocked" };
  }
  if (raw === null) return { state: campaign.createWorldState(chapter), progress: NO_PROGRESS, note: "fresh" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { state: campaign.createWorldState(chapter), progress: NO_PROGRESS, note: "corrupt" };
  }
  const version = typeof parsed === "object" && parsed !== null ? (parsed as { version?: unknown }).version : undefined;
  if (version !== 3 && version !== 2) return { state: campaign.createWorldState(chapter), progress: NO_PROGRESS, note: "corrupt" };
  const save = campaign.readSave(parsed);
  return { state: campaign.restore(chapter, save), progress: progressOf(save), note: "restored" };
}

/** Writes the state's snapshot; false when storage is full or refused (never throws). */
export function writeOpenSave(chapter: campaign.ChapterWorld, owner: string, state: campaign.CampaignWorldState, progress: campaign.CampaignProgress, storage: SaveStorage | null): boolean {
  if (!storage) return false;
  try {
    storage.setItem(openSaveKey(owner), JSON.stringify(campaign.snapshot(chapter, state, progress)));
    return true;
  } catch {
    return false;
  }
}

/** Forgets the owner's open-world save (Restart chapter); false when storage refused. */
export function clearOpenSave(owner: string, storage: SaveStorage | null): boolean {
  if (!storage) return false;
  try {
    storage.removeItem(openSaveKey(owner));
    return true;
  } catch {
    return false;
  }
}

/** The page's localStorage, or null where it can't be reached (a sandboxed frame, privacy settings). */
export function browserStorage(): SaveStorage | null {
  try {
    return typeof window !== "undefined" ? window.localStorage : null;
  } catch {
    return null;
  }
}
