import { MOVE_MAX, royale, type ManualInput } from "@lofi/game-core";

/** Forward climbs and back descends, even while looking around or orbiting the camera. */
export function ladderInput(
  input: ManualInput,
  forward: number,
  facing: 0 | 1 | 2 | 3,
): void {
  const [nx, nz] = royale.FACE_DIRS[facing]!;
  const speed =
    Math.abs(forward) < 0.15
      ? 0
      : Math.round(Math.max(-1, Math.min(1, forward)) * MOVE_MAX);
  input.moveX = -nx * speed + 0;
  input.moveZ = -nz * speed + 0;
}
