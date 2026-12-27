/** Public API of the session layer. Import from "@/game/session", not from its files. */
export { SCENE_STALL_MS, useBattleEvents, useMatchSession, useQualityPreset, useReducedMotion, useRenderFrameRef } from "./hooks";
export { KNOCKED_SECONDS, OUTRO_SECONDS } from "./match-loop";
export { QUALITY_PRESETS, resolveQualityTier } from "./quality";
export { extendSceneWait, getActiveLoop, markSceneDrawn, markSceneReady, renderFrameRef } from "./runtime";
export { useGameStore } from "./store";
