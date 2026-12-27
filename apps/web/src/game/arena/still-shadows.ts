/**
 * The sun's shadow map without drawing the whole arena into it every frame. What stands still is
 * drawn once and kept in a copy; each frame starts from the copy and adds only what moves (the
 * crews, a rocket on its way up). The map comes out the same.
 *
 * It's also cut to the arena: the light sees no further than something could cast a shadow, at the
 * same size of texel, so the soft edges don't change.
 */
import { DepthTexture, UnsignedIntType, Vector3, WebGLRenderTarget, type Camera, type DirectionalLight, type Object3D, type Scene, type WebGLRenderer } from "three";

/** Casters that stay put, those of them on the move for now, and a count that goes up whenever either changes. */
const still = new Set<Object3D>();
const loose = new Set<Object3D>();
let changes = 0;

/** These cast their shadows once, into the kept copy. Answers how to take them out again. */
export function castStill(objects: readonly Object3D[]): () => void {
  for (const object of objects) still.add(object);
  changes += 1;
  return () => {
    for (const object of objects) {
      still.delete(object);
      loose.delete(object);
      object.castShadow = true;
    }
    changes += 1;
  };
}

/** A still caster sets off (a rocket launching), or comes to rest again. */
export function castMoving(object: Object3D, moving: boolean): void {
  if (loose.has(object) === moving || !(still.has(object) || loose.has(object))) return;
  (moving ? still : loose).delete(object);
  (moving ? loose : still).add(object);
  object.castShadow = true;
  changes += 1;
}

interface ShadowFit {
  /** The light camera's middle, across and up (m), and half its side. */
  x: number;
  y: number;
  half: number;
}

/** A box something can cast a shadow from. */
export interface CasterBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  bottom: number;
  top: number;
}

/** The smallest square a light shining from `toward` onto the origin needs, to see all of the boxes. */
export function fitShadow(toward: Vector3, boxes: readonly CasterBox[], margin: number): ShadowFit {
  // The light camera's own axes (it looks at the origin, world up).
  const across = new Vector3(0, 1, 0).cross(toward).normalize();
  const upward = new Vector3().crossVectors(toward, across).normalize();
  const span = [Infinity, -Infinity, Infinity, -Infinity];
  const corner = new Vector3();
  for (const b of boxes) {
    for (let i = 0; i < 8; i += 1) {
      corner.set(i & 1 ? b.maxX : b.minX, i & 2 ? b.top : b.bottom, i & 4 ? b.maxZ : b.minZ);
      const x = corner.dot(across);
      const y = corner.dot(upward);
      span[0] = Math.min(span[0]!, x);
      span[1] = Math.max(span[1]!, x);
      span[2] = Math.min(span[2]!, y);
      span[3] = Math.max(span[3]!, y);
    }
  }
  return { x: (span[0]! + span[1]!) / 2, y: (span[2]! + span[3]!) / 2, half: Math.max(span[1]! - span[0]!, span[3]! - span[2]!) / 2 + margin };
}

export class StillShadows {
  private kept: WebGLRenderTarget | null = null;
  private drawn = -1;
  private busy = false;
  private at: { gl: WebGLRenderer; scene: Scene; camera: Camera } | null = null;

  /** `movers`: the name of the group whatever moves is in. */
  constructor(
    private readonly light: DirectionalLight,
    private readonly movers: string,
  ) {
    const { shadow } = light;
    const frustum = shadow.getFrustum.bind(shadow);
    // three asks for this with the map bound and cleared, just before it draws the casters.
    shadow.getFrustum = () => {
      if (!this.busy) this.lay();
      return frustum();
    };
  }

  /** Every frame, before the draw. */
  aim(gl: WebGLRenderer, scene: Scene, camera: Camera): void {
    if (this.at?.gl === gl && this.at.scene === scene && this.at.camera === camera) return;
    this.at = { gl, scene, camera };
  }

  /** The kept copy is lost or wrong (a GPU reset). */
  forget(): void {
    this.drawn = -1;
  }

  private lay(): void {
    const map = this.light.shadow.map as WebGLRenderTarget | null;
    if (!this.at || !map?.depthTexture) return;
    const { gl, scene, camera } = this.at;
    if (this.kept && (this.kept.width !== map.width || this.kept.height !== map.height)) this.drop();
    if (this.kept && this.drawn === changes) {
      gl.copyTextureToTexture(this.kept.depthTexture!, map.depthTexture);
      gl.setRenderTarget(map);
      return;
    }
    // Everything that stands still, into the map itself; then the copy.
    const movers = scene.getObjectByName(this.movers);
    const shown = movers?.visible ?? false;
    if (movers) movers.visible = false;
    for (const object of still) object.castShadow = true;
    for (const object of loose) object.castShadow = false;
    this.busy = true;
    gl.shadowMap.render([this.light], scene, camera);
    this.busy = false;
    for (const object of still) object.castShadow = false;
    for (const object of loose) object.castShadow = true;
    if (movers) movers.visible = shown;
    if (!this.kept) {
      this.kept = new WebGLRenderTarget(map.width, map.height, { depthTexture: new DepthTexture(map.width, map.height, UnsignedIntType) });
      this.kept.texture.name = "still-shadows";
    }
    gl.initRenderTarget(this.kept);
    gl.copyTextureToTexture(map.depthTexture, this.kept.depthTexture!);
    gl.setRenderTarget(map);
    this.drawn = changes;
  }

  private drop(): void {
    this.kept?.depthTexture?.dispose();
    this.kept?.dispose();
    this.kept = null;
    this.drawn = -1;
  }

  dispose(): void {
    this.drop();
    // (Back to three's own, on the prototype.)
    Reflect.deleteProperty(this.light.shadow, "getFrustum");
    for (const object of still) object.castShadow = true;
  }
}
