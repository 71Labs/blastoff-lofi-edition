/**
 * Everything the Actors component drives each frame, outside React: six controllers (each
 * with its body and mixer), the team overlays and the fuel layer. One update() per frame,
 * called from a single useFrame, so every mixer advances in one place.
 */
import { MathUtils, Vector3, type Camera, type PerspectiveCamera } from "three";
import type { BattleEvent, RenderFrame } from "../contracts";
import { ActorController, type FrameContext } from "./actor-controller";
import { ARENA_PLACEMENTS } from "../arena/placements";
import { fanOutOffsets, keepClearOfProps, type FloorObstacle } from "./anim-logic";
import { ACTOR_DISPLAY } from "./display";
import type { FuelLayer } from "./fuel-layer";
import type { TeamOverlays } from "./overlays";
import { FAN_MAX_OFFSET, FAN_RADIUS } from "./tuning";

const ACTOR_COUNT = 6;
const MAX_DT = 0.1;
/** Half a body's width at the feet: how far a drawn agent keeps from a prop's footprint. */
const BODY_CLEARANCE = 0.35;

/** Props standing on the floor (not the flush pads and spawners). */
const FLOOR_OBSTACLES: readonly FloorObstacle[] = ARENA_PLACEMENTS.filter(
  (p) => p.role === "rocket" || p.role === "flag" || p.role === "beacon" || p.role === "dressing",
).map((p) => ({ x: p.position.x, y: p.position.y, z: p.position.z, radius: p.footprint }));

export class ActorsRuntime {
  readonly controllers: readonly ActorController[] = Array.from({ length: ACTOR_COUNT }, (_, i) => new ActorController(i));
  overlays: TeamOverlays | null = null;
  fuel: FuelLayer | null = null;
  reducedMotion = false;

  private lastFrame: RenderFrame | null = null;
  private lastTime = 0;
  private readonly ctx: FrameContext = {
    time: 0,
    dt: 0,
    finished: false,
    reducedMotion: false,
    cameraX: 0,
    cameraZ: 0,
    rightX: 1,
    rightZ: 0,
    cameraY: 0,
    viewScale: 0,
    camera: null,
    viewWidth: 0,
    viewHeight: 0,
  };
  private readonly xs = new Float32Array(ACTOR_COUNT);
  private readonly ys = new Float32Array(ACTOR_COUNT);
  private readonly zs = new Float32Array(ACTOR_COUNT);
  private readonly active = new Uint8Array(ACTOR_COUNT);
  private readonly facing = new Float32Array(ACTOR_COUNT);
  private readonly fanX = new Float32Array(ACTOR_COUNT);
  private readonly fanZ = new Float32Array(ACTOR_COUNT);
  private readonly right = new Vector3();

  /** Battle events arrive synchronously inside the sim step: only flag work here. */
  onEvent(event: BattleEvent): void {
    switch (event.kind) {
      case "pickup":
        this.controllers[event.team * 3 + event.slot]?.requestPickup();
        break;
      case "spawn":
        this.fuel?.notePop(event.cellId, this.lastTime);
        break;
      case "drop":
        for (const id of event.cellIds) this.fuel?.notePop(id, this.lastTime);
        break;
      default:
        break;
    }
  }

  /** `viewWidth` and `viewHeight` are the canvas size in CSS pixels (size and lay out the overhead badges). */
  update(frame: RenderFrame, camera: Camera, viewHeight = 0, viewWidth = 0): void {
    // A new battle swaps the frame object; the clock never runs backwards within one.
    if (frame !== this.lastFrame || frame.time < this.lastTime) {
      this.lastFrame = frame;
      this.lastTime = frame.time;
      for (const controller of this.controllers) controller.reset();
      this.fuel?.clearPops();
    }
    const ctx = this.ctx;
    ctx.dt = Math.min(MAX_DT, Math.max(0, frame.time - this.lastTime));
    ctx.time = frame.time;
    this.lastTime = frame.time;
    ctx.finished = frame.phase === "finished";
    ctx.reducedMotion = this.reducedMotion;
    ctx.cameraX = camera.position.x;
    ctx.cameraZ = camera.position.z;
    ctx.cameraY = camera.position.y;
    const fov = (camera as PerspectiveCamera).isPerspectiveCamera ? (camera as PerspectiveCamera).fov : 0;
    ctx.viewScale = fov > 0 && viewHeight > 0 ? viewHeight / (2 * Math.tan(MathUtils.degToRad(fov) / 2)) : 0;
    ctx.camera = camera;
    ctx.viewWidth = viewWidth;
    ctx.viewHeight = viewHeight;
    this.right.setFromMatrixColumn(camera.matrixWorld, 0);
    const flat = Math.hypot(this.right.x, this.right.z);
    if (flat > 1e-4) {
      ctx.rightX = this.right.x / flat;
      ctx.rightZ = this.right.z / flat;
    }

    const actors = frame.actors;
    const count = Math.min(ACTOR_COUNT, actors.length);
    for (let i = 0; i < count; i += 1) {
      const actor = actors[i]!;
      this.xs[i] = actor.position.x;
      this.ys[i] = actor.position.y;
      this.zs[i] = actor.position.z;
      this.active[i] = actor.knocked ? 0 : 1;
      this.facing[i] = actor.facing;
    }
    fanOutOffsets(this.xs, this.ys, this.zs, this.active, count, FAN_RADIUS, FAN_MAX_OFFSET, this.fanX, this.fanZ, this.facing);
    keepClearOfProps(this.xs, this.ys, this.zs, this.active, count, FLOOR_OBSTACLES, BODY_CLEARANCE, this.fanX, this.fanZ);
    // The character you drive is drawn exactly where you steer it (the others still make room).
    for (let i = 0; i < count; i += 1) {
      if (!actors[i]!.controlled) continue;
      this.fanX[i] = 0;
      this.fanZ[i] = 0;
    }

    for (let i = 0; i < ACTOR_COUNT; i += 1) {
      const controller = this.controllers[i]!;
      if (i < count) controller.update(ctx, actors[i]!, this.fanX[i]!, this.fanZ[i]!);
      else controller.hide();
      const position = controller.group.position;
      ACTOR_DISPLAY.x[i] = position.x;
      ACTOR_DISPLAY.y[i] = controller.groundY;
      ACTOR_DISPLAY.z[i] = position.z;
      ACTOR_DISPLAY.head[i] = controller.headY;
      ACTOR_DISPLAY.visible[i] = controller.visible ? 1 : 0;
    }

    this.overlays?.update(ctx, this.controllers);
    this.fuel?.update(ctx, frame, this.controllers);
  }

  dispose(): void {
    ACTOR_DISPLAY.visible.fill(0);
  }
}
