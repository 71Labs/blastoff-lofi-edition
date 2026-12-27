/**
 * Automatic quality from the GPU (gpu.ts, quality.ts) and the in-battle frame budget
 * (graphics-budget.ts FrameBudget): strong GPUs start sharp, weak ones light, and a
 * battle trades resolution for frame rate and back.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyGpu } from "../gpu";
import { detectQualityTier } from "../quality";
import { FrameBudget, MIN_FRAME_SCALE } from "../graphics-budget";

describe("classifyGpu", () => {
  const cases: [string, string][] = [
    ["ANGLE (Apple, ANGLE Metal Renderer: Apple M4 Pro, Unspecified Version)", "strong"],
    ["ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11 vs_5_0 ps_5_0, D3D11)", "strong"],
    ["ANGLE (NVIDIA, NVIDIA GeForce GTX 1650 Direct3D11 vs_5_0 ps_5_0, D3D11)", "strong"],
    ["ANGLE (AMD, AMD Radeon RX 6600 Direct3D11 vs_5_0 ps_5_0, D3D11)", "strong"],
    ["ANGLE (Intel, Intel(R) Iris(R) Xe Graphics Direct3D11 vs_5_0 ps_5_0, D3D11)", "mid"],
    ["ANGLE (Intel, Intel(R) UHD Graphics 620 Direct3D11 vs_5_0 ps_5_0, D3D11)", "weak"],
    ["ANGLE (Intel Inc., Intel(R) UHD Graphics 630, OpenGL 4.1)", "weak"],
    ["Adreno (TM) 740", "strong"],
    ["Adreno (TM) 650", "mid"],
    ["Adreno (TM) 610", "weak"],
    ["Mali-G715", "mid"],
    ["Mali-G57", "weak"],
    ["ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero) (0x0000C0DE)), SwiftShader driver)", "weak"],
    ["", "unknown"],
  ];
  for (const [renderer, gpuClass] of cases) {
    it(`${renderer || "(hidden)"} → ${gpuClass}`, () => expect(classifyGpu(renderer)).toEqual({ gpuClass }));
  }
  it("treats a masked Apple GPU as mid on phones and unknown on Macs", () => {
    expect(classifyGpu("Apple GPU", { mobile: true }).gpuClass).toBe("mid");
    expect(classifyGpu("Apple GPU").gpuClass).toBe("unknown");
  });
});

describe("detectQualityTier", () => {
  afterEach(() => vi.unstubAllGlobals());
  const device = (memory: number, cores: number) => {
    vi.stubGlobal("window", {});
    vi.stubGlobal("navigator", { deviceMemory: memory, hardwareConcurrency: cores, userAgent: "" });
  };
  it("starts strong GPUs on high, and a small device one step down", () => {
    device(8, 12);
    expect(detectQualityTier({ gpuClass: "strong" })).toBe("high");
    device(4, 8);
    expect(detectQualityTier({ gpuClass: "strong" })).toBe("medium");
  });
  it("starts mid GPUs on medium and weak ones on low", () => {
    device(8, 8);
    expect(detectQualityTier({ gpuClass: "mid" })).toBe("medium");
    expect(detectQualityTier({ gpuClass: "weak" })).toBe("low");
  });
  it("falls back to the device check when the GPU is hidden", () => {
    device(8, 12);
    expect(detectQualityTier({ gpuClass: "unknown" })).toBe("medium");
    device(4, 8);
    expect(detectQualityTier({ gpuClass: "unknown" })).toBe("low");
  });
});

describe("FrameBudget", () => {
  /** Feeds `windows` windows of frames; `dt(scale)` is the frame time at the current scale. */
  const feed = (budget: FrameBudget, dt: (scale: number) => number, windows: number) => {
    const changes: number[] = [];
    for (let i = 0; i < windows * 90; i += 1) {
      const next = budget.push(dt(budget.scale));
      if (next !== null) changes.push(+next.toFixed(3));
    }
    return changes;
  };
  /** A GPU-bound battle: frame time follows the pixels drawn (the square of the scale). */
  const gpuBound = (fps: number) => (scale: number) => (1 / fps) * scale * scale;

  it("leaves a battle at 60 fps alone, and a 120 Hz screen at 60 too", () => {
    const budget = new FrameBudget();
    expect(feed(budget, () => 1 / 60, 10)).toEqual([]);
    expect(feed(budget, () => 1 / 120, 4)).toEqual([]);
    expect(budget.scale).toBe(1);
  });

  it("lowers the resolution of a GPU-bound battle until it keeps the pace, and doesn't pump", () => {
    const budget = new FrameBudget();
    // Down to 0.72, one try back up that runs slow at once, then it stays.
    expect(feed(budget, gpuBound(30), 20)).toEqual([0.85, 0.722, 0.85, 0.722]);
    expect(feed(budget, gpuBound(30), 40)).toEqual([]);
    expect((1 / 30) * budget.scale ** 2).toBeLessThan((1 / 60) * 1.35);
  });

  it("never goes below the floor", () => {
    const budget = new FrameBudget();
    feed(budget, gpuBound(10), 30);
    expect(budget.scale).toBe(MIN_FRAME_SCALE);
  });

  it("puts the resolution back when a step down doesn't help (capped at 30, or CPU-bound), and waits", () => {
    const budget = new FrameBudget();
    expect(feed(budget, () => 1 / 30, 2)).toEqual([0.85, 1]);
    expect(feed(budget, () => 1 / 30, 15)).toEqual([]);
    expect(budget.scale).toBe(1);
  });

  it("gives up its easing steps before any resolution, and takes them back last", () => {
    const budget = new FrameBudget(1 / 60, 2);
    // The mirror and the shadows are all that was too much: the picture stays sharp.
    expect(feed(budget, () => (budget.ease === 2 ? 1 / 60 : 1 / 40), 6)).toEqual([]);
    expect([budget.ease, budget.scale]).toEqual([2, 1]);

    const heavy = new FrameBudget(1 / 60, 2);
    feed(heavy, gpuBound(30), 6);
    expect(heavy.ease).toBe(2);
    expect(heavy.scale).toBeLessThan(1);
    const order: string[] = [];
    for (let i = 0; i < 60 * 90; i += 1) {
      const [ease, scale] = [heavy.ease, heavy.scale];
      heavy.push(1 / 60);
      if (heavy.scale !== scale) order.push("scale");
      if (heavy.ease !== ease) order.push("ease");
    }
    expect([heavy.ease, heavy.scale]).toEqual([0, 1]);
    expect(order.lastIndexOf("scale")).toBeLessThan(order.indexOf("ease"));
  });

  it("gives everything back when neither easing nor resolution helps", () => {
    const budget = new FrameBudget(1 / 60, 2);
    feed(budget, () => 1 / 30, 4);
    expect([budget.ease, budget.scale]).toEqual([0, 1]);
  });

  /** Each easing step a budget lands on over `windows` windows; `dt(ease)` is the frame time at a step. */
  const steps = (budget: FrameBudget, dt: (ease: number) => number, windows: number) => {
    const seen: number[] = [];
    for (let i = 0; i < windows * 90; i += 1) {
      const before = budget.ease;
      budget.push(dt(budget.ease));
      if (budget.ease !== before) seen.push(budget.ease);
    }
    return seen;
  };
  /** A borderline device: it keeps the pace from step 2 on, and only from there. */
  const borderline = (ease: number) => (ease >= 2 ? 1 / 60 : 1 / 40);

  it("settles a borderline device on an easing step instead of swinging between two", () => {
    const budget = new FrameBudget(1 / 60, 3);
    // Up to step 2, one try at taking a step back that runs slow at once, then it stays.
    expect(steps(budget, borderline, 20)).toEqual([1, 2, 1, 2]);
    expect(steps(budget, borderline, 40)).toEqual([]);
    expect([budget.ease, budget.scale]).toEqual([2, 1]);
    // Five more minutes: a try now and then (one slow window each), not every few seconds.
    expect(steps(budget, borderline, 200).filter((ease) => ease === 1).length).toBeLessThanOrEqual(4);
    expect(budget.ease).toBe(2);
  });

  it("settles with uneven frames too", () => {
    let seed = 7;
    const uneven = () => 0.92 + 0.16 * ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff) / 0x7fffffff);
    const budget = new FrameBudget(1 / 60, 3);
    steps(budget, (ease) => borderline(ease) * uneven(), 20);
    expect(steps(budget, (ease) => borderline(ease) * uneven(), 40)).toEqual([]);
    expect([budget.ease, budget.scale]).toEqual([2, 1]);
  });

  it("holds back only the step that proved too much, and only for a while", () => {
    const budget = new FrameBudget(1 / 60, 3);
    steps(budget, borderline, 20);
    // The scene gets heavier: it still eases further, and comes back to the step that held.
    expect(steps(budget, (ease) => (ease >= 3 ? 1 / 60 : 1 / 40), 3)).toEqual([3]);
    expect(steps(budget, borderline, 10)).toEqual([2]);
    // The device frees up: everything returns once the hold lifts.
    expect(steps(budget, () => 1 / 60, 90)).toEqual([1, 0]);
  });

  it("steps back up after the frames keep the pace again (the GPU freed up)", () => {
    const budget = new FrameBudget();
    feed(budget, gpuBound(30), 3);
    expect(budget.scale).toBeLessThan(1);
    feed(budget, () => 1 / 60, 30);
    expect(budget.scale).toBe(1);
  });

  it("ignores pauses and hidden tabs", () => {
    const budget = new FrameBudget();
    expect(feed(budget, () => 2, 5)).toEqual([]);
    expect(budget.scale).toBe(1);
  });
});
