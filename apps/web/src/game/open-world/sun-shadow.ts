/**
 * The sun's shadow map, drawn in two parts. What never moves (the ground, buildings, plants:
 * `castStill`) is drawn into a map of its own that reaches further than the one the picture uses,
 * and again only as you near its edge. Each frame copies the part round you out of it, texel for
 * texel, and draws just what moves on top. The picture gets the shadows it always had; most frames
 * pay for a handful of casters in place of the whole neighbourhood.
 */
import { DepthTexture, OrthographicCamera, UnsignedIntType, Vector3, WebGLRenderTarget, type Camera, type DirectionalLight, type Object3D, type Scene, type WebGLRenderer } from "three";
import { CullView, type CullRegistry } from "@/game/scene/culled-instances";

/** The layers of what never moves, and of the lights (all that the still map's own render should find). */
const STILL = 2;
const LIGHTS = 3;

/** How far the sun stands off (m), and the depth its map covers. */
const STAND_OFF = 110;
const DEPTH = 220;
/** The still map's border round the part in use, as a share of that part's size. */
const BORDER = 0.25;

/** A caster that never moves, changes shape or goes: SunShadow draws its shadow, not three. */
export function castStill(mesh: Object3D): void {
  mesh.castShadow = false;
  mesh.layers.enable(STILL);
}

let changes = 0;
/** Something that never moves came, went or changed shape after the start: its shadow is drawn again next frame. */
export function stillChanged(): void {
  changes += 1;
}

/** `at` along one axis of the map as whole texels from the still map's middle, or null when that's off its border. */
function texelsFrom(middle: number, at: number, texel: number, border: number): number | null {
  const steps = Math.round((at - middle) / texel);
  return Math.abs(steps) <= border ? steps : null;
}

export class SunShadow {
  /** The still map needs drawing again whatever you do (something still came or went, the GPU was reset). */
  stale = true;
  private seen = 0;
  private readonly still: WebGLRenderTarget;
  private readonly border: number;
  private readonly texel: number;
  /** The map's axes in the world: across it, up it. */
  private readonly across = new Vector3();
  private readonly upward = new Vector3();
  /** The middle of the still map: across, up, and toward the sun (m). */
  private readonly middle = new Vector3();
  private readonly offset = { x: 0, y: 0 };
  private readonly view = new CullView();
  /** Sees the lights, and nothing to draw. */
  private readonly blind = new OrthographicCamera();
  private readonly at = new Vector3();
  private drawingStill = false;

  constructor(
    private readonly light: DirectionalLight,
    private readonly toward: Vector3,
    /** Half the width of the map (m), and its size (px). */
    private readonly reach: number,
    private readonly size: number,
    private readonly sets: CullRegistry,
  ) {
    this.texel = (reach * 2) / size;
    this.border = Math.round(size * BORDER);
    this.across.set(0, 1, 0).cross(toward).normalize();
    this.upward.crossVectors(toward, this.across);
    const wide = size + this.border * 2;
    this.still = new WebGLRenderTarget(wide, wide, { depthTexture: new DepthTexture(wide, wide, UnsignedIntType) });
    this.still.texture.name = "sun-still";
    this.blind.layers.set(LIGHTS);
    light.layers.enable(LIGHTS);
    light.shadow.mapSize.set(size, size);
    const { shadow } = light;
    const update = shadow.updateMatrices.bind(shadow);
    // three calls this as it starts on the map, just before it clears it.
    shadow.updateMatrices = (sun) => {
      update(sun);
      if (this.drawingStill) this.blind.layers.set(STILL);
      else if (this.gl) this.copyInsteadOfClearing(this.gl);
    };
  }
  private gl: WebGLRenderer | null = null;
  private clear: WebGLRenderer["clear"] | null = null;

  private frame(reach: number): void {
    const cam = this.light.shadow.camera;
    cam.left = cam.bottom = -reach;
    cam.right = cam.top = reach;
    cam.near = 1;
    cam.far = DEPTH;
    cam.updateProjectionMatrix();
  }

  /** Points the light at a place on the map's plane through the still map's middle. */
  private aim(x: number, y: number): void {
    const { light, across, upward, toward, middle, at } = this;
    at.set(0, 0, 0).addScaledVector(across, x).addScaledVector(upward, y).addScaledVector(toward, middle.z);
    light.target.position.copy(at);
    light.target.updateMatrixWorld();
    light.position.copy(at).addScaledVector(toward, STAND_OFF);
    light.updateMatrixWorld();
  }

  /** Frames until the map is drawn again (its picture and its place go together, so what's still never slips). */
  private wait = 0;

  /** Follows you: the map's middle goes to (x, 0, z), and the still map is drawn again if that's past its border. `everything` draws what's out of its reach too (to have the shaders ready). */
  follow(gl: WebGLRenderer, scene: Scene, camera: Camera, x: number, z: number, every = 1, everything = false): void {
    this.gl = gl;
    if (this.seen !== changes) {
      this.seen = changes;
      this.stale = true;
    }
    // Once in `every` frames.
    const due = this.stale || everything || this.wait <= 0;
    this.light.shadow.autoUpdate = due;
    if (!due) {
      this.wait -= 1;
      return;
    }
    this.wait = every - 1;
    const { at, middle, texel, border } = this;
    at.set(x, 0, z);
    const u = at.dot(this.across);
    const v = at.dot(this.upward);
    let i = this.stale || everything ? null : texelsFrom(middle.x, u, texel, border);
    let j = texelsFrom(middle.y, v, texel, border);
    if (i === null || j === null) {
      middle.set(Math.round(u / texel) * texel, Math.round(v / texel) * texel, at.dot(this.toward));
      i = j = 0;
      this.drawStill(gl, scene, camera, everything);
    }
    this.offset.x = i;
    this.offset.y = j;
    this.aim(middle.x + i * texel, middle.y + j * texel);
  }

  private drawStill(gl: WebGLRenderer, scene: Scene, camera: Camera, everything: boolean): void {
    const { light, middle, still, view, blind } = this;
    const { shadow } = light;
    const [map, matrix, autoClear, autoUpdate] = [shadow.map, shadow.matrix.clone(), gl.autoClear, gl.shadowMap.autoUpdate];
    this.aim(middle.x, middle.y);
    this.frame(this.reach + this.border * this.texel);
    // The sets pick what the sun sees, at the detail the camera's distance asks for.
    shadow.camera.position.copy(light.position);
    shadow.camera.lookAt(light.target.position);
    view.update(shadow.camera);
    camera.updateMatrixWorld();
    view.eye.setFromMatrixPosition(camera.matrixWorld);
    if (everything) for (const plane of view.frustum.planes) plane.constant = 1e6;
    this.sets.update(view);

    const casters: Object3D[] = [];
    scene.traverseVisible((o) => {
      if (o.layers.isEnabled(STILL)) casters.push(o);
      if ((o as { isLight?: boolean }).isLight) o.layers.enable(LIGHTS);
    });
    for (const o of casters) o.castShadow = true;
    shadow.map = still;
    shadow.mapSize.set(still.width, still.height);
    this.drawingStill = true;
    blind.layers.set(LIGHTS);
    gl.autoClear = false;
    gl.shadowMap.autoUpdate = true;
    try {
      gl.render(scene, blind);
    } finally {
      this.drawingStill = false;
      gl.autoClear = autoClear;
      gl.shadowMap.autoUpdate = autoUpdate;
      for (const o of casters) o.castShadow = false;
      shadow.map = map;
      shadow.matrix.copy(matrix);
      shadow.mapSize.set(this.size, this.size);
      this.frame(this.reach);
    }
    this.stale = false;
  }

  /** The next clear (three's, of the shadow map) starts it from the still map instead. */
  private copyInsteadOfClearing(gl: WebGLRenderer): void {
    if (this.clear) return;
    this.clear = gl.clear;
    gl.clear = this.copy;
  }

  private readonly copy = (): void => {
    const { gl, size } = this;
    if (!gl || !this.clear) return;
    gl.clear = this.clear;
    this.clear = null;
    const g = gl.getContext() as WebGL2RenderingContext;
    const from = (gl.properties.get(this.still) as { __webglFramebuffer?: WebGLFramebuffer }).__webglFramebuffer;
    if (!from) {
      gl.clear();
      return;
    }
    const x = this.border + this.offset.x;
    const y = this.border + this.offset.y;
    gl.state.buffers.depth.setMask(true);
    gl.state.bindFramebuffer(g.READ_FRAMEBUFFER, from);
    g.blitFramebuffer(x, y, x + size, y + size, 0, 0, size, size, g.DEPTH_BUFFER_BIT, g.NEAREST);
    gl.state.bindFramebuffer(g.READ_FRAMEBUFFER, null);
  };

  dispose(): void {
    this.gl = null;
    this.still.depthTexture?.dispose();
    this.still.dispose();
  }
}
