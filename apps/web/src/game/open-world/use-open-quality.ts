"use client";
import { useMemo, useSyncExternalStore } from "react";
import type { QualityPreset } from "@/game/contracts";
import { QUALITY_PRESETS, useGameStore } from "@/game/session";
import { graphicsSafetyEnabled, subscribeGraphicsSafety } from "@/game/session/graphics-budget";
import { RECOVERY_QUALITY } from "@/game/session/quality";
import { isPhone, openTier } from "./device";
import { ISLAND_LOOK, type WorldLook } from "./look";
import { openSettings, type OpenSettings } from "./settings";

export interface OpenQuality {
  quality: QualityPreset;
  settings: OpenSettings;
  look: WorldLook;
  phone: boolean;
  recovering: boolean;
}

/**
 * How an island is drawn: after a GPU reset the lighter recovery preset; else `?tier=`, the
 * player's setting, and on "auto" low on a phone (device.ts openTier) or the GPU's tier.
 */
export function useOpenQuality(params: Pick<URLSearchParams, "get">): OpenQuality {
  const setting = useGameStore((s) => s.settings.quality);
  const detected = useGameStore((s) => s.detectedQuality);
  const recovering = useSyncExternalStore(subscribeGraphicsSafety, graphicsSafetyEnabled, () => false);
  const phone = useMemo(isPhone, []);
  const tier = openTier(params.get("tier"), setting, detected, phone);
  const quality = recovering ? RECOVERY_QUALITY : QUALITY_PRESETS[tier];
  const settings = useMemo(() => openSettings(quality), [quality]);
  const look = useMemo<WorldLook>(
    // (Without the finish nothing adds snap or glow to the picture, so it's exposed a little brighter.)
    () => ({ ...ISLAND_LOOK, fogDensity: settings.fogDensity, exposure: ISLAND_LOOK.exposure * (settings.finish ? 1 : 1.18) }),
    [settings.fogDensity, settings.finish],
  );
  return { quality, settings, look, phone, recovering };
}
