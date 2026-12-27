/**
 * Quality tiers. "auto" resolves to a tier from a quick device check;
 * a GPU benchmark can replace detectQualityTier later without changing callers.
 */
import type { QualityPreset, QualitySetting, QualityTier } from "../contracts";
import { detectGpu, type GpuInfo } from "./gpu";

export const QUALITY_PRESETS: Record<QualityTier, QualityPreset> = {
  low: {
    tier: "low",
    maxDpr: 1.5,
    antialias: false,
    shadows: false,
    maxParticles: 24,
    decorDensity: "minimal",
    textureSize: 512,
  },
  medium: {
    tier: "medium",
    maxDpr: 1.5,
    antialias: false,
    shadows: true,
    maxParticles: 48,
    decorDensity: "full",
    textureSize: 1024,
  },
  high: {
    tier: "high",
    maxDpr: 2,
    antialias: true,
    shadows: true,
    maxParticles: 80,
    decorDensity: "full",
    textureSize: 1024,
  },
};

/**
 * The automatic tier, from the GPU the browser draws with (gpu.ts): high (multisampling,
 * shadows, sharp DPR) on strong GPUs (Apple M-series, recent NVIDIA, AMD and Intel Arc),
 * medium on mid-range ones (Iris Xe, recent phone GPUs), low on weak or software ones.
 * Small-memory devices step down one. With no reliable GPU signal, the device check: low
 * for small-memory or low-core devices, medium otherwise (cores don't prove GPU capacity).
 * In battle the resolution then follows the frame rate (FrameBudget), and Settings can
 * pick any tier.
 */
export function detectQualityTier(gpu: GpuInfo = detectGpu()): QualityTier {
  if (typeof navigator === "undefined" || typeof window === "undefined") return "medium";
  const memory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  const cores = navigator.hardwareConcurrency || 4;
  const small = (memory !== undefined && memory <= 4) || cores <= 4;
  switch (gpu.gpuClass) {
    case "strong":
      return small ? "medium" : "high";
    case "mid":
      return small ? "low" : "medium";
    case "weak":
      return "low";
    default:
      return small ? "low" : "medium";
  }
}

export function resolveQualityTier(setting: QualitySetting, detected: QualityTier): QualityTier {
  return setting === "auto" ? detected : setting;
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
}

/** Used after an actual graphics reset, independent of a manually selected tier. */
export const RECOVERY_QUALITY: QualityPreset = {
  ...QUALITY_PRESETS.low,
  maxDpr: 1,
  antialias: false,
  maxParticles: 12,
};
