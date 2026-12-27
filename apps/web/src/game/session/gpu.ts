/**
 * Which GPU the browser draws with, from WebGL's renderer string (WEBGL_debug_renderer_info),
 * sorted into a rough class. Automatic quality starts from it (quality.ts detectQualityTier).
 *
 * Browsers that hide the string (Firefox's resistFingerprinting, some Safari builds) answer
 * a generic one ("Apple GPU", "Mali-G") or none: the class is then "unknown" and the
 * caller falls back to its device heuristic.
 */
/** strong: full quality; mid: balanced; weak: light; unknown: no reliable signal. */
export type GpuClass = "strong" | "mid" | "weak" | "unknown";

export interface GpuInfo {
  gpuClass: GpuClass;
}

const number = (text: string, pattern: RegExp): number | null => {
  const match = pattern.exec(text);
  return match ? Number(match[1]) : null;
};

/** The class of a WebGL renderer string ("ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro, …)"). */
export function classifyGpu(renderer: string, options: { mobile?: boolean } = {}): GpuInfo {
  const r = renderer.toLowerCase();
  if (!r) return { gpuClass: "unknown" };
  if (/swiftshader|llvmpipe|softpipe|software|microsoft basic render/.test(r)) return { gpuClass: "weak" };
  if (/apple m\d/.test(r)) return { gpuClass: "strong" };
  if (/apple/.test(r)) return { gpuClass: options.mobile ? "mid" : "unknown" };
  if (/nvidia|geforce|quadro|rtx|gtx/.test(r)) {
    if (/rtx|quadro rtx|gtx (1[0-9]{3}|16\d0)|titan/.test(r)) return { gpuClass: "strong" };
    if (/gtx|quadro/.test(r)) return { gpuClass: "mid" };
    return { gpuClass: /mx\s?\d/.test(r) ? "mid" : "unknown" };
  }
  if (/amd|radeon|ati /.test(r)) {
    if (/rx\s?(5[5-9]\d\d|[6-9]\d\d\d|vega)|radeon pro|radeon\(tm\) 7\d\d|780m|680m|890m/.test(r)) return { gpuClass: "strong" };
    return { gpuClass: "mid" };
  }
  if (/intel/.test(r)) {
    if (/arc/.test(r)) return { gpuClass: "strong" };
    if (/iris|xe/.test(r)) return { gpuClass: "mid" };
    return { gpuClass: "weak" };
  }
  if (/adreno/.test(r)) {
    const model = number(r, /adreno[^0-9]*(\d{3})/);
    if (model === null) return { gpuClass: "unknown" };
    return { gpuClass: model >= 730 ? "strong" : model >= 640 ? "mid" : "weak" };
  }
  if (/mali/.test(r)) {
    const model = number(r, /mali-g(\d{2,3})/);
    if (model === null) return { gpuClass: /mali-t|mali-4/.test(r) ? "weak" : "unknown" };
    return { gpuClass: model >= 610 || (model >= 76 && model < 100) ? "mid" : "weak" };
  }
  if (/powervr|img /.test(r)) return { gpuClass: "weak" };
  return { gpuClass: "unknown" };
}

let detected: GpuInfo | null = null;

/** This device's GPU, from one throwaway context (released at once), cached for the page. */
export function detectGpu(): GpuInfo {
  if (detected) return detected;
  detected = { gpuClass: "unknown" };
  if (typeof document === "undefined") return detected;
  try {
    const canvas = document.createElement("canvas");
    const gl = (canvas.getContext("webgl2") ?? canvas.getContext("webgl")) as WebGLRenderingContext | null;
    if (gl) {
      const info = gl.getExtension("WEBGL_debug_renderer_info");
      const renderer = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
      const mobile = typeof navigator !== "undefined" && /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
      detected = classifyGpu(renderer, { mobile });
      gl.getExtension("WEBGL_lose_context")?.loseContext();
    }
  } catch {
    // No WebGL here: the scene reports that itself.
  }
  return detected;
}
