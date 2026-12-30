/**
 * The game store: screen state machine, squad selection, settings, the latest HUD
 * snapshot and a short event feed. Per-frame data never goes through here; it lives in
 * renderFrameRef (runtime.ts).
 *
 * Read with selectors, e.g. `useGameStore((s) => s.hud?.secondsLeft)`, so a component
 * only re-renders when its slice changes.
 */
import { takeRankedSeed } from "../account/ranked";
import type { CommandKind, Strategy } from "@lofi/game-core";
import { create } from "zustand";
import { createJSONStorage, persist, type StateStorage } from "zustand/middleware";
import type {
  BattleResult,
  BattleSetup,
  CharacterId,
  DraftLineup,
  FeedItem,
  HudSnapshot,
  MatchEvent,
  QualityTier,
  ScreenId,
  Settings,
} from "../contracts";
import { DEFAULT_OPPONENT_ID, HOUSE_CREWS } from "../data/house-crews";
import { detectQualityTier } from "./quality";
import { fullDraft, newBattle, playerSquad } from "./battle-setup";
import { getActiveLoop } from "./runtime";

/** Allowed screen transitions. Anything else is ignored. */
const SCREEN_FLOW: Record<ScreenId, readonly ScreenId[]> = {
  menu: ["squad"],
  squad: ["menu", "battle"],
  battle: ["results", "menu"],
  results: ["battle", "squad", "menu"],
};

function canGoTo(from: ScreenId, to: ScreenId): boolean {
  return SCREEN_FLOW[from].includes(to);
}

const FEED_LIMIT = 8;

export interface GameState {
  screen: ScreenId;
  /** The squad being built on the squad screen, in slot order. */
  draft: DraftLineup;
  /** House crew id of the chosen opponent. */
  opponentId: string;
  settings: Settings;
  /** From a quick device check at startup; used when settings.quality is "auto". */
  detectedQuality: QualityTier;
  /** True once the in-battle FPS probe has refined detectedQuality (once per session). */
  qualityProbed: boolean;
  /** The battle being played or just played. */
  battle: BattleSetup | null;
  hud: HudSnapshot | null;
  feed: FeedItem[];
  result: BattleResult | null;

  /** Guarded by SCREEN_FLOW. Prefer the specific actions below. */
  goTo(screen: ScreenId): void;
  openSquad(): void;
  /** Puts `id` in `slot`; if it's already in another slot the two swap. */
  pickCharacter(slot: 0 | 1 | 2, id: CharacterId): void;
  setOpponent(id: string): void;
  /**
   * Squad screen or results -> battle. `strategy` is the player's plan (checked with
   * parseStrategy); without one the lineup's default plan is used. False (and no change)
   * if the draft isn't full or the strategy is invalid.
   */
  startBattle(strategy?: Strategy): boolean;
  /** Results -> battle with the same squads and a new seed. */
  rematch(): void;
  /** Forwards to the active match loop. False when the loop refuses (cooldown, not live). */
  sendCommand(kind: CommandKind): boolean;
  setPaused(paused: boolean): void;
  /** Battle -> menu without a result. */
  quitBattle(): void;
  updateSettings(patch: Partial<Settings>): void;
  /**
   * The battle scene's FPS probe result, applied when the scene unmounts (a tier change
   * remounts the Canvas, so never mid-battle). Only the first call per session counts.
   */
  applyProbedQuality(tier: QualityTier): void;

  /** Loop -> store. */
  publishHud(snapshot: HudSnapshot, events: MatchEvent[]): void;
  /** Loop -> store when the outro ends: battle -> results. */
  finishBattle(result: BattleResult): void;
}

let nextFeedId = 1;

/**
 * localStorage behind two guards. persist writes on every set(), and the HUD publishes
 * ten times a second, so unchanged values are skipped. A full or blocked storage
 * (private mode, quota) must never throw out of set() into the match loop.
 */
const lastWritten = new Map<string, string>();
const safeLocalStorage: StateStorage = {
  getItem(name) {
    try {
      return localStorage.getItem(name);
    } catch {
      return null;
    }
  },
  setItem(name, value) {
    if (lastWritten.get(name) === value) return;
    lastWritten.set(name, value);
    try {
      localStorage.setItem(name, value);
    } catch {
      // Preferences just don't persist this session.
    }
  },
  removeItem(name) {
    lastWritten.delete(name);
    try {
      localStorage.removeItem(name);
    } catch {
      // Nothing to remove.
    }
  },
};

const DEFAULT_SETTINGS: Settings = {
  quality: "auto",
  sound: true,
  music: true,
  ambience: 1,
  reducedMotion: false,
  haptics: true,
  padVibration: true,
  actionCamera: true,
};

/** A saved settings object may hold a setting this version doesn't have: keep only the ones it does. */
function knownSettings(saved: Partial<Settings> | undefined): Partial<Settings> {
  return Object.fromEntries(Object.entries(saved ?? {}).filter(([key]) => key in DEFAULT_SETTINGS));
}

export const useGameStore = create<GameState>()(
  persist(
    (set, get) => ({
      screen: "menu",
      // Every visit starts from zero: no characters picked until the player chooses them.
      draft: [null, null, null],
      opponentId: DEFAULT_OPPONENT_ID,
      // reducedMotion is the player's own choice; the device preference applies on top of it
      // live (useReducedMotion), so it isn't copied in here.
      settings: { ...DEFAULT_SETTINGS },
      detectedQuality: detectQualityTier(),
      qualityProbed: false,
      battle: null,
      hud: null,
      feed: [],
      result: null,

      goTo(screen) {
        if (canGoTo(get().screen, screen)) set({ screen });
      },
      openSquad() {
        get().goTo("squad");
      },
      pickCharacter(slot, id) {
        const draft = [...get().draft] as DraftLineup;
        const existing = draft.indexOf(id);
        if (existing >= 0 && existing !== slot) draft[existing] = draft[slot];
        draft[slot] = id;
        set({ draft });
      },
      setOpponent(id) {
        if (HOUSE_CREWS.some((crew) => crew.id === id)) set({ opponentId: id });
      },
      startBattle(strategy) {
        const { screen, draft, opponentId } = get();
        const lineup = fullDraft(draft);
        if (!lineup || !canGoTo(screen, "battle")) return false;
        const squad = playerSquad(lineup, strategy);
        if (!squad) return false;
        set({
          screen: "battle",
          battle: newBattle(squad, opponentId, takeRankedSeed("battle") ?? undefined),
          hud: null,
          feed: [],
          result: null,
        });
        return true;
      },
      rematch() {
        const { screen, battle } = get();
        if (!battle || !canGoTo(screen, "battle")) return;
        // Same squads, same rival, new seed.
        set({
          screen: "battle",
          battle: newBattle(battle.squads[0], battle.squads[1].id, takeRankedSeed("battle") ?? undefined),
          hud: null,
          feed: [],
          result: null,
        });
      },
      sendCommand(kind) {
        return getActiveLoop()?.command(kind) ?? false;
      },
      setPaused(paused) {
        getActiveLoop()?.setPaused(paused);
      },
      quitBattle() {
        if (get().screen !== "battle") return;
        set({ screen: "menu", battle: null, hud: null, feed: [], result: null });
      },
      updateSettings(patch) {
        set({ settings: { ...get().settings, ...patch } });
      },
      applyProbedQuality(tier) {
        if (get().qualityProbed) return;
        set({ qualityProbed: true, detectedQuality: tier });
      },
      publishHud(snapshot, events) {
        if (events.length === 0) {
          set({ hud: snapshot });
          return;
        }
        const items = events.map((event) => ({ id: nextFeedId++, event }));
        set({ hud: snapshot, feed: [...get().feed, ...items].slice(-FEED_LIMIT) });
      },
      finishBattle(result) {
        const { screen, battle } = get();
        if (screen !== "battle" || battle?.id !== result.setupId) return;
        set({ screen: "results", result });
      },
    }),
    {
      name: "lofi.game.v1",
      version: 1,
      storage: createJSONStorage(() => safeLocalStorage),
      // Only preferences persist; a battle never resumes after a reload, and the squad
      // starts empty on every visit.
      partialize: (state) => ({ settings: state.settings, opponentId: state.opponentId }),
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<Pick<GameState, "settings" | "opponentId">>;
        return {
          ...current,
          settings: { ...current.settings, ...knownSettings(saved.settings) },
          opponentId: typeof saved.opponentId === "string" ? saved.opponentId : current.opponentId,
        };
      },
    },
  ),
);
