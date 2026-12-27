import { describe, expect, it } from "vitest";
import { buildArenaKit } from "./kit";
import { BANK, CONTACT_RANGE, bankFor, contactField, lakeLayout, surroundingsDrawCalls, surroundingsTier, type BankItem, type Rect2 } from "./surroundings";
import { buildBank } from "./surroundings-meshes";

const kit = buildArenaKit();
const lake = lakeLayout(kit.slabs, kit.columns);

/** Distance from a point to a rectangle (0 inside). */
function toRect(r: Rect2, x: number, z: number): number {
  return Math.hypot(Math.max(Math.abs(x - r.cx) - r.hx, 0), Math.max(Math.abs(z - r.cz) - r.hz, 0));
}

/** A generous radius round an item's footprint. */
function reach(it: BankItem): number {
  return Math.hypot(it.w, it.d) / 2;
}

describe("arena surroundings", () => {
  it("costs two draw calls, three with the glow on high", () => {
    expect(surroundingsDrawCalls("low")).toBe(2);
    expect(surroundingsDrawCalls("medium")).toBe(2);
    expect(surroundingsDrawCalls("high")).toBe(3);
    expect(bankFor(surroundingsTier("high")).length).toBeGreaterThan(bankFor(surroundingsTier("low")).length);
  });

  it("puts the ice just above the foot of the yard's walls, with the deck columns standing in it", () => {
    const ground = kit.slabs.filter((s) => !s.upper);
    const hullBottom = Math.min(...ground.map((s) => s.hullBottom));
    expect(lake.level).toBeGreaterThan(hullBottom);
    expect(lake.level).toBeLessThan(hullBottom + 1);
    expect(lake.level).toBeLessThan(0);
    expect(lake.columns.length).toBe(kit.columns.length);
    expect(lake.hulls.length).toBe(ground.length);
    expect(lake.shades.length).toBe(kit.slabs.length);
    for (const s of kit.slabs) {
      expect(toRect(lake.footprint, s.minX, s.minZ)).toBe(0);
      expect(toRect(lake.footprint, s.maxX, s.maxZ)).toBe(0);
    }
  });

  it("keeps the bank clear of the arena, and low on the two sides the wide cameras look from", () => {
    for (const it of BANK) {
      expect(toRect(lake.footprint, it.x, it.z) - reach(it), `${it.kind} at ${it.x}, ${it.z}`).toBeGreaterThan(0.8);
      const near = it.x < lake.footprint.cx - lake.footprint.hx || it.z > lake.footprint.cz + lake.footprint.hz;
      const behind = toRect(lake.footprint, it.x, it.z) > 25 || it.x > lake.footprint.cx + lake.footprint.hx || it.z < lake.footprint.cz - lake.footprint.hz;
      if (near && !behind) expect(it.h, `${it.kind} at ${it.x}, ${it.z}`).toBeLessThanOrEqual(5);
    }
  });

  it("builds the bank as one light mesh with sound data", () => {
    const { geometry, spots } = buildBank(bankFor(surroundingsTier("low")), lake);
    for (const attribute of Object.values(geometry.attributes)) expect(Array.from(attribute.array).every(Number.isFinite)).toBe(true);
    expect(geometry.getIndex()!.count / 3).toBeLessThan(26_000);
    expect(spots.length).toBeGreaterThan(0);
    geometry.dispose();
  });

  it("bakes a contact field that is zero on a cliff and open ice far away", () => {
    const items = bankFor(surroundingsTier("medium"));
    const field = contactField(items, lake.footprint, 64, 56);
    const texel = (x: number, z: number) => {
      const i = Math.floor(((x - field.cx + field.half) / (2 * field.half)) * field.size);
      const j = Math.floor(((z - field.cz + field.half) / (2 * field.half)) * field.size);
      return (field.data[j * field.size + i]! / 255) * CONTACT_RANGE;
    };
    const cliff = items.find((it) => it.kind === "cliff")!;
    expect(texel(cliff.x, cliff.z)).toBe(0);
    expect(texel(lake.footprint.cx, lake.footprint.cz)).toBe(CONTACT_RANGE);
  });
});
