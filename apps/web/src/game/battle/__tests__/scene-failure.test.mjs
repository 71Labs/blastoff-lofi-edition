/**
 * Unit tests for sceneFailureKind (SceneFailure.tsx): which panel a battle scene error shows.
 * Runs with the other web-side tests (see session/__tests__/vitest.config.mjs).
 */
import { describe, expect, it } from "vitest";
import { sceneFailureKind } from "../SceneFailure.tsx";

describe("sceneFailureKind", () => {
  it("sends a scene chunk that didn't download to a reload", () => {
    const error = new Error("Loading chunk 123 failed.");
    error.name = "ChunkLoadError";
    expect(sceneFailureKind(error)).toBe("chunk");
  });

  it("reports a device without WebGL", () => {
    expect(sceneFailureKind(new Error("WebGL is not available on this device"))).toBe("webgl");
  });

  it("reports a context lost mid-battle as a stopped 3D view, not a browser without WebGL", () => {
    expect(sceneFailureKind(new Error("WebGL context lost and not restored"))).toBe("lost");
  });

  it("treats anything else as a failed download", () => {
    expect(sceneFailureKind(new Error("Could not load /arena/kit.webp: 404"))).toBe("download");
  });
});
