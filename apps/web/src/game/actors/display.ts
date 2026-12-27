/**
 * Where each actor is drawn this frame, for effects that follow characters (knockdown
 * stars, pickup sparkles, command pulses). Written by the Actors runtime every frame
 * after the controllers update; read by vfx/. Index = team * 3 + slot.
 *
 * Module-level on purpose: per-frame data stays out of React.
 */
const ACTOR_DISPLAY_SLOTS = 6;

export const ACTOR_DISPLAY = {
  x: new Float32Array(ACTOR_DISPLAY_SLOTS),
  /** World Y of the floor under the feet (a ramp hop doesn't lift it). */
  y: new Float32Array(ACTOR_DISPLAY_SLOTS),
  z: new Float32Array(ACTOR_DISPLAY_SLOTS),
  /** World Y of the top of the head. */
  head: new Float32Array(ACTOR_DISPLAY_SLOTS),
  /** 1 while the actor is drawn. */
  visible: new Uint8Array(ACTOR_DISPLAY_SLOTS),
};
