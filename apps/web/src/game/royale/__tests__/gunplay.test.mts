import { describe, expect, it } from "vitest";
import { royale } from "@lofi/game-core";
import { BoxGeometry, Group, MeshStandardMaterial, Quaternion, Vector3 } from "three";
import { spreadGap } from "../session/royale-logic";
import { GunInput } from "../session/gun-input";
import { AIM_DEFAULTS, readAimSettings } from "../session/aim-settings";
import { GUN_CLASSES, type GunKit } from "../scene/gun-kit";
import { AMMO_BOX_KINDS, buildAmmoBox, buildCasing } from "../scene/gun-models";
import { HeldGun, MAG_OUT, cycleBolt, reloadPose, type GunMotion } from "../scene/held-gun";
import { GUN_GRIP } from "../scene/rifle-hold";
import { SnowRounds, type Round } from "../scene/snow-fx";

/** Royale gunplay on the client: the gun in both paws, its reload, bolt and pump; the snow's flight; the gun's buttons. */

const UNIT = 1.9;
const box = () => new BoxGeometry(0.05, 0.1, 0.8);
const kit: GunKit = {
  models: GUN_CLASSES.map((cls) => ({
    cls,
    body: box(),
    mag: box(),
    bolt: box(),
    mid: box(),
    far: box(),
    magSeat: new Vector3(0, 0.05, 0),
    boltSeat: new Vector3(-0.03, 0.13, -0.05),
    boltTravel: new Vector3(0, 0, -0.08),
    support: new Vector3(0, 0.1, 0.05),
    muzzle: new Vector3(0, 0.13, 0.5),
    ejectPort: new Vector3(-0.03, 0.13, 0),
    ejectDir: new Vector3(-1, 0.4, 0).normalize(),
  })),
  materials: GUN_CLASSES.map(() => [0, 1, 2, 3].map(() => new MeshStandardMaterial())),
};
const MOTION: GunMotion = { yaw: 0, pitch: 0, reload: null, sinceShot: Number.POSITIVE_INFINITY, cycle: 1, draw: 1, raise: 1 };

/** A body root holding a stand-in skeleton, its chest turned `twist` from ahead by whatever clip it's on. */
function fixture(twist = 0) {
  const world = new Group();
  const bodyRoot = new Group();
  bodyRoot.scale.setScalar(UNIT);
  world.add(bodyRoot);
  const model = new Group();
  bodyRoot.add(model);
  const joint = (name: string, parent: Group, x: number, y: number, z = 0): Group => {
    const bone = new Group();
    bone.name = name;
    bone.position.set(x, y, z);
    parent.add(bone);
    return bone;
  };
  const chest = joint("Spine02", joint("Spine01", joint("Spine", model, 0, 0.6), 0, 0.1), 0, 0.1);
  chest.rotation.y = twist;
  joint("headfront", joint("Head", chest, 0, 0.25), 0, 0, 0.1);
  for (const [side, x] of [
    ["Left", 0.1],
    ["Right", -0.1],
  ] as const) {
    const arm = joint(`${side}Arm`, joint(`${side}Shoulder`, chest, x, 0.1), 0, 0.08);
    joint(`${side}Hand`, joint(`${side}ForeArm`, arm, 0, 0.2), 0, 0.2);
  }
  const weapon = new HeldGun(model, kit);
  bodyRoot.add(weapon.root);
  const palm = (side: "Left" | "Right") => {
    world.updateMatrixWorld(true);
    const hand = model.getObjectByName(`${side}Hand`)!;
    return hand.getWorldPosition(new Vector3()).add(new Vector3(0, 0.06 * UNIT, 0).applyQuaternion(hand.getWorldQuaternion(new Quaternion())));
  };
  return { world, bodyRoot, model, chest, weapon, palm };
}
const barrel = (weapon: HeldGun) => new Vector3(0, 0, 1).applyQuaternion(weapon.root.getWorldQuaternion(new Quaternion()));

describe("held gun", () => {
  const ASSAULT = royale.WEAPON_CLASSES.indexOf("assault");

  it("has a gun for each of the match's classes, in its order", () => {
    expect(GUN_CLASSES).toEqual([...royale.WEAPON_CLASSES]);
    for (const kind of AMMO_BOX_KINDS) expect(buildAmmoBox(kind).getAttribute("position").count).toBeGreaterThan(0);
    expect(buildCasing().getAttribute("position").count).toBeGreaterThan(0);
  });

  it("points every gun exactly where it's aimed, whichever way the body's clip has turned the chest, with a paw on the grip", () => {
    for (let gun = 0; gun < GUN_CLASSES.length; gun += 1)
      for (const twist of [-0.9, 0, 0.9]) {
        const { world, bodyRoot, weapon, palm } = fixture(twist);
        world.position.set(8, 4, -12);
        world.rotation.y = 1.2;
        weapon.update(bodyRoot, gun, 1, "full", { ...MOTION, yaw: 1.4, pitch: 0.2 });
        const way = barrel(weapon);
        expect(Math.atan2(way.x, way.z), GUN_CLASSES[gun]).toBeCloseTo(1.4, 3);
        expect(Math.asin(way.y)).toBeCloseTo(0.2, 3);
        expect(palm("Right").distanceTo(weapon.root.localToWorld(GUN_GRIP.clone()))).toBeLessThan(0.08);
        const dir = new Vector3();
        expect(weapon.eject(new Vector3(), dir)).toBe(true);
        expect(dir.length()).toBeCloseTo(1, 5);
      }
  });

  it("kicks up and back with a shot, and settles on the aim", () => {
    const { bodyRoot, weapon } = fixture();
    const at = (sinceShot: number) => {
      weapon.restore();
      weapon.update(bodyRoot, ASSAULT, 0, "full", { ...MOTION, sinceShot });
      return { rise: barrel(weapon).y, z: weapon.root.position.z };
    };
    const rest = at(Number.POSITIVE_INFINITY);
    const kicked = at(0.03);
    expect(kicked.rise).toBeGreaterThan(rest.rise + 0.005);
    expect(kicked.z).toBeLessThan(rest.z);
    expect(at(1).rise).toBeCloseTo(rest.rise, 3);
  });

  it("reloads: pulls the magazine (gone midway) with the other paw on it, then all back", () => {
    const { bodyRoot, weapon, palm } = fixture();
    const at = (reload: number | null) => {
      weapon.restore();
      weapon.update(bodyRoot, ASSAULT, 0, "full", { ...MOTION, reload });
      const left = palm("Left");
      const mag = weapon.root.getObjectByName("held-gun-mag")!;
      return { left, mag, magAt: mag.getWorldPosition(new Vector3()), quat: weapon.root.quaternion.clone(), y: mag.position.y };
    };
    const before = at(null);
    const pulled = at(0.3);
    expect(pulled.quat.angleTo(before.quat)).toBeGreaterThan(0.2);
    expect(pulled.y).toBeLessThan(before.y - 0.05);
    expect(pulled.left.distanceTo(pulled.magAt)).toBeLessThan(before.left.distanceTo(pulled.magAt));
    expect(at((MAG_OUT[0] + MAG_OUT[1]) / 2).mag.visible).toBe(false);
    const done = at(1);
    expect(done.mag.visible).toBe(true);
    expect(done.quat.angleTo(before.quat)).toBeLessThan(1e-3);
  });

  it("cycles a sniper's bolt and a shotgun's pump inside the fire cycle; an automatic's bolt blows back", () => {
    for (const cls of ["sniper", "shotgun"] as const) {
      expect(cycleBolt(cls, 0, 1.5)).toBe(0);
      expect(Math.max(...[0.3, 0.45, 0.6, 0.75].map((t) => cycleBolt(cls, t * 1.5, 1.5)))).toBeGreaterThan(0.9);
      expect(cycleBolt(cls, 1.5, 1.5)).toBe(0);
    }
    expect(cycleBolt("assault", 0.2, 0.13)).toBe(0);
    expect(cycleBolt("smg", Number.POSITIVE_INFINITY, 0.1)).toBe(0);
    expect(reloadPose(0.5).lower).toBeCloseTo(1, 5);
    expect(reloadPose(0).lower + reloadPose(1).lower).toBe(0);
  });

  it("gives the body back to its mixer, and puts nothing up without a gun", () => {
    const { bodyRoot, model, chest, weapon } = fixture(0.4);
    const arm = model.getObjectByName("LeftArm")!;
    arm.quaternion.setFromAxisAngle(new Vector3(1, 0, 0), 0.4);
    const mixed = [arm.quaternion.clone(), chest.quaternion.clone()];
    weapon.update(bodyRoot, royale.PISTOL, 0, "full", { ...MOTION, yaw: 1 });
    expect(arm.quaternion.angleTo(mixed[0]!)).toBeGreaterThan(0.1);
    weapon.restore();
    expect(arm.quaternion.angleTo(mixed[0]!)).toBeLessThan(1e-6);
    expect(chest.quaternion.angleTo(mixed[1]!)).toBeLessThan(1e-6);
    weapon.update(bodyRoot, -1, 0, "full", MOTION);
    expect(weapon.root.visible).toBe(false);
    expect(weapon.muzzle(new Vector3())).toBeNull();
  });
});

describe("a round of snow", () => {
  it("leaves the muzzle, follows the match's own fall, and lands exactly where the match says", () => {
    const rounds = new SnowRounds(0.011);
    const muzzle = new Vector3(0.3, 1.4, 0.8);
    rounds.fire(5, 0, 2, 0.07, { x: 0, y: 1.2, z: 0 }, { x: 0, y: 0, z: 3.8 }, muzzle);
    const seen: Vector3[] = [];
    const landed: Round[] = [];
    const step = (ticks: number) => rounds.update(ticks, (round) => seen.push(round.was.clone(), round.at.clone()), (round) => landed.push(round));
    step(0.5);
    expect(seen[0]!.distanceTo(muzzle)).toBeLessThan(1e-6);
    for (let k = 0; k < 15; k += 1) step(0.5);
    // Eight ticks out: 8 × 3.8 m on, and down by the ticks' falls added up.
    expect(rounds.live[0]!.at.z).toBeCloseTo(8 * 3.8, 3);
    expect(rounds.live[0]!.at.y).toBeCloseTo(1.2 - (0.011 * 8 * 7) / 2, 3);
    const end = new Vector3(0, 0.6, 36);
    expect(rounds.burst(5, 9.5, end)).not.toBeNull();
    for (let k = 0; k < 6; k += 1) step(0.5);
    expect(landed).toHaveLength(1);
    expect(landed[0]!.at.distanceTo(end)).toBeLessThan(1e-6);
    expect(rounds.live).toHaveLength(0);
    rounds.dispose();
  });
});

describe("aim settings", () => {
  it("reads what was saved, inside its limits, and the standard ones for anything else", () => {
    expect(readAimSettings(null)).toEqual(AIM_DEFAULTS);
    expect(readAimSettings("{oops")).toEqual(AIM_DEFAULTS);
    expect(readAimSettings(JSON.stringify({ look: 99, help: "strong", toggleAim: true, invertY: "yes" }))).toEqual({ ...AIM_DEFAULTS, look: 2.5, help: "strong", toggleAim: true });
  });
});

describe("gun input", () => {
  const weapons = [{ gun: 1, tier: 0, mag: 30 }, null, { gun: 0, tier: 0, mag: 12 }];

  it("aims in while any device holds it; latches a reload, a slot or a cycle until taken", () => {
    const input = new GunInput();
    expect(input.take(weapons, 2, null)).toEqual({ aim: false, reload: false, slot: 0, rise: null });
    input.toggleAim();
    input.pressReload();
    input.cycleSlot(1);
    expect(input.take(weapons, 2, 120)).toEqual({ aim: true, reload: true, slot: 1, rise: 120 });
    expect(input.take(weapons, 2, null)).toEqual({ aim: true, reload: false, slot: 0, rise: null });
    input.pickSlot(3);
    input.cycleSlot(1);
    expect(input.take(weapons, 0, null).slot).toBe(3);
    input.pollPad({ buttons: [0, 1, 2, 3, 4, 5, 6].map((i) => ({ pressed: i === 6 })) });
    input.toggleAim();
    expect(input.aiming).toBe(true);
    input.releaseAll();
    expect(input.aiming).toBe(false);
    expect(input.aimToggled).toBe(false);
  });

  it("tells the overlay when the Aim toggle changes", () => {
    const input = new GunInput();
    let calls = 0;
    const off = input.subscribe(() => (calls += 1));
    input.toggleAim();
    input.toggleAim();
    off();
    input.toggleAim();
    expect(calls).toBe(2);
  });
});

describe("the reticle's spread", () => {
  it("opens with the spread, and closes zoomed in", () => {
    const hip = spreadGap(26, 62, 800);
    expect(hip).toBeGreaterThan(spreadGap(6, 62, 800));
    expect(spreadGap(0, 62, 800)).toBe(6);
    // The same spread on a zoomed lens covers more of the screen.
    expect(spreadGap(6, 62 * 0.7, 800)).toBeGreaterThan(spreadGap(6, 62, 800));
    expect(spreadGap(450, 62, 800)).toBe(36);
    expect(spreadGap(100_000, 62, 800)).toBe(36);
  });
});
