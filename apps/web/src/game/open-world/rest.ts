import type { Object3D } from "three";

/** While `object` is hidden, everything under it is left out of the every-frame work on where things are (three does that work for what isn't drawn too: thirty bones a body). */
export function restWhenHidden<T extends Object3D>(object: T): T {
  const update = object.updateMatrixWorld;
  object.updateMatrixWorld = function (force) {
    if (this.visible) update.call(this, force);
  };
  return object;
}
