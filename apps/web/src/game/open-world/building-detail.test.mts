/** The late full models: nearest first, a step at a time, and nothing lost to a bad connection. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Matrix4, Object3D } from "three";
import type { StructureModelId } from "@/game/scene/structure-models";
import { bringInDetail } from "./building-detail";
import type { Placed, Placements } from "./building-order";

const at = (x: number): Placed[] => [{ placement: { id: "lamp", turn: 0, matrix: new Matrix4().makeTranslation(x, 0, 0) }, range: { lodDistance: 10, drawDistance: 500 } as Placed["range"] }];
const placements: Placements = new Map<StructureModelId, Placed[]>([["hut", at(100)], ["tank", at(300)], ["shed", at(200)], ["tower", at(900)], ["stack", at(1000)]]);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function run(load: (id: StructureModelId, again: boolean) => Promise<Object3D> = async () => new Object3D()) {
  const asked: StructureModelId[] = [];
  const done: StructureModelId[] = [];
  /** What happened between one pause and the next. */
  const turns: string[][] = [[]];
  const you = { x: 0, z: 0 };
  const stop = bringInDetail({
    placements,
    missing: placements.keys(),
    you,
    load: (id, again) => {
      asked.push(id);
      return load(id, again);
    },
    pause: async () => {
      turns.push([]);
      await new Promise((resolve) => setTimeout(resolve, 16));
    },
    *arrive(id) {
      for (const step of ["shape", "room", "picture"]) {
        turns.at(-1)!.push(`${id} ${step}`);
        yield;
      }
      done.push(id);
    },
  });
  return { asked, done, turns, you, stop };
}

describe("bringing in the full models", () => {
  it("goes nearest first, three downloads at once, one step a frame", async () => {
    const r = run();
    expect(r.asked).toEqual(["hut", "shed", "tank"]);
    await vi.runAllTimersAsync();
    expect(r.done).toEqual(["hut", "shed", "tank", "tower", "stack"]);
    expect(Math.max(...r.turns.map((t) => t.length))).toBe(1);
  });

  it("turns to where you've travelled", async () => {
    const waiting: (() => void)[] = [];
    const r = run(() => new Promise((resolve) => waiting.push(() => resolve(new Object3D()))));
    r.you.x = 1000;
    waiting[0]!();
    await vi.advanceTimersByTimeAsync(0);
    expect(r.asked).toEqual(["hut", "shed", "tank", "stack"]);
  });

  it("asks again for one that failed, past the browser's copy, and doesn't hold up the others", async () => {
    let failures = 3;
    const tries: boolean[] = [];
    const r = run(async (id, again) => {
      if (id === "hut") tries.push(again);
      if (id === "hut" && failures-- > 0) throw new Error("offline");
      return new Object3D();
    });
    await vi.advanceTimersByTimeAsync(900);
    expect(r.done).toEqual(["shed", "tank", "tower", "stack"]);
    await vi.advanceTimersByTimeAsync(8000);
    expect(r.done).toEqual(["shed", "tank", "tower", "stack", "hut"]);
    expect(tries).toEqual([false, true, true, true]);
  });

  it("stops when it's told to", async () => {
    const r = run(async () => Promise.reject(new Error("offline")));
    await vi.advanceTimersByTimeAsync(0);
    r.stop();
    await vi.runAllTimersAsync();
    expect(r.asked).toHaveLength(5);
    expect(r.done).toEqual([]);
  });
});
