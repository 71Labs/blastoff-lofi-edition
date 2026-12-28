/**
 * The royale chase camera (scene/royale-camera.ts): over the shoulder like 3v3 manual control,
 * but on the island it must stay over the terrain and the sea and out of every solid, while
 * the screen centre crosses the shot line where blasters fight. Headless.
 */
import { royale } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { insideCollider } from "../../battle/chase-camera";
import { CONVERGE_DISTANCE, DRIVE_ARM, GLIDE_ARM, RoyaleCamera, SHAKE_METRES, SHAKE_SCALE_MAX, SHAKE_SECONDS, TERRAIN_PAD, climbFollowOffset, floorAt, royaleColliders, traceFloor } from "../scene/royale-camera";

const world = royale.world();
const MM = 0.001;

/** Settles the camera on a body standing at (x, z) looking along `yaw` with `pitch`. */
function settle(camera: RoyaleCamera, x: number, z: number, yaw: number, pitch: number, gliding = false, y?: number) {
  const feet = y ?? royale.standHeightAtMilli(Math.round(x * 1000), Math.round(z * 1000), world) * MM;
  const input = { x, y: feet, z, visible: true, gliding, yaw, pitch };
  for (let i = 0; i < 90; i += 1) camera.update(1 / 60, input);
  return camera;
}

describe("royale chase camera", () => {
  const colliders = royaleColliders(world);

  it("at the wheel sits centred behind the car, further back and higher than on foot, and eases back after", () => {
    const state = royale.createRoyaleMatch(12, [{ id: "you" }, { id: "bot" }]);
    let checked = 0;
    for (const car of state.vehicles) {
      const x = car.x * MM;
      const z = car.z * MM;
      const y = car.y * MM;
      const yaw = (car.heading * Math.PI * 2) / royale.VEHICLE_HEADING_STEPS;
      const foot = settle(new RoyaleCamera(world), x, z, yaw, -0.16, false, y);
      const drive = new RoyaleCamera(world);
      const input = { x, y, z, visible: true, gliding: false, driving: true, yaw, pitch: -0.16 };
      for (let i = 0; i < 120; i += 1) drive.update(1 / 60, input);
      const p = drive.position;
      expect(p.y).toBeGreaterThanOrEqual(floorAt(p.x, p.z, world) + TERRAIN_PAD - 1e-6);
      for (const c of colliders) expect(insideCollider(c, p.x, p.y, p.z, 0)).toBe(false);
      if (drive.armFraction < 0.999 || foot.armFraction < 0.999) continue;
      // Behind the car along its heading, not off its shoulder.
      const back = -((p.x - x) * Math.sin(yaw) + (p.z - z) * Math.cos(yaw));
      const side = (p.x - x) * Math.cos(yaw) - (p.z - z) * Math.sin(yaw);
      expect(Math.abs(side)).toBeLessThan(0.05);
      expect(back).toBeGreaterThan(DRIVE_ARM * 0.9);
      const footBack = -((foot.position.x - x) * Math.sin(yaw) + (foot.position.z - z) * Math.cos(yaw));
      expect(back).toBeGreaterThan(footBack + 1.5);
      expect(p.y).toBeGreaterThan(foot.position.y);
      // Out of the car it eases back to the shoulder.
      input.driving = false;
      for (let i = 0; i < 120; i += 1) drive.update(1 / 60, input);
      expect(Math.hypot(drive.position.x - foot.position.x, drive.position.z - foot.position.z)).toBeLessThan(0.05);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(2);
  });

  it("builds a collider for every solid structure (and for what stands on a climbable's top)", () => {
    const blocks = world.climbs.reduce((n, c) => n + c.blocks.length, 0);
    expect(blocks).toBeGreaterThan(0);
    expect(colliders.length).toBe(world.structures.filter((s) => s.solid).length + blocks);
    expect(colliders.length).toBeGreaterThan(20);
  });

  it("never sits under the terrain or the sea, nor inside a solid, anywhere you can stand", () => {
    const camera = new RoyaleCamera(world);
    let checked = 0;
    for (const spot of [...world.dropPoints, ...world.lootSpawns]) {
      for (let k = 0; k < 8; k += 1) {
        const yaw = (k / 8) * Math.PI * 2;
        for (const pitch of [-0.6, 0, 0.75]) {
          camera.reset();
          settle(camera, spot.x * MM, spot.z * MM, yaw, pitch);
          const p = camera.position;
          expect(p.y).toBeGreaterThanOrEqual(floorAt(p.x, p.z, world) + TERRAIN_PAD - 1e-6);
          for (const c of colliders) expect(insideCollider(c, p.x, p.y, p.z, 0), `${spot.x},${spot.z} yaw ${yaw}`).toBe(false);
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it("follows you up a ladder and onto a top without going inside the structure", () => {
    const camera = new RoyaleCamera(world);
    world.climbs.forEach((c, index) => {
      // On the ladder, the camera follows a point pushed out off the wall (as RoyaleScene does).
      const out = climbFollowOffset(index, world);
      const spots = [
        { x: c.top.x, z: c.top.z, y: c.top.y },
        { x: c.ladder.topX, z: c.ladder.topZ, y: c.top.y },
        { x: c.ladder.x + out.x * 1000, z: c.ladder.z + out.z * 1000, y: Math.round((c.ladder.bottom + c.ladder.top) / 2) },
      ];
      for (const spot of spots) {
        for (let k = 0; k < 8; k += 1) {
          for (const pitch of [-0.6, 0, 0.75]) {
            camera.reset();
            settle(camera, spot.x * MM, spot.z * MM, (k / 8) * Math.PI * 2, pitch, false, spot.y * MM);
            const p = camera.position;
            expect(p.y).toBeGreaterThanOrEqual(floorAt(p.x, p.z, world) + TERRAIN_PAD - 1e-6);
            for (const collider of colliders) expect(insideCollider(collider, p.x, p.y, p.z, 0), `${c.id} yaw ${k}/8 pitch ${pitch}`).toBe(false);
          }
        }
      }
    });
  });

  it("stays over the water's surface behind a swimmer, whichever way it looks", () => {
    const camera = new RoyaleCamera(world);
    // Swimmers float with their feet a swim depth under the surface: the open sea and the falls pool.
    const feet = (world.waterLevelMilli - royale.ROYALE_RULES_V1.swimDepthMilli) * MM;
    for (const [x, z] of [
      [0, -112],
      [world.falls.pool.x * MM, world.falls.pool.z * MM],
    ] as const) {
      for (let k = 0; k < 8; k += 1) {
        for (const pitch of [-0.6, 0, 0.75, 1.2]) {
          camera.reset();
          settle(camera, x, z, (k / 8) * Math.PI * 2, pitch, false, feet);
          expect(camera.position.y).toBeGreaterThanOrEqual(world.waterLevelMilli * MM + TERRAIN_PAD - 1e-6);
        }
      }
    }
  });

  it("hangs behind the shoulder with nothing in the way, and its centre crosses the aim line ahead", () => {
    // Out over open water by the cove, looking out to sea (+Z): nothing blocks the arm.
    const camera = settle(new RoyaleCamera(world), 0, 0, 0, 0, false, 60);
    expect(camera.armFraction).toBeCloseTo(1, 3);
    expect(camera.position.z).toBeLessThan(0);
    // The look target is the point CONVERGE_DISTANCE along the aim (+Z) at chest height.
    expect(camera.target.z).toBeCloseTo(CONVERGE_DISTANCE, 1);
    expect(camera.target.x).toBeCloseTo(0, 3);
  });

  it("pulls further back while gliding from the rocket", () => {
    const walking = settle(new RoyaleCamera(world), 0, 0, 0, 0, false, 60);
    const gliding = settle(new RoyaleCamera(world), 0, 0, 0, 0, true, 60);
    expect(-gliding.position.z).toBeGreaterThan(-walking.position.z + 3);
    expect(-gliding.position.z).toBeGreaterThan(GLIDE_ARM - 1);
  });

  it("traces the arm against the floor", () => {
    const flat = () => 0;
    expect(traceFloor({ x: 0, y: 2, z: 0 }, { x: 0, y: 2, z: -5 }, 0.5, flat)).toBeCloseTo(5, 6);
    // Diving into the ground: stops a pad above it.
    const d = traceFloor({ x: 0, y: 2, z: 0 }, { x: 0, y: -2, z: 0 }, 0.5, flat);
    expect(d).toBeCloseTo(1.5, 1);
    // A wall of ground behind: the arm stops before it.
    const wall = (_x: number, z: number) => (z < -2 ? 10 : 0);
    expect(traceFloor({ x: 0, y: 2, z: 0 }, { x: 0, y: 2, z: -5 }, 0.5, wall)).toBeLessThanOrEqual(2.01);
  });

  it("jolts on a hit and settles, but never under reduced motion", () => {
    const still = settle(new RoyaleCamera(world), 0, 0, 0, 0, false, 60);
    const rest = { ...still.position };
    const input = { x: 0, y: 60, z: 0, visible: true, gliding: false, yaw: 0, pitch: 0 };
    still.kick();
    still.update(1 / 60, input);
    const moved = Math.hypot(still.position.x - rest.x, still.position.y - rest.y, still.position.z - rest.z);
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThanOrEqual(SHAKE_METRES * Math.sqrt(3) + 1e-6);
    for (let t = 0; t < SHAKE_SECONDS + 0.1; t += 1 / 60) still.update(1 / 60, input);
    expect(still.shaking).toBe(0);
    expect(still.position.x).toBeCloseTo(rest.x, 6);

    const gentle = settle(new RoyaleCamera(world), 0, 0, 0, 0, false, 60);
    gentle.gentle = true;
    gentle.kick();
    expect(gentle.shaking).toBe(0);
    gentle.kick(1, SHAKE_SCALE_MAX);
    expect(gentle.shaking).toBe(0);
  });

  it("jolts harder for a ram or a crash (its scale), never past SHAKE_SCALE_MAX", () => {
    const swing = (scale: number) => {
      const camera = settle(new RoyaleCamera(world), 0, 0, 0, 0, false, 60);
      const rest = { ...camera.position };
      const input = { x: 0, y: 60, z: 0, visible: true, gliding: false, yaw: 0, pitch: 0 };
      camera.kick(1, scale);
      let most = 0;
      for (let t = 0; t < SHAKE_SECONDS; t += 1 / 60) {
        camera.update(1 / 60, input);
        most = Math.max(most, Math.hypot(camera.position.x - rest.x, camera.position.y - rest.y, camera.position.z - rest.z));
      }
      return most;
    };
    const hit = swing(1);
    const ram = swing(3);
    expect(ram).toBeGreaterThan(hit * 2);
    expect(swing(99)).toBeLessThanOrEqual(SHAKE_METRES * SHAKE_SCALE_MAX * Math.sqrt(3) + 1e-6);
  });

  it("frames a car from its own arm at the wheel (a truck's longer)", () => {
    const at = (driveArm?: number) => {
      const camera = new RoyaleCamera(world);
      const input = { x: 0, y: 60, z: 0, visible: true, gliding: false, driving: true, driveArm, driveLift: driveArm === undefined ? undefined : 2.4, yaw: 0, pitch: 0 };
      for (let i = 0; i < 240; i += 1) camera.update(1 / 60, input);
      return camera.position;
    };
    // Up in the air over the island's middle, nothing in the way: the arm runs out to its length.
    expect(-at(10.5).z).toBeGreaterThan(-at().z + 2);
    expect(-at().z).toBeGreaterThan(DRIVE_ARM - 1);
  });
});
