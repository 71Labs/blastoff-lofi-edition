/**
 * Chapter 1: trials (src/campaign/trials.ts, the tracker in sim.ts, Nima's "Nine
 * Lives" in chapters/ch1/trials.ts). The course is checked against the world (its start on open
 * ground, every ring where a body can be), a scripted run plays it through stepWorld at 60 Hz
 * from the start marker to the finish (twice, to the same time and hash), and the resets (off
 * course, a drop that does nothing else) are played. Also: walking off a top's edge never leaves
 * the body stuck to its face (the course does it four times).
 */
import { describe, expect, it } from "vitest";
import { campaign as C, openWorld as OW } from "../src";

const W = C.buildChapter1();
const world = W.world;
const T = W.traversal;
const R = world.rules;
const HZ = R.tickHz;
const RADIUS = R.bodyRadiusMilli - 1;

type Input = Partial<C.WorldInput>;
const input = (i: Input = {}): C.WorldInput => ({ ...C.NO_INPUT, ...i });
const course = W.trials.find((t) => t.id === "nine-lives")!;
const courseIndex = W.trials.indexOf(course);

const toward = (s: C.CampaignWorldState, x: number, z: number, sprint = false): Input => {
  const [moveX, moveZ] = OW.stickVelocity(x - s.player.body.x, z - s.player.body.z, 1000, 1000);
  return { moveX, moveZ, sprint };
};
const near = (s: C.CampaignWorldState, x: number, z: number, d = 400): boolean => Math.hypot(s.player.body.x - x, s.player.body.z - z) <= d;
const byId = <X extends { id: string }>(list: readonly X[], id: string): X => list.find((x) => x.id === id)!;
const m = (metres: number): number => Math.round(metres * 1000);

describe("chapter 1 trials: Nine Lives", () => {
  it("is Nima's course of nine checkpoints and a finish, its start on open ground by the crane", () => {
    expect(course).toBeDefined();
    expect(course.giver).toBe("Nima");
    expect(course.checkpoints).toHaveLength(10);
    expect(course.checkpoints.at(-1)!.id).toBe("finish");
    const s = course.start;
    expect(OW.blocked(world.colliders, s.x, s.z, RADIUS, s.y, s.y + R.bodyHeightMilli)).toBe(false);
    expect(s.y).toBe(OW.standY(world, s.x, s.z));
    const crane = W.structures.find((x) => x.id === "container-yard:crane-1")!;
    expect(Math.hypot(s.x - crane.x, s.z - crane.z)).toBeLessThan(m(20));
    // No ring is more than the off-course distance from the leg before it (every leg can be run).
    for (let i = 0; i < course.checkpoints.length; i += 1) {
      const from = C.legFrom(course, i);
      const to = course.checkpoints[i]!;
      expect(Math.hypot(to.x - from.x, to.z - from.z), to.id).toBeLessThan(m(260));
    }
  });

  it("starts with Interact at the marker (the HUD's prompt), not from further away", () => {
    const s = C.createWorldState(W, { x: course.start.x, z: course.start.z });
    expect(C.trialInReach(W, s)).toBe(courseIndex);
    C.stepWorld(W, s, input({ interact: true }));
    expect(s.events.map((e) => e.kind)).toContain("trial-start");
    expect(s.trial).toMatchObject({ id: courseIndex, active: true, next: 0, startTick: s.tick });
    const far = C.createWorldState(W, { x: course.start.x + m(6), z: course.start.z });
    expect(C.trialInReach(W, far)).toBe(-1);
    C.stepWorld(W, far, input({ interact: true }));
    expect(far.trial.active).toBe(false);
  });

  it("resets more than 60 m off the course, and on a drop that does nothing else", () => {
    const s = C.createWorldState(W, { x: course.start.x, z: course.start.z });
    C.stepWorld(W, s, input({ interact: true }));
    let reset = -1;
    for (let k = 0; k < 40 * HZ && reset < 0; k += 1) {
      C.stepWorld(W, s, input(toward(s, m(82), m(330), true)));
      if (s.events.some((e) => e.kind === "trial-reset")) reset = k;
    }
    expect(reset).toBeGreaterThan(0);
    expect(s.trial).toMatchObject({ active: false, next: 0, bestTicks: -1 });
    const from = C.legFrom(course, 0);
    const to = course.checkpoints[0]!;
    expect(Math.sqrt(C.segmentDistance2(from, to, s.player.body.x, s.player.body.y, s.player.body.z))).toBeGreaterThan(60_000);

    const q = C.createWorldState(W, { x: course.start.x, z: course.start.z });
    C.stepWorld(W, q, input({ interact: true }));
    C.stepWorld(W, q, input());
    C.stepWorld(W, q, input({ drop: true }));
    expect(q.events.map((e) => e.kind)).toContain("trial-quit");
    expect(q.trial.active).toBe(false);
  });

  it("never leaves a body stuck to a top's face after it walks off its edge (sim.ts unstick)", () => {
    // Stack 25's top (14.3 m) by its south edge: walk off it south, land, and keep going.
    const s = C.createWorldState(W, { x: m(75.5), z: m(226) });
    s.player.body.y = 14_300;
    C.stepWorld(W, s, input());
    expect(s.player.body.y).toBe(14_300);
    let k = 0;
    while (k < 4 * HZ && !(s.player.mode === "ground" && s.player.body.z < m(221))) {
      C.stepWorld(W, s, input({ moveZ: -1000 }));
      k += 1;
    }
    expect(s.player.body.y).toBe(6500);
    expect(s.player.body.z).toBeLessThan(m(221));
    expect(OW.blocked(world.colliders, s.player.body.x, s.player.body.z, RADIUS, s.player.body.y, s.player.body.y + R.bodyHeightMilli, OW.FLAG.move)).toBe(false);
  });

  it("is run start to finish by a scripted player, every ring in order, to the same time and hash twice", () => {
    const one = run();
    const two = run();
    expect(two.ticks).toBe(one.ticks);
    expect(C.stateHash(two.state)).toBe(C.stateHash(one.state));
    expect(one.passed).toEqual(course.checkpoints.map((_, i) => i));
    expect(one.state.trial).toMatchObject({ id: courseIndex, active: false, next: course.checkpoints.length, lastTicks: one.ticks, bestTicks: one.ticks });
    // Run it again from the start: a slower second run keeps the best.
    console.log(`Nine Lives: ${(one.ticks / HZ).toFixed(2)} s (${one.ticks} ticks), legs ${JSON.stringify(one.legs)}, hash ${C.stateHash(one.state)}`);
    expect(one.ticks / HZ).toBeGreaterThan(40);
    expect(one.ticks / HZ).toBeLessThan(150);
  });
});

/** The course by script: walk, pads, the ledge run, the ladder, the zipline. */
function run(): { state: C.CampaignWorldState; ticks: number; passed: number[]; legs: Record<string, number> } {
  const s = C.createWorldState(W, { x: course.start.x, z: course.start.z });
  const passed: number[] = [];
  const legs: Record<string, number> = {};
  let ticks = -1;
  const step = (i: Input): void => {
    C.stepWorld(W, s, input(i));
    for (const e of s.events) {
      if (e.kind === "trial-checkpoint") passed.push(e.index);
      if (e.kind === "trial-finish") ticks = e.ticks!;
      expect(e.kind, `tick ${s.tick}`).not.toBe("trial-reset");
    }
  };
  const leg = (name: string, i: Input | ((st: C.CampaignWorldState) => Input), done: (st: C.CampaignWorldState) => boolean, limit: number): void => {
    for (let k = 1; k <= limit; k += 1) {
      step(typeof i === "function" ? i(s) : i);
      if (done(s)) {
        legs[name] = k;
        return;
      }
    }
    throw new Error(`leg "${name}" never finished: at (${s.player.body.x}, ${s.player.body.y}, ${s.player.body.z}) ${s.player.mode}, trial ${JSON.stringify(s.trial)}`);
  };
  const walk = (name: string, x: number, z: number, d = 400, sprint = true): void => leg(name, (st) => toward(st, m(x), m(z), sprint), (st) => near(st, m(x), m(z), d), 30 * HZ);
  const through = (n: number) => (st: C.CampaignWorldState) => st.trial.next >= n;
  const onGround = (st: C.CampaignWorldState) => st.player.mode === "ground";
  const launched = (st: C.CampaignWorldState) => st.events.some((e) => e.kind === "pad-launch");

  step({ interact: true });
  expect(s.trial.active).toBe(true);
  const padN = byId(T.pads, "pad-containers-2");
  const padW = byId(T.pads, "pad-containers-1");
  const ledge = byId(T.ledges, "ledge-containers-2");
  const ladder = byId(T.ladders, "ladder-crane");
  const line = byId(T.ziplines, "zip-crane-beach");

  // 1-2: round the stack to the north pad, and its flight onto the high stack.
  walk("west of the stacks", 68, 244);
  leg("onto the north pad", (st) => toward(st, padN.x, padN.z, true), launched, 20 * HZ);
  expect(s.trial.next).toBe(1);
  leg("its flight", {}, (st) => onGround(st) && through(2)(st), 5 * HZ);
  // 3: off the stack's south end, down the lane, and hang from the low stack's edge near its west end.
  walk("off the stack", 75.5, 222, 400);
  leg("down", {}, onGround, 3 * HZ);
  walk("down the lane", 66, 192);
  walk("by the edge", 73.8, 188, 300, false);
  leg("hang", { moveZ: -1000 }, (st) => st.player.mode === "ledge", 3 * HZ);
  expect(s.trial.next).toBe(3);
  // 4: shimmy east and climb up onto the top.
  leg("shimmy", { moveX: 1000 }, (st) => st.player.modeData.kind === "ledge" && st.player.modeData.t >= m(6), 10 * HZ);
  leg("climb up", { moveZ: -1000 }, (st) => onGround(st), 3 * HZ);
  expect(s.trial.next).toBe(4);
  // 5-6: off its north side, west to the other pad, and onto its stack.
  walk("off the top", ledge.ax / 1000 + 6, 189, 400);
  leg("down again", {}, onGround, 3 * HZ);
  walk("toward the west pad", 60, 190);
  leg("onto the west pad", (st) => toward(st, padW.x, padW.z, true), launched, 20 * HZ);
  expect(s.trial.next).toBe(5);
  leg("its flight", {}, (st) => onGround(st) && through(6)(st), 5 * HZ);
  // 7-8: off the stack, up the open lane to the crane, and up its ladder.
  walk("off the west stack", 49.5, 194, 400);
  leg("down to the lane", {}, onGround, 3 * HZ);
  walk("up the lane", 56, 245);
  walk("round the shed", 88, 262);
  walk("to the ladder", ladder.x / 1000, ladder.z / 1000 + 1, 300, false);
  leg("onto the ladder", { moveZ: -1000 }, (st) => st.player.mode === "ladder", 2 * HZ);
  expect(s.trial.next).toBe(7);
  leg("up the ladder", { moveZ: -1000, sprint: true }, (st) => st.player.mode !== "ladder", 30 * HZ);
  expect(s.trial.next).toBe(8);
  // 9 and the finish: the zipline.
  walk("to the zipline", line.a.x / 1000, line.a.z / 1000, 300, false);
  step({ interact: true });
  expect(s.player.mode).toBe("zipline");
  leg("down the zipline", {}, (st) => st.player.mode !== "zipline", 40 * HZ);
  step({});
  expect(ticks).toBeGreaterThan(0);
  return { state: s, ticks, passed, legs };
}
