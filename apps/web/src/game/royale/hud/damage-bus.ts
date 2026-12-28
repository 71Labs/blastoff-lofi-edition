/**
 * From the 3D scene to the HUD: where on screen each of your hits landed. The scene's effects
 * (scene/RoyaleEffects.tsx) project the target's chest with this frame's camera and call
 * emitDamagePop; the HUD's floating numbers (CombatFeedback.tsx) register the sink. One sink
 * at a time; nothing is kept when none is registered.
 */

export interface DamagePop {
  /** CSS pixels from the canvas's top-left (it fills the screen). */
  x: number;
  y: number;
  /** Damage to the shield and to health. */
  shield: number;
  health: number;
  /** Damage a car soaked (your shot hit a car, driven or empty). */
  car?: number;
  /** Your car rammed them: the numbers come with a car. */
  ram?: boolean;
  /** It hit the head: the number is gold and bigger. */
  head?: boolean;
}

let sink: ((pop: DamagePop) => void) | null = null;

/** Registers the HUD's sink; returns the unregister. */
export function setDamageSink(next: (pop: DamagePop) => void): () => void {
  sink = next;
  return () => {
    if (sink === next) sink = null;
  };
}

export function emitDamagePop(pop: DamagePop): void {
  sink?.(pop);
}
