/**
 * The royale client's pure helpers (session/royale-logic.ts): entrants and their rigs, the
 * input frame, interpolation, poses, the storm and the HUD snapshot. Headless.
 */
import { AIM_SCALE, AIM_STEPS, AIM_VECTORS, BUTTON, MOVE_MAX, royale, withOrder, type ManualInput } from "@lofi/game-core";
import { describe, expect, it } from "vitest";
import { KEY_BINDINGS, composeInput } from "../../input/mapping";
import { ManualController } from "../../input/controller";
import { InputLatch } from "../../input/latch";
import { ROSTER, isCharacterId } from "../../data/roster";
import { DEFAULT_ROYALE_CHARACTER, entrantCharacters } from "../session/royale-characters";
import {
  DRIVE_LOOK_HOLD,
  DRIVE_PITCH,
  ROYALE_KEY_BINDINGS,
  ROYALE_USE_KEY,
  ROYALE_USE_KEYCAP,
  VEHICLE_KIND_LABEL,
  VEHICLE_STRIDE,
  carSegments,
  driveFollow,
  driveStick,
  interpolateHeading,
  interpolateVehicle,
  royaleDriveInput,
  vehicleYaw,
  KO_FALL_SECONDS,
  KO_SHRINK_SECONDS,
  PLAYER_INDEX,
  ROYALE_ENTRANT_COUNT,
  formatClock,
  interpolateBody,
  knockoutScale,
  placementLine,
  placementTitle,
  randomRoyaleSeed,
  royaleAimFromYaw,
  royaleDifficulties,
  royaleEntrants,
  royaleFrameInput,
  royaleHud,
  royalePose,
  stormView,
  tickSpeed,
  yawFromRoyaleAim,
  withGunControls,
  cycleSlot,
  royaleAim16,
  fireBlock,
  FIRE_BLOCK_LABEL,
  WEAPON_LABELS,
  TIER_LABELS,
  AMMO_LABELS,
  type PoseFacts,
} from "../session/royale-logic";

describe("entrants", () => {
  it("puts you first and nineteen bots after you, all at the level the seed draws (Medium or Hard)", () => {
    const entrants = royaleEntrants();
    expect(entrants).toHaveLength(ROYALE_ENTRANT_COUNT);
    expect(entrants[PLAYER_INDEX]!.id).toBe("you");
    expect(new Set(entrants.map((e) => e.id)).size).toBe(ROYALE_ENTRANT_COUNT);
    const levels = new Set<string>();
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
      const difficulties = royaleDifficulties(seed);
      expect(difficulties[PLAYER_INDEX]).toBeNull();
      const bots = difficulties.slice(1);
      expect(new Set(bots)).toEqual(new Set([royale.royaleLevelForSeed(seed)]));
      levels.add(bots[0]!);
    }
    // No easy bots in a real match; both levels come up.
    expect([...levels].sort()).toEqual(["hard", "medium"]);
  });

  it("drops you as the yeti you picked, among the rest of the crew", () => {
    for (const mine of [DEFAULT_ROYALE_CHARACTER, ROSTER[5]!.id]) {
      const cast = entrantCharacters(mine, ROYALE_ENTRANT_COUNT);
      expect(cast).toHaveLength(ROYALE_ENTRANT_COUNT);
      expect(cast[PLAYER_INDEX]).toBe(mine);
      expect(cast.slice(1)).not.toContain(mine);
      expect(new Set(cast).size).toBe(ROSTER.length);
      expect(cast.every((id) => isCharacterId(id))).toBe(true);
    }
  });

  it("draws a uint32 seed", () => {
    expect(randomRoyaleSeed(() => 0)).toBe(0);
    expect(randomRoyaleSeed(() => 0.999999999999)).toBe(0xffffffff);
    const seed = randomRoyaleSeed();
    expect(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff).toBe(true);
  });
});

describe("input frame", () => {
  const input = (stick: { x: number; y: number }, yaw: number, held = 0): ManualInput =>
    royaleFrameInput(composeInput({ stick, yaw, held, pressed: 0, order: null }));

  it("pushes forward along the camera's facing in the world (= royale sim) frame", () => {
    // yaw 0 looks along world +Z (south): forward is moveZ +127, aim step 0 (+Z).
    expect(input({ x: 0, y: 1 }, 0)).toMatchObject({ moveX: 0, moveZ: MOVE_MAX, aim: 0 });
    // yaw π/2 looks along +X (east): forward is moveX +127, aim step 64.
    expect(input({ x: 0, y: 1 }, Math.PI / 2)).toMatchObject({ moveX: MOVE_MAX, moveZ: 0, aim: 64 });
    // Right of a camera looking +Z is world −X.
    expect(input({ x: 1, y: 0 }, 0)).toMatchObject({ moveX: -MOVE_MAX, moveZ: 0 });
  });

  it("aims where the camera looks for every yaw", () => {
    for (let k = 0; k < 64; k += 1) {
      const yaw = -Math.PI + (k / 64) * Math.PI * 2;
      const frame = input({ x: 0, y: 1 }, yaw);
      // The sim's own aim table: step s faces (x, z) = (sin, cos) × 4096 in the world.
      const [ax, az] = AIM_VECTORS[frame.aim]!;
      expect(ax / AIM_SCALE).toBeCloseTo(Math.sin(yaw), 1);
      expect(az / AIM_SCALE).toBeCloseTo(Math.cos(yaw), 1);
      expect(Math.sin(yawFromRoyaleAim(frame.aim))).toBeCloseTo(ax / AIM_SCALE, 3);
      // Forward moves along the aim.
      const length = Math.hypot(frame.moveX, frame.moveZ);
      expect(frame.moveX / length).toBeCloseTo(Math.sin(yaw), 1);
      expect(frame.moveZ / length).toBeCloseTo(Math.cos(yaw), 1);
      expect(royaleAimFromYaw(yaw)).toBe(frame.aim);
    }
  });

  it("keeps fire, sprint, jump, the use button (switch) and the ability; dash reloads and an order picks a slot", () => {
    const raw: ManualInput = { moveX: 10, moveZ: -20, aim: 200, buttons: withOrder(BUTTON.fire | BUTTON.sprint | BUTTON.jump | BUTTON.dash | BUTTON.switch, "rush"), ability: 3 };
    const out = royaleFrameInput(raw);
    expect(royale.ROYALE_USE_BUTTON).toBe(BUTTON.switch);
    expect(out).toEqual({ moveX: -20, moveZ: -10, aim: (200 + 64) % AIM_STEPS, buttons: BUTTON.fire | BUTTON.sprint | BUTTON.jump | royale.ROYALE_USE_BUTTON, ability: 3, gun: royale.GUN_BUTTON.reload, slot: 1 });
    expect(royaleFrameInput({ moveX: 0, moveZ: 0, aim: 0, buttons: withOrder(0, "regroup") }).slot).toBe(2);
    expect(royaleFrameInput({ moveX: 0, moveZ: 0, aim: 0, buttons: withOrder(0, "defend") }).slot).toBe(3);
    expect(royaleFrameInput({ moveX: 0, moveZ: 0, aim: 0, buttons: 0 })).toEqual({ moveX: 0, moveZ: 0, aim: 64, buttons: 0 });
    expect(Object.is(royaleFrameInput({ moveX: 0, moveZ: 0, aim: 0, buttons: 0 }).moveZ, -0)).toBe(false);
    expect(royaleFrameInput({ moveX: 0, moveZ: 0, aim: 0, buttons: 0 })).not.toHaveProperty("ability");
  });
});

describe("interpolation", () => {
  it("draws a body between its last two ticks, snapping over long jumps", () => {
    const prev = new Float64Array([1000, 2000, 3000, 0, 0, 0]);
    const curr = new Float64Array([1300, 2000, 2700, 9000, 0, 0]);
    const out = { x: 0, y: 0, z: 0 };
    interpolateBody(prev, curr, 0, 0.5, out);
    expect(out.x).toBeCloseTo(1.15, 9);
    expect(out.y).toBeCloseTo(2, 9);
    expect(out.z).toBeCloseTo(2.85, 9);
    expect(interpolateBody(prev, curr, 0, 0, out).x).toBeCloseTo(1, 9);
    expect(interpolateBody(prev, curr, 0, 2, out).x).toBeCloseTo(1.3, 9);
    // 9 m in one tick: drawn where it is.
    expect(interpolateBody(prev, curr, 1, 0.25, out).x).toBeCloseTo(9, 9);
    expect(tickSpeed(prev, curr, 0, 30)).toBeCloseTo(Math.hypot(0.3, 0.3) * 30, 6);
    expect(tickSpeed(prev, curr, 1, 30)).toBe(0);
  });
});

describe("poses", () => {
  const base: PoseFacts = { stage: "ground", airborne: false, flying: false, vy: 0, speed: 0, sinceHit: Infinity, sinceOut: 0 };

  it("follows the sim: glide, fly, jumps, run, idle and the flinch", () => {
    expect(royalePose({ ...base, stage: "glide" })).toBe("glide");
    expect(royalePose({ ...base, flying: true, airborne: true })).toBe("fly");
    expect(royalePose({ ...base, airborne: true, vy: 120 })).toBe("jumpRise");
    expect(royalePose({ ...base, airborne: true, vy: -40 })).toBe("jumpFall");
    expect(royalePose({ ...base, speed: 5 })).toBe("run");
    expect(royalePose({ ...base, speed: 0.1 })).toBe("idle");
    expect(royalePose({ ...base, sinceHit: 0.1 })).toBe("hit");
    // A hit while sprinting doesn't stop the run.
    expect(royalePose({ ...base, speed: 6, sinceHit: 0.1 })).toBe("run");
  });

  it("swims in deep water, moving or still, hit or not (a jump or a fall out of it is in the air)", () => {
    expect(royalePose({ ...base, swimming: true })).toBe("swim");
    expect(royalePose({ ...base, swimming: true, speed: 2.2, sinceHit: 0.1 })).toBe("swim");
    expect(royalePose({ ...base, swimming: true, airborne: true, vy: -10 })).toBe("jumpFall");
    expect(royalePose({ ...base, swimming: true, stage: "out", sinceOut: 0 })).toBe("fall");
  });

  it("climbs on a ladder, moving or holding on", () => {
    expect(royalePose({ ...base, climbing: true })).toBe("climb");
    expect(royalePose({ ...base, climbing: true, sinceHit: 0.1 })).toBe("climb");
    expect(royalePose({ ...base, climbing: true, stage: "out", sinceOut: 0 })).toBe("fall");
  });

  it("plays the knockdown, then the body shrinks away and is gone", () => {
    const out = { ...base, stage: "out" as const };
    expect(royalePose({ ...out, sinceOut: 0 })).toBe("fall");
    expect(royalePose({ ...out, sinceOut: KO_FALL_SECONDS + 0.1 })).toBe("fall");
    expect(royalePose({ ...out, sinceOut: KO_FALL_SECONDS + KO_SHRINK_SECONDS + 0.01 })).toBe("gone");
    expect(knockoutScale(0.5)).toBe(1);
    expect(knockoutScale(KO_FALL_SECONDS + KO_SHRINK_SECONDS / 2)).toBeCloseTo(0.5, 6);
    expect(knockoutScale(KO_FALL_SECONDS + KO_SHRINK_SECONDS)).toBe(0);
  });
});

describe("storm and HUD", () => {
  it("counts the storm's phases and seconds", () => {
    const state = royale.createRoyaleMatch(7, royaleEntrants());
    const view = stormView(state.storm, 30);
    expect(view).toMatchObject({ phase: 1, phases: 6, stage: "wait", secondsLeft: 90, label: "Blizzard moves in", damagePerSecond: 1 });
    expect(stormView({ ...state.storm, stage: "shrink", ticksLeft: 31 }, 30)).toMatchObject({ secondsLeft: 2, label: "Blizzard closing" });
    expect(stormView({ ...state.storm, stage: "closed", phase: 6, ticksLeft: 0 }, 30)).toMatchObject({ secondsLeft: 0, phase: 6 });
    expect(formatClock(90)).toBe("1:30");
    expect(formatClock(5.2)).toBe("0:06");
    expect(formatClock(-3)).toBe("0:00");
  });

  it("reads your health, shield, guns, ammo and place", () => {
    const state = royale.createRoyaleMatch(7, royaleEntrants());
    const hud = royaleHud(state, PLAYER_INDEX, "ready", false);
    const pistol = state.rules.weapons.pistol;
    expect(hud).toMatchObject({ health: 100, shield: 0, alive: 20, total: 20, stage: "glide", gun: royale.PISTOL, slot: royale.SIDEARM_SLOT, mag: pistol.magazine, magazine: pistol.magazine, reserve: state.rules.startAmmo, reload: null, aiming: false, zoom: 1, outside: false, placement: null, won: false, fireReady: 1 });
    const me = state.bodies[PLAYER_INDEX]!;
    royale.giveWeapon(state, me, royale.WEAPON_CLASSES.indexOf("assault"), 2);
    me.fireCooldown = state.rules.weapons.assault.fireTicks / 2;
    me.charges.freeze = 2;
    me.placement = 7;
    me.knockouts = 3;
    const later = royaleHud(state, PLAYER_INDEX, "over", false);
    expect(later).toMatchObject({ gun: royale.WEAPON_CLASSES.indexOf("assault"), gunTier: 2, mag: 30, magazine: 30, reserve: state.rules.ammoCap[1] });
    expect(later.weapons[0]).toEqual({ gun: royale.WEAPON_CLASSES.indexOf("assault"), tier: 2, mag: 30 });
    expect(later.fireReady).toBeCloseTo(0.5, 6);
    // A reload half done, aimed in: the bar, the zoom and the settled share.
    me.reloadTotal = 60;
    me.reloadTicks = 30;
    me.aimTicks = state.rules.weapons.assault.aimSettleTicks;
    expect(royaleHud(state, PLAYER_INDEX, "live", false)).toMatchObject({ reload: 0.5, reloadSeconds: 1, aiming: true, settled: 1, zoom: state.rules.weapons.assault.zoomPermille / 1000 });
    expect(later.charges).toEqual({ fly: 0, magnet: 0, freeze: 2 });
    // The snapshot is a copy: later sim changes don't leak into it.
    me.charges.freeze = 0;
    expect(later.charges.freeze).toBe(2);
    expect(later.swimming).toBe(false);
    expect(later.climbing).toBe(false);
    expect(later.fireBlocked).toBeNull();
    expect(placementTitle(7, 20, false)).toBe("#7 of 20");
    expect(placementTitle(1, 20, true)).toBe("Blasted off!");
    expect(placementLine({ won: false, knockouts: 3, knockedOutBy: 4, placement: 7 })).toBe("A rival knocked you out. 3 knockouts.");
    expect(placementLine({ won: false, knockouts: 1, knockedOutBy: null, placement: 7 })).toBe("The blizzard caught you. 1 knockout.");
    expect(placementLine({ won: true, knockouts: 0, knockedOutBy: null, placement: 1 })).toBe("Last one standing, with 0 knockouts.");
  });
});

describe("cars", () => {
  const space = royale.royaleSpace();
  const R = royale.ROYALE_RULES_V1;

  /** Two entrants landed on Launch Plaza, the match's parked cars kept. */
  function landed(seed = 99): royale.RoyaleState {
    const state = royale.createRoyaleMatch(seed, [{ id: "you", drop: 0 }, { id: "bot", drop: 0 }]);
    while (state.phase === "drop") royale.stepRoyale(state, []);
    state.loot = [];
    return state;
  }

  /** Puts you on your feet beside `car` (its left side, else its right), just inside the reach to get in. */
  function besideCar(state: royale.RoyaleState, car: royale.RoyaleVehicle): void {
    const b = state.bodies[PLAYER_INDEX]!;
    for (const turn of [1024, -1024]) {
      const [hx, hz] = royale.headingVector(car.heading + turn);
      const d = R.vehicleRadiusMilli + R.bodyRadiusMilli + 300;
      const x = car.x + Math.round((hx * d) / 4096);
      const z = car.z + Math.round((hz * d) / 4096);
      if (royale.footingAt(space, x, z) === royale.FOOTING.none) continue;
      Object.assign(b, { x, z, y: royale.standY(space, x, z), airborne: false, hovering: false, swimming: false, wading: false, vy: 0 });
      return;
    }
    throw new Error(`no room beside car ${car.id}`);
  }

  it("names each kind on the plate, out of its own health, in a handful of plates", () => {
    for (const kind of royale.VEHICLE_KIND_NAMES) {
      const state = landed();
      const car = state.vehicles.find((c) => c.kind === kind)!;
      const me = state.bodies[PLAYER_INDEX]!;
      Object.assign(me, { x: car.x, y: car.y, z: car.z, vehicle: car.id });
      car.driver = PLAYER_INDEX;
      const max = royale.vehicleSpec(R, kind).health;
      expect(royaleHud(state, PLAYER_INDEX, "live", false)).toMatchObject({ vehicle: car.id, carKind: kind, carHealth: max, carMaxHealth: max });
      expect(VEHICLE_KIND_LABEL[kind].length).toBeGreaterThan(0);
      expect(carSegments(max)).toBeGreaterThanOrEqual(3);
      expect(carSegments(max)).toBeLessThanOrEqual(9);
    }
    expect(VEHICLE_KIND_LABEL).toEqual({ sports: "Sports car", muscle: "Muscle car", suv: "SUV", pickup: "Pickup", truck: "Heavy truck" });
    expect(carSegments(180)).toBe(4);
    expect(carSegments(900)).toBe(9);
    expect(royaleHud(landed(), PLAYER_INDEX, "live", false)).toMatchObject({ carKind: null, carMaxHealth: 0 });
  });

  it("offers Get in by the sim's side reach: beside a truck's cab, far from its centre", () => {
    const state = landed();
    const truck = state.vehicles.find((c) => c.kind === "truck")!;
    const spec = royale.vehicleSpec(R, "truck");
    const me = state.bodies[PLAYER_INDEX]!;
    let placed = false;
    // Level with the front of its spine (the cab), just inside the reach off either side.
    for (const turn of [1024, -1024]) {
      const [fx, fz] = royale.headingVector(truck.heading);
      const [sx, sz] = royale.headingVector(truck.heading + turn);
      const out = spec.radiusMilli + R.vehicleEnterReachMilli - 200;
      const x = truck.x + Math.round((fx * spec.spineMilli + sx * out) / 4096);
      const z = truck.z + Math.round((fz * spec.spineMilli + sz * out) / 4096);
      if (royale.footingAt(space, x, z) === royale.FOOTING.none) continue;
      Object.assign(me, { x, z, y: royale.standY(space, x, z), airborne: false, hovering: false, swimming: false, wading: false, vy: 0 });
      placed = true;
      break;
    }
    expect(placed).toBe(true);
    // Match v4 measured 2.6 m from the centre: the cab is well past that, and still in reach.
    expect(Math.hypot(me.x - truck.x, me.z - truck.z)).toBeGreaterThan(2600 + 1000);
    for (const other of state.vehicles) if (other !== truck) other.x += 1_000_000;
    expect(royaleHud(state, PLAYER_INDEX, "live", false).canEnter).toBe(truck.id);
    // A step further out than the reach: no prompt.
    const [sx, sz] = [me.x - truck.x, me.z - truck.z];
    const k = 1 + 600 / Math.hypot(sx, sz);
    Object.assign(me, { x: truck.x + Math.round(sx * k), z: truck.z + Math.round(sz * k) });
    me.y = royale.standY(space, me.x, me.z);
    expect(royaleHud(state, PLAYER_INDEX, "live", false).canEnter).toBe(-1);
  });

  it("binds E (not Tab) to the use button; F, C, Q, Space and WASD keep their jobs", () => {
    expect(ROYALE_USE_KEY).toBe("KeyE");
    expect(ROYALE_USE_KEYCAP).toBe("E");
    expect(ROYALE_KEY_BINDINGS.KeyE).toBe("switch");
    expect(ROYALE_KEY_BINDINGS).not.toHaveProperty("Tab");
    for (const [code, action] of [["KeyF", "fly"], ["KeyC", "magnet"], ["KeyQ", "freeze"], ["Space", "jump"], ["KeyW", "forward"], ["KeyA", "left"], ["KeyS", "back"], ["KeyD", "right"]] as const) {
      expect(ROYALE_KEY_BINDINGS[code]).toBe(action);
    }
    // A Royale controller: E reaches the sim as the use button, once per press.
    const controller = new ManualController({ keyBindings: ROYALE_KEY_BINDINGS }, 0);
    expect(controller.keyDown("Tab")).toBe(false);
    expect(controller.keyDown("KeyE")).toBe(true);
    const latch = new InputLatch(0);
    latch.push(royaleFrameInput(controller.read()));
    expect(latch.take().buttons & royale.ROYALE_USE_BUTTON).toBe(royale.ROYALE_USE_BUTTON);
    latch.push(royaleFrameInput(controller.read()));
    expect(latch.take().buttons & royale.ROYALE_USE_BUTTON).toBe(0);
    // 3v3's controller is untouched: E is the Magnet there, Tab still switches.
    const battle = new ManualController({}, 0);
    expect(KEY_BINDINGS.KeyE).toBe("magnet");
    expect(battle.keyDown("Tab")).toBe(true);
  });

  it("reads the stick as throttle (up/down) and steer (left/right), a diagonal at full tilt on both", () => {
    expect(driveStick({ x: 0, y: 1 })).toEqual({ throttle: 1, steer: 0 });
    expect(driveStick({ x: 0, y: -1 })).toEqual({ throttle: -1, steer: 0 });
    expect(driveStick({ x: 1, y: 0 })).toEqual({ throttle: 0, steer: 1 });
    expect(driveStick({ x: -1, y: 0 })).toEqual({ throttle: 0, steer: -1 });
    expect(driveStick({ x: 0, y: 0 })).toEqual({ throttle: 0, steer: 0 });
    expect(driveStick({ x: Number.NaN, y: 0.5 })).toEqual({ throttle: 0.5, steer: 0 });
    // W + D on a keyboard is a 71% diagonal: full throttle and full steer at the wheel.
    const wd = driveStick({ x: Math.SQRT1_2, y: Math.SQRT1_2 });
    expect(wd.throttle).toBeCloseTo(1, 9);
    expect(wd.steer).toBeCloseTo(1, 9);
    // Part throttle stays part throttle.
    const gentle = driveStick({ x: 0.2, y: 0.4 });
    expect(gentle.throttle).toBeCloseTo(Math.hypot(0.2, 0.4), 9);
    expect(gentle.steer).toBeCloseTo(Math.hypot(0.2, 0.4) / 2, 9);
  });

  it("maps driving onto the sim's contract: moveZ throttle, moveX steer (+ right), only the use button", () => {
    expect(royaleDriveInput({ x: 0, y: 1 }, 0, 12)).toEqual({ moveX: 0, moveZ: MOVE_MAX, aim: 12, buttons: 0 });
    expect(royaleDriveInput({ x: 0, y: -1 }, 0, 12)).toMatchObject({ moveX: 0, moveZ: -MOVE_MAX });
    expect(royaleDriveInput({ x: 1, y: 0 }, 0, 12)).toMatchObject({ moveX: MOVE_MAX, moveZ: 0 });
    expect(royaleDriveInput({ x: -1, y: 0 }, 0, 12)).toMatchObject({ moveX: -MOVE_MAX, moveZ: 0 });
    expect(royaleDriveInput({ x: Math.SQRT1_2, y: Math.SQRT1_2 }, 0, 0)).toMatchObject({ moveX: MOVE_MAX, moveZ: MOVE_MAX });
    const all = BUTTON.fire | BUTTON.sprint | BUTTON.jump | BUTTON.dash | royale.ROYALE_USE_BUTTON;
    expect(royaleDriveInput({ x: 0, y: 0 }, all, 0).buttons).toBe(royale.ROYALE_USE_BUTTON);
    expect(royaleDriveInput({ x: 0, y: 0 }, 0, 0)).not.toHaveProperty("ability");
    expect(Object.is(royaleDriveInput({ x: -0.001, y: -0.001 }, 0, 0).moveX, -0)).toBe(false);
    // Relative to the car: the same keys drive the same way wherever the camera looks.
    for (const yaw of [0, 1.3, Math.PI, -2.2]) {
      const controller = new ManualController({ keyBindings: ROYALE_KEY_BINDINGS }, yaw);
      controller.keyDown("KeyW");
      controller.keyDown("KeyD");
      const frame = royaleFrameInput(controller.read());
      expect(royaleDriveInput(controller.stick(), frame.buttons, frame.aim)).toMatchObject({ moveX: MOVE_MAX, moveZ: MOVE_MAX });
    }
  });

  it("drives a real car end to end: E gets in, W goes along the car, D turns right, S brakes, E gets out", () => {
    const state = landed();
    // An SUV: the base car, so its health is rules.vehicleHealth.
    const car = state.vehicles.find((c) => c.kind === "suv")!;
    besideCar(state, car);
    const controller = new ManualController({ keyBindings: ROYALE_KEY_BINDINGS }, 2.5);
    const latch = new InputLatch(0);
    const me = state.bodies[PLAYER_INDEX]!;
    /** One tick of RoyaleControls: on foot the royale frame, at the wheel the drive input. */
    const tick = () => {
      const frame = royaleFrameInput(controller.read());
      latch.push(me.vehicle >= 0 ? royaleDriveInput(controller.stick(), frame.buttons, frame.aim) : frame);
      royale.stepRoyale(state, [latch.take(), null]);
    };
    expect(royale.vehicleToEnter(state, me)).toBe(car.id);
    expect(royaleHud(state, PLAYER_INDEX, "live", false)).toMatchObject({ vehicle: -1, canEnter: car.id, carHealth: 0 });
    controller.keyDown("KeyE");
    tick();
    controller.keyUp("KeyE");
    expect(me.vehicle).toBe(car.id);
    expect(car.driver).toBe(PLAYER_INDEX);
    expect(state.events).toContainEqual({ kind: "vehicle", who: PLAYER_INDEX, vehicle: car.id, action: "enter" });
    expect(royaleHud(state, PLAYER_INDEX, "live", false)).toMatchObject({ vehicle: car.id, canEnter: -1, carHealth: R.vehicleHealth, carMaxHealth: R.vehicleHealth });
    expect(royalePose({ stage: "ground", airborne: false, flying: false, vy: 0, speed: 5, sinceHit: 0, sinceOut: 0, driving: true })).toBe("drive");

    // W: along the car's heading, whatever the camera's yaw (2.5 rad here).
    const start = { x: car.x, z: car.z, heading: car.heading };
    const [hx, hz] = royale.headingVector(start.heading);
    controller.keyDown("KeyW");
    for (let i = 0; i < 12; i += 1) tick();
    expect(car.speed).toBeGreaterThan(0);
    const along = (car.x - start.x) * hx + (car.z - start.z) * hz;
    const across = Math.abs((car.x - start.x) * hz - (car.z - start.z) * hx);
    expect(along).toBeGreaterThan(0);
    expect(across).toBeLessThan(along * 0.05);
    expect(me.x).toBe(car.x);
    expect(me.z).toBe(car.z);

    // D while rolling: a right turn lowers the heading (vehicles.ts).
    controller.keyDown("KeyD");
    const before = car.heading;
    for (let i = 0; i < 4; i += 1) tick();
    const turned = ((car.heading - before + 2048 + 4096) % 4096) - 2048;
    expect(turned).toBeLessThan(0);
    expect(car.steer).toBe(MOVE_MAX);
    controller.keyUp("KeyD");

    // S: brakes.
    controller.keyUp("KeyW");
    controller.keyDown("KeyS");
    const rolling = car.speed;
    tick();
    expect(car.speed).toBeLessThan(rolling);
    for (let i = 0; i < 40 && car.speed > 0; i += 1) tick();
    controller.keyUp("KeyS");
    for (let i = 0; i < 40 && car.speed !== 0; i += 1) tick();

    // G again: out beside the car.
    controller.keyDown("KeyE");
    tick();
    controller.keyUp("KeyE");
    expect(me.vehicle).toBe(-1);
    expect(car.driver).toBeNull();
    expect(Math.hypot(me.x - car.x, me.z - car.z)).toBeGreaterThan(R.vehicleRadiusMilli);
  });

  it("draws a car between ticks the short way round, and swings the view behind it", () => {
    const prev = [0, 0, 0, 4090, 1000, 200, 3000, 10];
    const curr = [0, 0, 0, 4090, 1300, 200, 2800, 4090];
    const out = { x: 0, y: 0, z: 0, yaw: 0 };
    interpolateVehicle(prev, curr, 1, 0.5, out);
    expect(out.x).toBeCloseTo(1.15, 9);
    expect(out.z).toBeCloseTo(2.9, 9);
    // 10 → 4090 is 16 steps clockwise, not 4080 the other way.
    expect(out.yaw).toBeCloseTo(vehicleYaw(2), 9);
    expect(interpolateHeading(4090, 10, 0.5)).toBeCloseTo(4098, 9);
    expect(vehicleYaw(1024)).toBeCloseTo(Math.PI / 2, 9);
    expect(VEHICLE_STRIDE).toBe(4);
    // A long jump (a respawn) snaps.
    interpolateVehicle([0, 0, 0, 0], [9000, 0, 0, 1024], 0, 0.1, out);
    expect(out.x).toBe(9);

    const view = { yaw: 0, pitch: 0.4 };
    // Looking about just now: the view stays put.
    driveFollow(view, Math.PI / 2, 0.1, 0.2);
    expect(view).toEqual({ yaw: 0, pitch: 0.4 });
    for (let i = 0; i < 120; i += 1) driveFollow(view, Math.PI / 2, 1 / 60, DRIVE_LOOK_HOLD + i / 60);
    expect(view.yaw).toBeCloseTo(Math.PI / 2, 2);
    expect(view.pitch).toBeCloseTo(DRIVE_PITCH, 2);
    // The short way round across ±π.
    const back = { yaw: 3, pitch: 0 };
    driveFollow(back, -3, 0.05, 5);
    expect(back.yaw).toBeGreaterThan(3);
  });
});

describe("guns (match v6)", () => {
  const R = royale.ROYALE_RULES_V1;

  it("folds the gun controls into your input: aim in held, a reload, a slot, the rise", () => {
    const base = { moveX: 0, moveZ: 0, aim: 0, buttons: 0 };
    expect(withGunControls({ ...base }, { aim: true, reload: false, slot: 0, rise: null })).toEqual({ ...base, gun: royale.GUN_BUTTON.aim });
    expect(withGunControls({ ...base }, { aim: false, reload: true, slot: 2, rise: 133.6 })).toEqual({ ...base, gun: royale.GUN_BUTTON.reload, slot: 2, rise: 134 });
    expect(withGunControls({ ...base, slot: 3 }, { aim: false, reload: false, slot: 1, rise: 5000 })).toEqual({ ...base, slot: 3, rise: royale.RISE_MAX });
    expect(withGunControls({ ...base }, { aim: false, reload: false, slot: 0, rise: null })).toEqual(base);
  });

  it("cycles to the next slot that holds a gun, either way, or none", () => {
    const smg = { gun: 1, tier: 0, mag: 30 };
    const pistol = { gun: 0, tier: 0, mag: 12 };
    expect(cycleSlot([smg, null, pistol], 2, 1)).toBe(1);
    expect(cycleSlot([smg, null, pistol], 0, 1)).toBe(3);
    expect(cycleSlot([smg, null, pistol], 0, -1)).toBe(3);
    expect(cycleSlot([null, null, pistol], 2, 1)).toBe(0);
  });

  it("aims to the sixteenth of a step: royaleAim16 matches the sim's headings", () => {
    for (const yaw of [0, 0.3, 1.2, -2.5, Math.PI]) {
      const { aim, fine } = royaleAim16(yaw);
      expect(aim).toBeGreaterThanOrEqual(0);
      expect(aim).toBeLessThan(AIM_STEPS);
      expect(fine).toBeGreaterThanOrEqual(0);
      expect(fine).toBeLessThan(16);
      // The same direction as the sim's heading toward it, to the sixteenth.
      const heading = royale.headingToward(Math.round(Math.sin(yaw) * 100_000), Math.round(Math.cos(yaw) * 100_000));
      const diff = (((aim * 16 + fine - heading) % 4096) + 4096) % 4096;
      expect(Math.min(diff, 4096 - diff)).toBeLessThanOrEqual(1);
    }
    expect(royaleAim16(Number.NaN)).toEqual({ aim: 0, fine: 0 });
  });

  it("says why fire does nothing with an empty gun and no rounds", () => {
    const state = royale.createRoyaleMatch(7, royaleEntrants());
    const me = state.bodies[PLAYER_INDEX]!;
    me.stage = "ground";
    expect(fireBlock(me, state)).toBeNull();
    me.weapons[me.slot]!.mag = 0;
    expect(fireBlock(me, state)).toBeNull();
    me.ammo[0] = 0;
    expect(fireBlock(me, state)).toBe("empty");
    expect(FIRE_BLOCK_LABEL.empty).toMatch(/ammo/i);
    me.swimming = true;
    expect(fireBlock(me, state)).toBe("swimming");
  });

  it("names guns and their rarities; the swap the use key would take", () => {
    expect(WEAPON_LABELS).toHaveLength(royale.WEAPON_CLASSES.length);
    expect(TIER_LABELS).toHaveLength(royale.WEAPON_TIERS.length);
    expect(AMMO_LABELS).toHaveLength(royale.AMMO_KINDS.length);
    const state = royale.createRoyaleMatch(7, royaleEntrants());
    while (state.bodies[PLAYER_INDEX]!.stage === "glide") royale.stepRoyale(state, []);
    const me = state.bodies[PLAYER_INDEX]!;
    state.loot = [{ id: 1, kind: "weapon", tier: 3, gun: royale.SNIPER, amount: 5, x: me.x, y: me.y, z: me.z }];
    me.weapons[0] = { gun: 1, tier: 0, mag: 1 };
    me.weapons[1] = { gun: 2, tier: 0, mag: 1 };
    const hud = royaleHud(state, PLAYER_INDEX, "live", false);
    if (hud.canEnter < 0) expect(hud.swap).toEqual({ gun: royale.SNIPER, tier: 3 });
    expect(R.weapons.sniper.zoomPermille).toBeLessThan(R.weapons.assault.zoomPermille);
  });
});
