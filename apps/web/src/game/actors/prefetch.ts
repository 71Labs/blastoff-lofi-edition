/**
 * Warms the HTTP cache with the battle's character models before the 3D chunk mounts, so the
 * crews appear with the countdown instead of a moment after it. No three.js here: safe to call
 * from the crew screen.
 */
import { asset } from "@/game/asset";
const MODELS = ["/models/yeti.glb", "/models/arena/fuel_cell.glb"].map(asset);
let requested = false;

export function prefetchBattleModels(): void {
  if (requested || typeof fetch === "undefined") return;
  requested = true;
  // Low priority: never compete with the page itself. The loader reports a real failure later.
  for (const url of MODELS) fetch(url, { priority: "low" } as RequestInit).catch(() => (requested = false));
}
