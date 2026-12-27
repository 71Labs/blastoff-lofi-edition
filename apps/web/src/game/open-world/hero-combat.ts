/**
 * Lofi's combat clips in the open world (models/yeti-combat.glb: idle, combo
 * 3.7 s of three swings, roll 1.87 s), loaded once on demand and laid over the clip the hero's
 * SkinnedBody plays.
 *
 * - loadCombatClips: fetched lazily (the first OpenHero to ask), cached for the page; the roll's
 *   and the combo's hips lose their root motion (their horizontal track pinned at rest, as
 *   actors/character-clips does for the shared clips), and the clip's own skeleton is sampled
 *   once to find the swings (combat-view swingWindows: the right hand's speed and height
 *   relative to the hips) and the roll's tuck (rollWindow: the hips' height). A missing or broken file resolves null: the hero keeps his
 *   procedural strike.
 * - ClipLayer: any of those clips (and the roster's own, the hit and the fall) sampled at a
 *   time the caller picks (the sim's action decides it) and blended over the body's pose by a
 *   weight, up to two at once (the one fading out under the one fading in). Bones only: no
 *   mixer, so the time is exactly the sim's and nothing else on the body changes. Like
 *   hero-poses' HeroPoser, it puts back what it changed before the body's next update (the
 *   mixer only writes a bone whose value changed).
 */
import { AnimationMixer, Quaternion, Vector3, type AnimationClip, type Interpolant, type KeyframeTrack, type Object3D } from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { flattenRootMotion } from "@/game/actors/anim-logic";
import { disposeObject } from "./staff";
import { rollWindow, swingWindows, type RollWindow, type SwingWindow } from "./combat-view";
import { asset } from "@/game/asset";

const COMBAT_CLIPS_URL = asset("/models/yeti-combat.glb");
/** Frames a second the clip is sampled at to find the swings. */
const SAMPLE_FPS = 30;

export interface CombatClips {
  combo: AnimationClip;
  roll: AnimationClip;
  /** The combo's three swings (s into it), in order. */
  swings: SwingWindow[];
  rollWindow: RollWindow;
}

let pending: Promise<CombatClips | null> | null = null;

/** The combat clips (fetched once, then cached), or null when the file is missing or broken. */
export function loadCombatClips(url = COMBAT_CLIPS_URL): Promise<CombatClips | null> {
  pending ??= new Promise<CombatClips | null>((resolve) => {
    const loader = new GLTFLoader();
    loader.setMeshoptDecoder(MeshoptDecoder);
    loader.load(
      url,
      (gltf) => {
        try {
          resolve(combatClipsFrom(gltf.scene, gltf.animations));
        } catch {
          resolve(null);
        } finally {
          disposeObject(gltf.scene);
        }
      },
      undefined,
      () => resolve(null),
    );
  });
  return pending;
}

/** The clips, their swings and the roll's window from a loaded combat GLB (its scene is sampled, then left as it was). */
export function combatClipsFrom(scene: Object3D, animations: AnimationClip[]): CombatClips | null {
  const combo = animations.find((a) => a.name.trim().toLowerCase() === "combo");
  const roll = animations.find((a) => a.name.trim().toLowerCase() === "roll");
  const hips = scene.getObjectByName("Hips");
  const hand = scene.getObjectByName("RightHand");
  if (!combo || !roll || !hips || !hand) return null;
  const restX = hips.position.x;
  const restZ = hips.position.z;

  // Sample the clips on their own skeleton (root motion still in: the hand is measured from the hips).
  const mixer = new AnimationMixer(scene);
  const handAt = new Vector3();
  const hipsAt = new Vector3();
  const sample = (clip: AnimationClip, each: (t: number) => void) => {
    const action = mixer.clipAction(clip);
    action.play();
    const frames = Math.max(1, Math.round(clip.duration * SAMPLE_FPS));
    for (let f = 0; f <= frames; f += 1) {
      const t = Math.min(clip.duration, f / SAMPLE_FPS);
      action.time = t;
      mixer.update(0);
      scene.updateMatrixWorld(true);
      each(t);
    }
    action.stop();
  };
  const times: number[] = [];
  const speeds: number[] = [];
  const heights: number[] = [];
  let last: Vector3 | null = null;
  sample(combo, (t) => {
    const rel = hand.getWorldPosition(handAt).sub(hips.getWorldPosition(hipsAt));
    times.push(t);
    speeds.push(last ? rel.distanceTo(last) * SAMPLE_FPS : 0);
    heights.push(rel.y);
    last = (last ?? new Vector3()).copy(rel);
  });
  const rollTimes: number[] = [];
  const rollHips: number[] = [];
  sample(roll, (t) => {
    rollTimes.push(t);
    rollHips.push(hips.getWorldPosition(hipsAt).y);
  });
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  const swings = swingWindows(times, speeds, heights, 3);
  if (swings.length < 3) return null;
  return { combo: pinned(combo, restX, restZ), roll: pinned(roll, restX, restZ), swings, rollWindow: rollWindow(rollTimes, rollHips) };
}

/** A copy of `clip` with the hips' horizontal track at rest (no root motion), and no scale tracks. */
function pinned(clip: AnimationClip, restX: number, restZ: number): AnimationClip {
  const copy = clip.clone();
  copy.tracks = copy.tracks.filter((track) => !track.name.endsWith(".scale"));
  for (const track of copy.tracks) {
    if (track.name !== "Hips.position") continue;
    track.values = flattenRootMotion(track.values, restX, restZ, false);
  }
  return copy;
}

/* ------------------------------------------------------------------ the layer */

/** three assigns createInterpolant per track from its interpolation mode; the typings omit it. */
type SampledTrack = KeyframeTrack & { createInterpolant?: () => Interpolant };

interface Channel {
  bone: Object3D;
  quaternion: boolean;
  interpolant: Interpolant;
}

/** A clip bound to one model's bones. */
export interface BoundClip {
  clip: AnimationClip;
  channels: Channel[];
}

/** One clip to lay over the body this frame: where in it, and how much of it. */
export interface LayerEntry {
  clip: BoundClip;
  time: number;
  weight: number;
}

export class ClipLayer {
  private readonly model: Object3D;
  private readonly bound = new Map<AnimationClip, BoundClip>();
  /** Bones this layer changed last frame and what the body had there. */
  private readonly saved = new Map<Object3D, { q: Quaternion; p: Vector3 }>();
  private readonly touched: Object3D[] = [];
  private readonly target = new Quaternion();
  private readonly at = new Vector3();

  constructor(model: Object3D) {
    this.model = model;
  }

  /** `clip` bound to this model's bones (by name; tracks for missing bones and scale tracks are skipped). Cached. */
  bind(clip: AnimationClip): BoundClip {
    const cached = this.bound.get(clip);
    if (cached) return cached;
    const channels: Channel[] = [];
    for (const track of clip.tracks) {
      const dot = track.name.lastIndexOf(".");
      const name = track.name.slice(0, dot);
      const property = track.name.slice(dot + 1);
      if (property !== "quaternion" && property !== "position") continue;
      const bone = this.model.getObjectByName(name);
      if (!bone) continue;
      const sampled = track as SampledTrack;
      const interpolant = sampled.createInterpolant?.() ?? track.InterpolantFactoryMethodLinear();
      channels.push({ bone, quaternion: property === "quaternion", interpolant });
      if (!this.saved.has(bone)) this.saved.set(bone, { q: new Quaternion(), p: new Vector3() });
    }
    const out = { clip, channels };
    this.bound.set(clip, out);
    return out;
  }

  /** Before the body's update: puts back what the body had where this layer wrote last frame. */
  restore(): void {
    for (const bone of this.touched) {
      const s = this.saved.get(bone)!;
      bone.quaternion.copy(s.q);
      bone.position.copy(s.p);
    }
    this.touched.length = 0;
  }

  /** After the body's update: blends each entry (in order) over the pose by its weight. */
  apply(entries: readonly LayerEntry[]): void {
    let any = false;
    for (const e of entries) if (e.weight > 0.001) any = true;
    if (!any) return;
    // Keep what the body wrote, for restore().
    for (const e of entries) {
      if (e.weight <= 0.001) continue;
      for (const ch of e.clip.channels) {
        const s = this.saved.get(ch.bone)!;
        if (this.touched.includes(ch.bone)) continue;
        s.q.copy(ch.bone.quaternion);
        s.p.copy(ch.bone.position);
        this.touched.push(ch.bone);
      }
    }
    for (const e of entries) {
      const w = Math.min(1, e.weight);
      if (w <= 0.001) continue;
      const time = Math.max(0, Math.min(e.clip.clip.duration, e.time));
      for (const ch of e.clip.channels) {
        const v = ch.interpolant.evaluate(time) as ArrayLike<number>;
        if (ch.quaternion) {
          this.target.set(v[0]!, v[1]!, v[2]!, v[3]!);
          ch.bone.quaternion.slerp(this.target, w);
        } else {
          this.at.set(v[0]!, v[1]!, v[2]!);
          ch.bone.position.lerp(this.at, w);
        }
      }
    }
  }
}
