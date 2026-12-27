import { defineConfig } from "vitest/config";

/** The tests that time things run by themselves, after all the others. */
const SPEED = "test/speed.test.ts";

export default defineConfig({
  test: {
    environment: "node",
    // Many tests play whole matches or a whole chapter: seconds on a laptop, many times that on a
    // busy one. This only stops a test that hangs; speed.test.ts holds the sim to its speed.
    testTimeout: 120_000,
    // The tests that measure print what they found: shown when they fail.
    silent: "passed-only",
    projects: [
      { extends: true, test: { name: "engine", include: ["test/**/*.test.ts"], exclude: [SPEED], sequence: { groupOrder: 0 } } },
      { extends: true, test: { name: "speed", include: [SPEED], sequence: { groupOrder: 1 } } },
    ],
  },
});
