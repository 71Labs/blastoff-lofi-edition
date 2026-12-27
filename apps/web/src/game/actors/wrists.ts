/**
 * Calms the wrists in every roster clip: Meshy's auto-rig has no twist bones, so a clip that
 * rolls a hand about its own axis wrings the glove's skin around the wrist. Each hand's
 * quaternion track keeps its bend and loses most of its roll (anim-logic `calmTwist`).
 *
 * Used wherever roster clips are played: battles (character-clips) and the open world. Cached per loaded animation list; the drei cache's
 * clips are never mutated.
 */
import { type AnimationClip, type Bone, type Object3D, Quaternion, type SkinnedMesh, Vector3 } from "three";
import { WRIST_BONES, WRIST_TWIST_KEEP, calmTwist } from "./anim-logic";

type Rest = [number, number, number, number];

const cache = new WeakMap<AnimationClip[], AnimationClip[]>();

/** The clips with calm wrists, in the same order. Cached per animation list. */
export function calmWrists(scene: Object3D, animations: AnimationClip[]): AnimationClip[] {
  const cached = cache.get(animations);
  if (cached) return cached;

  const rests = new Map<string, Rest>();
  for (const name of WRIST_BONES) {
    const rest = restRotation(scene, name);
    if (rest) rests.set(name, rest);
  }

  const calmed =
    rests.size === 0
      ? animations
      : animations.map((clip) => {
          let copy: AnimationClip | null = null;
          clip.tracks.forEach((track, index) => {
            const dot = track.name.lastIndexOf(".");
            const rest = rests.get(track.name.slice(0, dot));
            if (!rest || track.name.slice(dot + 1) !== "quaternion") return;
            copy ??= clip.clone();
            copy.tracks[index]!.values = calmTwist(track.values, rest, WRIST_TWIST_KEEP);
          });
          return copy ?? clip;
        });
  cache.set(animations, calmed);
  return calmed;
}

/**
 * A bone's rest (bind) rotation relative to its parent, from the skin's inverse bind
 * matrices, so it's right even if the scene has been posed since loading.
 */
function restRotation(scene: Object3D, name: string): Rest | null {
  let rest: Rest | null = null;
  scene.traverse((object) => {
    if (rest || !(object as SkinnedMesh).isSkinnedMesh) return;
    const { bones, boneInverses } = (object as SkinnedMesh).skeleton;
    const index = bones.findIndex((bone) => bone.name === name);
    if (index < 0) return;
    const parent = bones.indexOf(bones[index]!.parent as Bone);
    if (parent < 0) {
      const q = bones[index]!.quaternion;
      rest = [q.x, q.y, q.z, q.w];
      return;
    }
    const bind = boneInverses[index]!.clone().invert();
    const local = boneInverses[parent]!.clone().multiply(bind);
    const q = new Quaternion();
    local.decompose(new Vector3(), q, new Vector3());
    rest = [q.x, q.y, q.z, q.w];
  });
  return rest;
}
