/**
 * Turns the yeti's eight clips into the clip set the battle plays:
 * - root motion stripped from the hips (loops keep their sway, one-shots are pinned), so
 *   a character never drifts off its gameplay position;
 * - short sub-ranges of the long clips (pickup scoop, victory cheer, knockdown fall...);
 * - arm-masked layers, so a carrier can run with the run legs and the carry arms;
 * - calm wrists: most of each hand's roll taken out (wrists.ts), so gloves don't wring.
 *
 * Built once per loaded GLB and cached; the source clips in the drei cache are never
 * mutated.
 */
import { AnimationClip, Box3, type Interpolant, type KeyframeTrack, type Object3D, Vector3 } from "three";
import { flattenRootMotion, sampleTimes } from "./anim-logic";
import { CARRY_BONES, CLIP_RANGES, DISPLAY_HEIGHT, NATIVE_HEIGHT } from "./tuning";
import { calmWrists } from "./wrists";

export type ClipKey =
  | "idle"
  | "run"
  | "idleLegs"
  | "runLegs"
  | "carryArms"
  | "deposit"
  | "scoop"
  | "hop"
  | "hit"
  | "fall"
  | "victory"
  | "defeat"
  | "jumpRise"
  | "jumpFall"
  | "land";

export interface CharacterTemplate {
  /** Uniform scale for the wrapper group that brings the model to DISPLAY_HEIGHT. */
  scale: number;
  /** Model-space Y offset that puts the feet on the origin. */
  footOffset: number;
  clips: Partial<Record<ClipKey, AnimationClip>>;
}

const SAMPLE_FPS = 30;
const LOOPS = new Set(["idle", "run", "carry"]);
const cache = new WeakMap<Object3D, CharacterTemplate>();

type TrackConstructor = new (name: string, times: ArrayLike<number>, values: ArrayLike<number>) => KeyframeTrack;
/** three assigns createInterpolant per track from its interpolation mode; the typings omit it. */
type SampledTrack = KeyframeTrack & { createInterpolant?: () => Interpolant };

/** The clip set and normalisation for one loaded GLB scene. Cached per scene. */
export function characterTemplate(scene: Object3D, animations: AnimationClip[]): CharacterTemplate {
  const cached = cache.get(scene);
  if (cached) return cached;

  scene.updateMatrixWorld(true);
  // The bare body: hats don't count.
  const box = new Box3().setFromObject(scene.getObjectByName("yeti") ?? scene);
  const size = box.isEmpty() ? new Vector3(0, NATIVE_HEIGHT, 0) : box.getSize(new Vector3());
  // Guard against a bad bounding box: fall back to the documented native height.
  const height = size.y > 0.4 && size.y < 4 ? size.y : NATIVE_HEIGHT;
  const scale = DISPLAY_HEIGHT / height;
  const footOffset = box.isEmpty() || !(size.y > 0.4 && size.y < 4) ? 0 : -box.min.y;

  const hips = scene.getObjectByName("Hips");
  const restX = hips?.position.x ?? 0;
  const restZ = hips?.position.z ?? 0;

  const calm = calmWrists(scene, animations).map((clip) => onlyWhatMoves(clip, scene));
  const source = (name: string): AnimationClip | undefined => {
    const clip = calm.find((candidate) => candidate.name.trim().toLowerCase() === name);
    return clip ? withoutRootMotion(clip, restX, restZ, LOOPS.has(name)) : undefined;
  };
  const idle = source("idle");
  const run = source("run");
  const carry = source("carry");
  const pickup = source("pickup");
  const jump = source("jump");
  const hit = source("hit");
  const knockdown = source("knockdown");
  const victory = source("victory");
  const bySource: Record<string, AnimationClip | undefined> = { pickup, jump, hit, knockdown, victory };

  const range = (key: keyof typeof CLIP_RANGES): AnimationClip | undefined => {
    const spec = CLIP_RANGES[key];
    const clip = bySource[spec.source];
    return clip ? subclip(clip, key, spec.from, Math.min(spec.to, clip.duration)) : undefined;
  };
  const isArm = (track: KeyframeTrack): boolean => CARRY_BONES.includes(boneOf(track));

  const scoop = range("scoop");
  const template: CharacterTemplate = {
    scale,
    footOffset,
    clips: {
      idle,
      run,
      // Without a carry clip there are no arms to layer on, so carrying uses the whole clip.
      idleLegs: idle && carry ? filterClip(idle, "idleLegs", (track) => !isArm(track)) : idle,
      runLegs: run && carry ? filterClip(run, "runLegs", (track) => !isArm(track)) : run,
      carryArms: carry ? filterClip(carry, "carryArms", isArm) : undefined,
      // The deposit loop and the pickup overlay play the same scoop; separate clip objects
      // give them separate actions on one mixer.
      deposit: scoop ? renamed(scoop, "deposit") : undefined,
      scoop,
      hop: range("hop"),
      hit: range("hit"),
      fall: range("fall"),
      victory: range("victory"),
      defeat: range("defeat"),
      // The jump: up, down, and the landing crouch (an overlay).
      jumpRise: range("jumpRise"),
      jumpFall: range("jumpFall"),
      land: range("land"),
    },
  };
  cache.set(scene, template);
  return template;
}

/** How far a key may be from a bone's rest and still be it (m, or a share). */
const AT_REST = 1e-4;

/** The clip without the tracks that only hold a bone's place or size where the model already has it: a mixer would work each out every frame. */
function onlyWhatMoves(clip: AnimationClip, scene: Object3D): AnimationClip {
  const moves = clip.tracks.filter((track) => {
    const property = track.name.slice(track.name.lastIndexOf(".") + 1);
    if (property !== "position" && property !== "scale") return true;
    const rest = scene.getObjectByName(boneOf(track))?.[property];
    return !rest || track.values.some((v, i) => Math.abs(v - rest.getComponent(i % 3)) > AT_REST);
  });
  return moves.length === clip.tracks.length ? clip : new AnimationClip(clip.name, clip.duration, moves);
}

/** "Hips.position" -> "Hips". GLTFLoader names tracks `<node>.<property>`. */
function boneOf(track: KeyframeTrack): string {
  const dot = track.name.lastIndexOf(".");
  return dot < 0 ? track.name : track.name.slice(0, dot);
}

function withoutRootMotion(clip: AnimationClip, restX: number, restZ: number, keepSway: boolean): AnimationClip {
  const copy = clip.clone();
  for (const track of copy.tracks) {
    if (boneOf(track) !== "Hips" || !track.name.endsWith(".position")) continue;
    track.values = flattenRootMotion(track.values, restX, restZ, keepSway);
  }
  return copy;
}

/**
 * Resamples [from, to] of every track at SAMPLE_FPS, starting at 0. Unlike
 * AnimationUtils.subclip this keeps tracks that have no keys inside the range (static
 * bones exported with two keys), so no bone falls back to its bind pose mid-blend.
 */
function subclip(clip: AnimationClip, name: string, from: number, to: number): AnimationClip {
  const times = sampleTimes(from, to, SAMPLE_FPS);
  const local = times.map((t) => t - from);
  const tracks = clip.tracks.map((track) => {
    const sampled = track as SampledTrack;
    // Quaternion tracks override the linear factory with slerp.
    const interpolant = sampled.createInterpolant?.() ?? track.InterpolantFactoryMethodLinear();
    const width = track.getValueSize();
    const values = new Float32Array(times.length * width);
    for (let f = 0; f < times.length; f += 1) {
      const sample = interpolant.evaluate(times[f]!) as ArrayLike<number>;
      for (let c = 0; c < width; c += 1) values[f * width + c] = sample[c]!;
    }
    const Track = track.constructor as TrackConstructor;
    return new Track(track.name, local, values);
  });
  return new AnimationClip(name, to - from, tracks);
}

function filterClip(clip: AnimationClip, name: string, keep: (track: KeyframeTrack) => boolean): AnimationClip {
  return new AnimationClip(
    name,
    clip.duration,
    clip.tracks.filter(keep).map((track) => track.clone()),
  );
}

function renamed(clip: AnimationClip, name: string): AnimationClip {
  const copy = clip.clone();
  copy.name = name;
  return copy;
}
