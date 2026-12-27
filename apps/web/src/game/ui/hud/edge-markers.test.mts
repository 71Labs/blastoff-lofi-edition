/**
 * Screen-edge marker geometry (hud/edge-markers.ts): the safe box, placing a marker over a
 * target in view or on the box's edge toward one out of view (behind the camera: the bottom
 * edge), keeping clear of a phone's thumb corners, and picking the nearest cells.
 */
import { describe, expect, it } from "vitest";
import { NearestPicker, createEdgeBox, createMarkerSlot, markerBox, placeMarker } from "./edge-markers";

// A 90° vertical, 2:1 projection: x scale 0.5, y scale 1.
const P00 = 0.5;
const P11 = 1;

describe("markerBox", () => {
  it("keeps a landscape phone's markers below the panels and above the thumbs, with the thumb corners kept clear", () => {
    const box = markerBox(844, 390, createEdgeBox());
    expect(box.top).toBeGreaterThanOrEqual(132);
    expect(box.bottom).toBeLessThanOrEqual(390 - 96);
    expect(box.left).toBeGreaterThanOrEqual(48);
    expect(box.right).toBeLessThanOrEqual(844 - 48);
    expect(box.cornerLeft).toBeGreaterThan(box.left);
    expect(box.cornerRight).toBeLessThan(box.right);
  });

  it("uses more of a desktop screen and has no thumb corners there", () => {
    const box = markerBox(1280, 800, createEdgeBox());
    expect(box.top).toBeLessThan(800 * 0.2);
    expect(box.bottom).toBeGreaterThan(800 * 0.75);
    expect(Number.isNaN(box.cornerTop)).toBe(true);
  });
});

describe("placeMarker", () => {
  const box = markerBox(1280, 800, createEdgeBox());

  it("sits over a target in view, pointing down at it", () => {
    const slot = placeMarker(0, 0, -10, P00, P11, 1280, 800, box, createMarkerSlot());
    expect(slot.onScreen).toBe(true);
    expect(slot.x).toBeCloseTo(640);
    expect(slot.y).toBeCloseTo(400);
    expect(slot.angle).toBeCloseTo(Math.PI / 2);
  });

  it("goes to the edge toward a target off to the side, pointing at it", () => {
    const right = placeMarker(50, 0, -10, P00, P11, 1280, 800, box, createMarkerSlot());
    expect(right.onScreen).toBe(false);
    expect(right.x).toBeCloseTo(box.right);
    expect(Math.abs(right.angle)).toBeLessThan(0.2);
    const up = placeMarker(0, 30, -10, P00, P11, 1280, 800, box, createMarkerSlot());
    expect(up.y).toBeCloseTo(box.top);
    expect(up.angle).toBeCloseTo(-Math.PI / 2, 1);
  });

  it("puts a target behind the camera on the bottom edge, leaning to its side", () => {
    const behind = placeMarker(0, 0, 10, P00, P11, 1280, 800, box, createMarkerSlot());
    expect(behind.onScreen).toBe(false);
    expect(behind.y).toBeCloseTo(box.bottom);
    expect(behind.x).toBeCloseTo((box.left + box.right) / 2);
    const behindLeft = placeMarker(-8, 0, 4, P00, P11, 1280, 800, box, createMarkerSlot());
    expect(behindLeft.x).toBeLessThan(640);
    expect(behindLeft.angle).toBeGreaterThan(Math.PI / 2);
  });

  it("slides out of a phone's thumb corners along its edge", () => {
    const phone = markerBox(844, 390, createEdgeBox());
    // Low and far to the right: the bottom edge's right end is the fire cluster, so it slides left.
    const slot = placeMarker(40, -15, -10, P00, P11, 844, 390, phone, createMarkerSlot());
    expect(slot.y).toBeCloseTo(phone.bottom);
    expect(slot.x).toBeCloseTo(phone.cornerRight);
    // Low on the right side: it rises to the cluster's top.
    const side = placeMarker(60, -4, -10, P00, P11, 844, 390, phone, createMarkerSlot());
    expect(side.x).toBeCloseTo(phone.right);
    expect(side.y).toBeLessThanOrEqual(phone.cornerTop + 1e-6);
  });
});

describe("NearestPicker", () => {
  it("keeps the nearest few, nearest first", () => {
    const picker = new NearestPicker(3);
    for (const [index, distance] of [[0, 9], [1, 3], [2, 12], [3, 1], [4, 5]] as const) picker.offer(index, distance);
    expect(picker.size).toBe(3);
    expect([...picker.index]).toEqual([3, 1, 4]);
    expect([...picker.distance]).toEqual([1, 3, 5]);
    picker.reset();
    picker.offer(7, 2);
    expect(picker.size).toBe(1);
    expect(picker.index[0]).toBe(7);
  });
});
