import { campaign } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { DRIVE_ARM, DRIVE_OVER_ROOF, DRIVE_PITCH, crashShake, driveCamera, driveThrottle, trialClock } from "./drive-view";
import { OPEN_CHASE } from "./open-chase";
import { playPrompt } from "./traversal-view";
import { OpenWalker, SIM_HZ, type VehiclePose } from "./walker";

const ch = campaign.buildChapter1();
const vehicleAt = (id: string): campaign.VehicleSpot => ch.spawns.vehicles.find((v) => v.id === id)!;

/** Stands the walker's body at (x, z) mm on the ground there. */
function stand(w: OpenWalker, x: number, z: number): void {
  w.teleport(x / 1000, z / 1000);
  w.step();
}

describe("open world at the wheel", () => {
  it("prompts Drive by a car, gets in with E, drives on the raw stick and gets out again", () => {
    const spot = vehicleAt("car-motor-pool-1");
    const w = new OpenWalker(ch, spot.x / 1000 - 1.8, spot.z / 1000);
    stand(w, spot.x - 1800, spot.z);
    const i = ch.spawns.vehicles.indexOf(spot);
    expect(campaign.vehicleInReach(ch, w.state)).toBe(i);
    expect(playPrompt(ch, w.state).interact).toBe("Drive");
    w.interact();
    w.advance(2 / SIM_HZ + 1e-6);
    expect(w.mode).toBe("drive");
    expect(w.driving).toBe(i);
    expect(playPrompt(ch, w.state)).toEqual({ interact: "Get out", drop: null });
    // Full throttle (the stick's vertical, raw) for 2 s: it moves off along its heading.
    const v = w.state.vehicles[i]!;
    const from = { x: v.x, z: v.z };
    w.setInput(0, ch.world.rules.stickMax, false);
    for (let k = 0; k < 20; k += 1) w.advance(0.1);
    expect(v.speed).toBeGreaterThan(8000);
    const [hx, hz] = [Math.sin((v.heading * Math.PI * 2) / 4096), Math.cos((v.heading * Math.PI * 2) / 4096)];
    expect((v.x - from.x) * hx + (v.z - from.z) * hz).toBeGreaterThan(5000);
    // Drawn between its last two ticks, its yaw the short way round.
    w.advance(0.5 / SIM_HZ);
    const pose: VehiclePose = w.vehicleDrawn(i, { x: 0, y: 0, z: 0, yaw: 0 });
    expect(Math.hypot(pose.x - v.x / 1000, pose.z - v.z / 1000)).toBeLessThan(1);
    expect(Math.abs(Math.sin(pose.yaw) - hx)).toBeLessThan(0.05);
    // The handbrake held with the brakes stops it; E gets out beside it.
    w.setInput(0, -ch.world.rules.stickMax, false, true);
    for (let k = 0; k < 30 && v.speed > 0; k += 1) w.advance(0.1);
    w.setInput(0, 0, false);
    w.advance(0.3);
    w.interact();
    w.advance(2 / SIM_HZ + 1e-6);
    expect(w.mode).toBe("ground");
    expect(w.state.vehicles[i]!.driven).toBe(false);
  });

  it("leaves the car parked where it is when you travel away from the wheel", () => {
    const spot = vehicleAt("car-motor-pool-2");
    const w = new OpenWalker(ch, spot.x / 1000 - 1.8, spot.z / 1000);
    stand(w, spot.x - 1800, spot.z);
    w.interact();
    w.advance(2 / SIM_HZ + 1e-6);
    const i = w.driving;
    expect(i).toBeGreaterThanOrEqual(0);
    w.teleport(ch.spawns.start.x / 1000, ch.spawns.start.z / 1000);
    expect(w.driving).toBe(-1);
    expect(w.state.vehicles[i]!).toMatchObject({ driven: false, speed: 0, steer: 0 });
  });

  it("prompts Start course at a trial's marker, and Quit course on C while it runs", () => {
    const course = ch.trials[0]!;
    const w = new OpenWalker(ch, course.start.x / 1000, course.start.z / 1000);
    stand(w, course.start.x, course.start.z);
    expect(playPrompt(ch, w.state).interact).toBe("Start course");
    w.interact();
    w.advance(2 / SIM_HZ + 1e-6);
    expect(w.state.trial.active).toBe(true);
    expect(playPrompt(ch, w.state)).toEqual({ interact: "Restart course", drop: "Quit course" });
    w.drop();
    w.advance(2 / SIM_HZ + 1e-6);
    expect(w.state.trial.active).toBe(false);
    expect(w.log.some((e) => e.kind === "trial-quit")).toBe(true);
  });

  it("puts the drive camera behind by kind, further with speed, its lens about 2.5 m over the roof", () => {
    for (const kind of ["sports", "suv", "truck", "boat"] as const) {
      const height = campaign.CAMPAIGN_VEHICLE_RULES.kinds[kind].heightMilli / 1000;
      const slow = driveCamera(kind, height, 0);
      const fast = driveCamera(kind, height, 1);
      expect(OPEN_CHASE.armLength + slow.arm).toBeCloseTo(DRIVE_ARM[kind], 6);
      expect(fast.arm).toBeGreaterThan(slow.arm);
      expect(fast.fov).toBeGreaterThan(slow.fov);
      const arm = OPEN_CHASE.armLength + slow.arm;
      const lens = OPEN_CHASE.pivotHeight + OPEN_CHASE.lift + slow.lift - Math.sin(DRIVE_PITCH) * arm;
      expect(lens - height).toBeCloseTo(DRIVE_OVER_ROOF, 6);
      expect(slow.shoulder).toBe(0);
    }
  });

  it("takes the throttle from a pad's triggers when pressed, else the stick; shakes harder for harder crashes", () => {
    expect(driveThrottle(0.4, { left: 0, right: 0 })).toBe(0.4);
    expect(driveThrottle(0.4, { left: 0, right: 1 })).toBe(1);
    expect(driveThrottle(1, { left: 0.8, right: 0 })).toBeCloseTo(-0.8, 6);
    expect(crashShake(3000)).toBeLessThan(crashShake(12_000));
    expect(crashShake(40_000)).toBe(1);
  });

  it("formats a trial's time as m:ss.cc", () => {
    expect(trialClock(0)).toBe("0:00.00");
    expect(trialClock(3885)).toBe("1:04.75");
    expect(trialClock(60 * 61 + 30)).toBe("1:01.50");
  });
});
