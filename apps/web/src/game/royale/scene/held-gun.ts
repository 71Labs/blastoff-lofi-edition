/**
 * The gun an entrant holds. rifle-hold.ts puts it at the shoulder and brings the paws to it; this
 * moves it. A shot throws it back and tips the muzzle up, then it settles. A reload rolls it to show
 * the magazine, which the left paw pulls, swaps and seats before it works the bolt. A sniper's bolt
 * and a shotgun's pump cycle after each shot, an automatic's bolt blows back, and a switch brings
 * the gun up from low. Rivals further off hold a one-piece copy.
 *
 * Its root belongs under the body's root (the group that holds the model in model metres).
 */
import { Group, Mesh, Quaternion, Vector3, type Object3D } from "three";
import type { GunClass, GunKit, GunModel } from "./gun-kit";
import { RifleHold, type GunPose } from "./rifle-hold";

/** An automatic's bolt blows back for this long a shot (s). */
const BLOWBACK_SECONDS = 0.075;

/** What one entrant's gun is doing this frame (entrants-runtime fills it from the sim). */
export interface GunMotion {
  /** The aim: a world facing yaw, and up from level (radians). */
  yaw: number;
  pitch: number;
  /** 0..1 through a reload, or null. */
  reload: number | null;
  /** Seconds since its last shot (Infinity: none yet). */
  sinceShot: number;
  /** The gun's fire cycle, seconds (a bolt or a pump runs inside it). */
  cycle: number;
  /** 0..1 how far it's up after a switch (1: up). */
  draw: number;
  /** 0..1 from ready at the chest to up at the shoulder (aimed in, or firing). */
  raise: number;
}

/** Each class's kick: how far back (metres), how far the muzzle climbs (radians), and how long it takes to settle (s). */
const KICK = {
  pistol: { back: 0.035, rise: 0.2, settle: 0.24 },
  smg: { back: 0.022, rise: 0.05, settle: 0.14 },
  assault: { back: 0.034, rise: 0.07, settle: 0.18 },
  shotgun: { back: 0.09, rise: 0.26, settle: 0.5 },
  sniper: { back: 0.11, rise: 0.24, settle: 0.6 },
} as const;

/** 0..1..0 after a shot: there in two frames, back over `settle` seconds with a little overshoot. */
export function kickAt(since: number, settle: number): number {
  if (!(since >= 0) || since > settle * 1.6) return 0;
  const t = since / settle;
  return since < 0.03 ? since / 0.03 : Math.exp(-4.2 * t) * Math.cos(3.6 * t);
}

const smooth = (a: number, b: number, t: number): number => {
  const k = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/**
 * The reload's phases (the reference game's, against the reload's real length): the gun lowers
 * and tips, the hand reaches for the magazine, pulls it (extract), seats a new one (a bump), then
 * reaches for the charging handle and works it (bolt).
 */
export function reloadPose(progress: number): { lower: number; reach: number; extract: number; seat: number; bolt: number; boltReach: number } {
  const p = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  return {
    lower: smooth(0, 0.16, p) * (1 - smooth(0.82, 1, p)),
    reach: smooth(0.08, 0.2, p) * (1 - smooth(0.68, 0.88, p)),
    extract: smooth(0.18, 0.34, p) * (1 - smooth(0.48, 0.58, p)),
    seat: Math.sin(smooth(0.56, 0.64, p) * Math.PI),
    bolt: Math.sin(smooth(0.77, 0.87, p) * Math.PI),
    boltReach: smooth(0.69, 0.77, p) * (1 - smooth(0.87, 0.97, p)),
  };
}

/** The moment the magazine is out of the gun (hidden), as a share of the reload. */
export const MAG_OUT = [0.35, 0.46] as const;

/**
 * How far back a gun's bolt (or slide, or pump) is, 0..1, `since` seconds after a shot: a sniper
 * works its bolt and a shotgun its pump inside the fire `cycle`; the rest blow back.
 */
export function cycleBolt(cls: GunClass, since: number, cycle: number): number {
  if (!(since >= 0) || !Number.isFinite(since)) return 0;
  if (cls === "sniper" || cls === "shotgun") {
    const t = since / Math.max(0.05, cycle);
    return cls === "sniper" ? smooth(0.22, 0.4, t) * (1 - smooth(0.48, 0.66, t)) : smooth(0.15, 0.32, t) * (1 - smooth(0.36, 0.55, t));
  }
  return since < BLOWBACK_SECONDS ? Math.sin((since / BLOWBACK_SECONDS) * Math.PI) : 0;
}

const goal = new Vector3();
const reachFor = new Vector3();
const turned = new Quaternion();
const pose: GunPose = { yaw: 0, pitch: 0, raise: 0, back: 0, rise: 0, turn: 0, roll: 0 };

/** How much of the gun is drawn: every part, the whole in one lighter piece, or its outline from afar. */
export type GunDetail = "full" | "mid" | "far";

export class HeldGun {
  /** The gun's transform: add it to the body's root. */
  readonly root = new Group();
  private readonly body: Mesh;
  private readonly mag: Mesh;
  private readonly bolt: Mesh;
  private readonly hold: RifleHold;
  private model: GunModel;

  /** `model` is the skinned character. */
  constructor(
    model: Object3D,
    private readonly kit: GunKit,
    shadows = false,
  ) {
    this.root.name = "royale-held-gun";
    this.model = kit.models[0]!;
    const part = (name: string, geometry: Mesh["geometry"]) => {
      const mesh = new Mesh(geometry, kit.materials[0]![0]!);
      mesh.name = `held-gun-${name}`;
      mesh.castShadow = shadows;
      mesh.receiveShadow = shadows;
      this.root.add(mesh);
      return mesh;
    };
    this.body = part("body", this.model.body);
    this.mag = part("mag", this.model.mag);
    this.bolt = part("bolt", this.model.bolt);
    this.root.visible = false;
    this.hold = new RifleHold(model);
  }

  /** Before the body's update: the arms go back to what its mixer last wrote. */
  restore(): void {
    this.hold.restore();
  }

  /**
   * After the body's update. `parent` is the body's root (this root's parent). `gun` is the class in
   * hand (-1: none, or both paws are busy) and `tier` its rarity.
   */
  update(parent: Object3D, gun: number, tier: number, detail: GunDetail, motion: GunMotion, still = false): void {
    const model = gun >= 0 ? this.kit.models[gun] : undefined;
    this.root.visible = model !== undefined;
    if (!model) return;
    this.model = model;
    const paints = this.kit.materials[gun]!;
    const material = paints[Math.max(0, Math.min(paints.length - 1, tier))]!;
    this.body.material = this.mag.material = this.bolt.material = material;
    this.body.geometry = detail === "full" ? model.body : model[detail];
    this.mag.geometry = model.mag;
    this.bolt.geometry = model.bolt;

    const reload = motion.reload !== null ? reloadPose(motion.reload) : null;
    // A shotgun's loose shell only shows while it's being loaded.
    this.mag.visible = detail === "full" && (model.cls !== "shotgun" || (reload !== null && reload.reach > 0.3));
    this.bolt.visible = detail === "full";

    const drop = (1 - Math.max(0, Math.min(1, motion.draw))) ** 2;
    const cycled = cycleBolt(model.cls, motion.sinceShot, motion.cycle);
    const boltBack = Math.max(cycled, reload?.bolt ?? 0);
    // Working a bolt or a pump by hand dips the muzzle; blowback is over too soon to.
    const worked = model.cls === "sniper" || model.cls === "shotgun" ? boltBack : (reload?.bolt ?? 0);
    const kick = KICK[model.cls];
    const k = still ? 0 : kickAt(motion.sinceShot, kick.settle);
    const lower = reload?.lower ?? 0;
    pose.yaw = motion.yaw;
    pose.pitch = motion.pitch;
    pose.raise = motion.raise * (1 - 0.7 * lower);
    pose.back = kick.back * k;
    pose.rise = kick.rise * k + 0.3 * lower - 0.9 * drop - 0.04 * worked;
    pose.turn = 0.25 * lower;
    pose.roll = 0.5 * lower + 0.1 * (model.cls === "sniper" ? boltBack : 0);
    if (!this.hold.place(this.root, parent, pose)) return;

    this.mag.position.copy(model.magSeat);
    if (reload && motion.reload !== null) {
      this.mag.position.y += 0.012 * reload.seat - 0.22 * reload.extract;
      this.mag.position.z += 0.03 * reload.extract;
      if (motion.reload > MAG_OUT[0] && motion.reload < MAG_OUT[1]) this.mag.visible = false;
    }
    this.bolt.position.copy(model.boltSeat).addScaledVector(model.boltTravel, boltBack);

    // The left paw rides the pump, and fetches the magazine and works the bolt through a reload.
    goal.copy(model.support);
    if (model.cls === "shotgun") goal.addScaledVector(model.boltTravel, cycled);
    if (reload) goal.lerp(reachFor.copy(this.mag.position).add(DOWN), reload.reach).lerp(model.boltSeat, reload.boltReach);
    this.hold.grab(this.root, goal, detail === "full" ? 5 : detail === "mid" ? 3 : 2);
  }

  muzzle(out: Vector3): Vector3 | null {
    return this.root.visible ? this.root.localToWorld(out.copy(this.model.muzzle)) : null;
  }

  /** Where a spent case leaves (world) and which way (world, unit), or false when no gun is up. */
  eject(position: Vector3, direction: Vector3): boolean {
    if (!this.root.visible) return false;
    this.root.localToWorld(position.copy(this.model.ejectPort));
    direction.copy(this.model.ejectDir).applyQuaternion(this.root.getWorldQuaternion(turned)).normalize();
    return true;
  }
}

/** The paw holds a magazine by its lower half. */
const DOWN = new Vector3(0, -0.09, 0);
