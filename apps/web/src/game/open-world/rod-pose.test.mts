/**
 * Drift's rod in Lofi's hands (rod-pose.ts): the cast's whip, the bite's dip and the reel's
 * bend, the rod pointing the way he faces, his hands on it, and the line's origin at its tip.
 */
import { describe, expect, it } from "vitest";
import { Vector3 } from "three";
import { ROD, heldRod, rodDirection, rodElevation, rodEnds, rodGoals } from "./rod-pose";

describe("the rod in his hands", () => {
  it("whips forward on the cast, settles, dips on a bite and bends lower as the fish pulls", () => {
    const cast = { phase: "cast" as const, castTick: 100, tension: 0 };
    const start = rodElevation(cast, 100, 0, 30);
    const mid = rodElevation(cast, 110, 0, 30);
    const end = rodElevation(cast, 130, 0, 30);
    expect(start).toBeGreaterThan(70 * (Math.PI / 180));
    expect(mid).toBeLessThan(start);
    expect(end).toBeGreaterThan(mid);
    const rest = rodElevation({ phase: "wait", castTick: 0, tension: 0 }, 500, 0, 30);
    expect(end).toBeCloseTo(rest, 5);
    expect(rodElevation({ phase: "bite", castTick: 0, tension: 0 }, 500, 0, 30)).toBeLessThan(rest);
    const slack = rodElevation({ phase: "reel", castTick: 0, tension: 200 }, 500, 0, 30);
    const taut = rodElevation({ phase: "reel", castTick: 0, tension: 880 }, 500, 0, 30);
    expect(taut).toBeLessThan(slack);
  });

  it("points the way he faces, his right fist on the grip in front at his waist and his left on the butt along it", () => {
    const dir = rodDirection(Math.PI / 2, 0.6, new Vector3());
    // Facing +x: the rod runs out along +x and up.
    expect(dir.length()).toBeCloseTo(1, 6);
    expect(dir.x).toBeGreaterThan(0.8);
    expect(dir.y).toBeCloseTo(Math.sin(0.6), 6);
    expect(Math.abs(dir.z)).toBeLessThan(1e-9);
    const grip = new Vector3();
    const butt = new Vector3();
    rodGoals({ x: 10, y: 2, z: 5 }, Math.PI / 2, 1, dir, grip, butt);
    // In front (+x), on his right (a model facing +z has its left at +x, so facing +x his right is +z), at his waist.
    expect(grip.x).toBeCloseTo(10 + ROD.grip.forward, 6);
    expect(grip.z).toBeCloseTo(5 + ROD.grip.right, 6);
    expect(grip.y).toBeCloseTo(2 + ROD.grip.up, 6);
    expect(grip.distanceTo(butt)).toBeCloseTo(ROD.butt, 6);
    expect(butt.y).toBeLessThan(grip.y);
    // The line's origin: the tip, the rod's length from the butt, through the grip.
    const b = new Vector3();
    const tip = new Vector3();
    rodEnds(grip, dir, 1, b, tip);
    expect(b.distanceTo(butt)).toBeCloseTo(0, 6);
    expect(tip.distanceTo(b)).toBeCloseTo(ROD.length, 6);
    expect(tip.clone().sub(grip).normalize().dot(dir)).toBeCloseTo(1, 6);
  });

  it("keeps one held rod per walker for the frame", () => {
    const walker = {};
    const h = heldRod(walker);
    expect(h.on).toBe(false);
    h.on = true;
    expect(heldRod(walker)).toBe(h);
    expect(heldRod({})).not.toBe(h);
  });
});
