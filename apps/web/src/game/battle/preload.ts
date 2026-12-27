/** Warms the battle while you pick a crew, so it starts fast. No three.js here: safe for the menu. */
import { prefetchBattleModels } from "../actors/prefetch";

let scene: Promise<unknown> | null = null;

export function preloadBattle(): void {
  // The 3D chunk (three.js, R3F, drei; it also preloads the arena's models), then what the battle
  // has to make on the main thread, in idle moments.
  scene ??= import("./BattleScene").then(({ warmBattle }) => warmBattle()).catch(() => {
    scene = null;
  });
  prefetchBattleModels();
}
