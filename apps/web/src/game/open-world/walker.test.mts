import { campaign, openWorld } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { insideCollider } from "@/game/battle/chase-camera";
import { OPEN_CHASE, OpenChaseCamera, TERRAIN_PAD, openColliders } from "./open-chase";
import { cablePoint, facingOf, liftUnder, traversalPrompt } from "./traversal-view";
import { OpenWalker, SIM_HZ, districtAt, travelIndex, travelSpots, worldStick } from "./walker";

const ch = campaign.buildChapter1();
const world = ch.world;
const start = { x: ch.spawns.start.x / 1000, z: ch.spawns.start.z / 1000 };

describe("open world on foot: the walker", () => {
  it("turns a camera-relative stick into world axes (yaw π looks north, -z)", () => {
    expect(worldStick(0, 1, Math.PI, 1000)).toEqual({ dx: 0, dz: -1000 });
    expect(worldStick(1, 0, Math.PI, 1000)).toEqual({ dx: 1000, dz: 0 });
    const diagonal = worldStick(1, 1, 0, 1000);
    expect(Math.hypot(diagonal.dx, diagonal.dz)).toBeLessThanOrEqual(1001);
  });

  it("steps at 60 Hz, at most 0.1 s a frame, and draws between its last two ticks", () => {
    const w = new OpenWalker(ch, start.x, start.z);
    expect(w.advance(3 / SIM_HZ + 1e-6)).toBe(3);
    expect(w.advance(5)).toBe(6);
    w.setInput(0, -1000, false);
    w.advance(1 / SIM_HZ);
    w.advance(0.5 / SIM_HZ);
    expect(w.alpha).toBeGreaterThan(0.45);
    expect(w.alpha).toBeLessThan(0.55);
    const drawn = w.drawn({ x: 0, y: 0, z: 0 });
    expect(drawn.z).toBeLessThan(w.prev.z);
    expect(drawn.z).toBeGreaterThan(w.curr.z);
    expect(w.speed).toBeCloseTo(world.rules.runMilliPerSecond / 1000, 1);
  });

  it("runs at the rules' pace and sprints faster", () => {
    const pace = (sprint: boolean) => {
      const w = new OpenWalker(ch, start.x, start.z);
      w.setInput(0, -1000, sprint);
      for (let i = 0; i < 30; i += 1) w.advance(1 / SIM_HZ);
      return w.speed;
    };
    expect(pace(false)).toBeCloseTo(5.1, 1);
    expect(pace(true)).toBeCloseTo(5.1 * 1.35, 1);
  });

  it("jumps about 0.9 m, and holds a press made in the air for a few ticks", () => {
    const w = new OpenWalker(ch, start.x, start.z);
    w.advance(1 / SIM_HZ);
    const ground = w.curr.y;
    w.jump();
    let top = ground;
    let landedAt = -1;
    for (let i = 0; i < 120; i += 1) {
      w.step();
      top = Math.max(top, w.curr.y);
      if (i > 2 && w.body.mode !== "air" && landedAt < 0) landedAt = i;
    }
    expect(top - ground).toBeGreaterThan(0.8);
    expect(top - ground).toBeLessThan(1);
    // A second press a couple of ticks before landing still jumps.
    const v = new OpenWalker(ch, start.x, start.z);
    v.jump();
    v.step();
    let ticks = 0;
    while (v.body.mode === "air" && ticks < 200) {
      if (v.body.vy < 0 && v.curr.y - ground < 0.1) v.jump();
      v.step();
      ticks += 1;
    }
    v.step();
    expect(v.body.mode === "air" || v.body.vy > 0).toBe(true);
    expect(ch.traversal.rules.jumpBufferMillis).toBeGreaterThan(2000 / SIM_HZ);
  });

  it("pauses: nothing moves and the input is let go", () => {
    const w = new OpenWalker(ch, start.x, start.z);
    w.setInput(0, -1000, true);
    w.paused = true;
    expect(w.advance(0.1)).toBe(0);
    w.paused = false;
    expect(w.advance(2 / SIM_HZ + 1e-6)).toBe(2);
    expect(w.speed).toBe(0);
  });

  it("travels to every district onto clear ground, the 1-8 keys in order", () => {
    const spots = travelSpots(ch);
    expect(spots.map((s) => s.id)).toEqual(ch.districts.map((d) => d.id));
    expect(travelIndex("Digit1")).toBe(0);
    expect(travelIndex("Numpad8")).toBe(7);
    expect(travelIndex("KeyA")).toBe(-1);
    const w = new OpenWalker(ch, start.x, start.z);
    for (const spot of spots) {
      w.teleport(spot.x, spot.z);
      const b = w.body;
      expect(campaign.standable(world, b.x, b.z), spot.id).toBe(true);
      expect(Math.hypot(w.curr.x - spot.x, w.curr.z - spot.z), spot.id).toBeLessThan(20);
      expect(districtAt(ch, w.curr.x, w.curr.z), spot.id).toBe(spot.name);
      expect(w.prev).toEqual(w.curr);
    }
  });
});

describe("open world on foot: the chase camera", () => {
  it("never puts the lens in a solid, under the ground or under the sea, round every district", () => {
    const { solids, decks } = openColliders(world);
    const all = [...solids.filter((c) => c !== null), ...decks];
    const cam = new OpenChaseCamera(world);
    const w = new OpenWalker(ch, start.x, start.z);
    let checked = 0;
    let pulled = 0;
    const bounds = (c: (typeof all)[number]) =>
      c.kind === "cylinder" ? { minX: c.x - c.radius, maxX: c.x + c.radius, minZ: c.z - c.radius, maxZ: c.z + c.radius } : c;
    for (const spot of travelSpots(ch)) {
      w.teleport(spot.x, spot.z);
      // Everything within 40 m of the spot (a brute-force set, independent of the camera's buckets).
      const near = all.filter((c) => {
        const b = bounds(c);
        return b.maxX >= spot.x - 40 && b.minX <= spot.x + 40 && b.maxZ >= spot.z - 40 && b.minZ <= spot.z + 40;
      });
      // Walk a few metres each way from the spot, looking all round.
      for (let leg = 0; leg < 4; leg += 1) {
        const a = (leg / 4) * Math.PI * 2;
        w.setInput(Math.sin(a) * 1000, Math.cos(a) * 1000, false);
        for (let t = 0; t < 60; t += 1) {
          w.step();
          if (t % 3 !== 0) continue;
          for (let k = 0; k < 8; k += 1) {
            const yaw = (k / 8) * Math.PI * 2;
            const pitch = [-0.6, -0.1, 0.5][(t / 3 + k) % 3]!;
            cam.reset();
            cam.update(1 / 60, { x: w.curr.x, y: w.curr.y, z: w.curr.z, yaw, pitch, teleports: w.teleports });
            const p = cam.position;
            for (const c of near) if (insideCollider(c, p.x, p.y, p.z, 0)) expect.fail(`${spot.id}: the lens is in a solid at (${p.x.toFixed(1)}, ${p.y.toFixed(1)}, ${p.z.toFixed(1)})`);
            expect(p.y, spot.id).toBeGreaterThanOrEqual(cam.floorAt(p.x, p.z) + TERRAIN_PAD * 0.5 - 1e-6);
            if (cam.armFraction < 0.999) pulled += 1;
            checked += 1;
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(5000 / 3);
    // Somewhere among the buildings it had to pull in.
    expect(pulled).toBeGreaterThan(0);
    expect(OPEN_CHASE.near).toBeLessThan(OPEN_CHASE.probeRadius);
  });

  it("follows smoothly, and snaps on a teleport", () => {
    const cam = new OpenChaseCamera(world);
    const w = new OpenWalker(ch, start.x, start.z);
    const input = () => ({ x: w.curr.x, y: w.curr.y, z: w.curr.z, yaw: Math.PI, pitch: -0.1, teleports: w.teleports });
    cam.update(1 / 60, input());
    const before = { ...cam.position };
    w.teleport(ch.districts[6]!.centre.x / 1000, ch.districts[6]!.centre.z / 1000);
    cam.update(1 / 60, input());
    expect(Math.hypot(cam.position.x - before.x, cam.position.z - before.z)).toBeGreaterThan(100);
    expect(Math.hypot(cam.position.x - w.curr.x, cam.position.z - w.curr.z)).toBeLessThan(8);
    expect(openWorld.inside(world.field, Math.round(cam.position.x * 1000), Math.round(cam.position.z * 1000))).toBe(true);
  });
});

describe("open world on foot: traversal through the walker", () => {
  const tr = ch.traversal;
  /** Stands the walker at (x, y, z) mm (decks are out of teleport's reach). */
  const stand = (w: OpenWalker, x: number, y: number, z: number) => {
    Object.assign(w.state.player.body, { x, y, z, vy: 0, mode: "land" });
    w.state.player.mode = "ground";
    w.state.player.modeData = { kind: "none" };
    w.step();
  };

  it("sends a press to the next tick only, and snaps the drawn feet on a grab", () => {
    const w = new OpenWalker(ch, start.x, start.z);
    const l = tr.ladders.find((x) => x.id === "ladder-mast-ring-2")!;
    stand(w, l.x, l.bottom, l.z - 300);
    expect(traversalPrompt(ch, w.state)).toEqual({ interact: "Grab ladder", drop: null });
    const snaps = w.snaps;
    w.interact();
    expect(w.advance(3 / SIM_HZ + 1e-6)).toBe(3);
    expect(w.mode).toBe("ladder");
    expect(w.log.filter((e) => e.kind === "ladder-grab")).toHaveLength(1);
    expect(w.snaps).toBe(snaps + 1);
    expect(traversalPrompt(ch, w.state)).toEqual({ interact: null, drop: "Let go" });
    // Climbing draws between ticks; letting go (drop) is one press.
    w.setInput(0, 1000, false);
    w.advance(10 / SIM_HZ + 1e-6);
    expect(w.curr.y).toBeGreaterThan(l.bottom / 1000);
    w.setInput(0, 0, false);
    w.drop();
    w.advance(1 / SIM_HZ + 1e-6);
    expect(w.mode).toBe("air");
  });

  it("rides a lift on Interact, draws its car between ticks, and keeps the lifts through a teleport", () => {
    const w = new OpenWalker(ch, start.x, start.z);
    const i = tr.lifts.findIndex((l) => l.id === "lift-relay-mast");
    const lift = tr.lifts[i]!;
    const c = campaign.areaCentre(lift.area);
    stand(w, c.x, lift.bottom, c.z);
    expect(liftUnder(ch, w.state)).toBe(i);
    expect(traversalPrompt(ch, w.state).interact).toBe("Ride lift up");
    w.interact();
    w.advance(30 / SIM_HZ + 1e-6);
    w.advance(0.5 / SIM_HZ);
    const pos = w.state.lifts[i]!.pos;
    expect(pos).toBeGreaterThan(0);
    expect(w.liftDrawn(i)).toBeGreaterThan(w.liftPrev[i]!);
    expect(w.liftDrawn(i)).toBeLessThanOrEqual(pos);
    expect(traversalPrompt(ch, w.state).interact).toBeNull();
    w.teleport(start.x, start.z);
    expect(w.state.lifts[i]!.pos).toBe(pos);
    expect(w.mode).toBe("ground");
  });

  it("prompts at a zipline's start and a ledge's face, and hangs from an edge you stand by", () => {
    const w = new OpenWalker(ch, start.x, start.z);
    const z = tr.ziplines.find((x) => x.id === "zip-signal-pump")!;
    stand(w, z.a.x, z.a.y, z.a.z);
    expect(traversalPrompt(ch, w.state).interact).toBe("Ride zipline");
    const ledge = tr.ledges.find((x) => x.id === "ledge-containers-1")!;
    const t = ledge.length / 2;
    const ground = openWorld.standY(world, ledge.ax + ledge.tx * t + ledge.nx * 500, ledge.az + ledge.tz * t + ledge.nz * 500);
    stand(w, ledge.ax + ledge.tx * t + ledge.nx * 500, ground, ledge.az + ledge.tz * t + ledge.nz * 500);
    expect(traversalPrompt(ch, w.state).interact).toBe("Grab ledge");
    w.interact();
    w.advance(1 / SIM_HZ + 1e-6);
    expect(w.mode).toBe("ledge");
  });

  it("turns a sim yaw into a facing, and runs the cable over a rider", () => {
    expect(facingOf(0)).toBeCloseTo(0, 6);
    expect(facingOf(64)).toBeCloseTo(Math.PI / 2, 2);
    const z = tr.ziplines[0]!;
    const at = cablePoint(z, z.length / 2, tr.rules, { x: 0, y: 0, z: 0 });
    expect(at.y).toBeCloseTo((campaign.zipFeetY(z, z.length / 2, tr.rules.zipLiftMilli) + tr.rules.zipCableOverMilli) / 1000, 6);
    const past = cablePoint(z, z.length + 700, tr.rules, { x: 0, y: 0, z: 0 });
    expect(Math.hypot(past.x - z.b.x / 1000, past.z - z.b.z / 1000)).toBeCloseTo(0.7, 2);
  });
});
