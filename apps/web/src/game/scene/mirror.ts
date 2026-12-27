/**
 * A flat mirror: still water and clear ice show the scene upside down in them (planar reflection).
 * Each update draws the scene once more, small, from under the surface. What sits on the mirror, and
 * whatever is too small to miss, stays out of it (`leaveOutOfMirrors`).
 */
import { HalfFloatType, LinearFilter, Matrix4, PerspectiveCamera, Vector2, Vector3, Vector4, WebGLRenderTarget, type IUniform, type Object3D, type Scene, type WebGLRenderer } from "three";

/** The layer for what mirrors don't show. Cameras that should see it enable it. */
const UNMIRRORED = 1;

/** Drawn as always, but not in mirrors. The camera has to be told once: `seeEverything`. */
export function leaveOutOfMirrors(object: Object3D): void {
  object.traverse((o) => o.layers.set(UNMIRRORED));
}
export const seeEverything = (camera: { layers: { enable(n: number): void } }): void => camera.layers.enable(UNMIRRORED);

export interface MirrorUniforms {
  uMirror: IUniform<WebGLRenderTarget["texture"] | null>;
  /** World position to the mirror's picture (xyw). */
  uMirrorView: IUniform<Matrix4>;
  /** 0 no reflection yet, 1 all of it. */
  uMirrorOn: IUniform<number>;
  [name: string]: IUniform;
}

export const MIRROR_GLSL = /* glsl */ `
uniform sampler2D uMirror;
uniform mat4 uMirrorView;
uniform float uMirrorOn;
/** What the mirror shows at a point on it, bent by \`ripple\` (a share of the picture). */
vec3 mirrorAt(vec3 world, vec2 ripple) {
  vec4 at = uMirrorView * vec4(world, 1.0);
  return texture2D(uMirror, clamp(at.xy / at.w + ripple, 0.002, 0.998)).rgb;
}`;

const size = new Vector2();
const corner = new Vector4();
const plane = new Vector4();
const ahead = new Vector3();

export class Mirror {
  readonly uniforms: MirrorUniforms;
  private readonly target = new WebGLRenderTarget(4, 4, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, samples: 0 });
  private readonly eye = new PerspectiveCamera();

  /** `level`: the surface's height (m). `scale`: the picture's size as a share of the screen's. `clear`: how far over the surface things must be to show (m), so its own edge doesn't. */
  constructor(
    private readonly level: number,
    private readonly scale: number,
    private readonly clear = 0.02,
  ) {
    this.target.texture.name = "mirror";
    this.uniforms = { uMirror: { value: this.target.texture }, uMirrorView: { value: new Matrix4() }, uMirrorOn: { value: 0 } };
  }

  /** Draws the mirror for this camera. What's in `hidden` (the surface itself, for one) stays out of it. `aim` runs with the mirror's own camera and size before, and the real one after. */
  update(gl: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, hidden: readonly Object3D[], aim?: (camera: PerspectiveCamera, width: number, height: number) => void): void {
    camera.updateMatrixWorld();
    if (camera.matrixWorld.elements[13]! <= this.level) return;
    gl.getDrawingBufferSize(size);
    const w = Math.max(2, Math.round(size.x * this.scale));
    const h = Math.max(2, Math.round(size.y * this.scale));
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);

    // The camera turned over the surface.
    const { eye } = this;
    const m = camera.matrixWorld.elements;
    eye.position.set(m[12]!, 2 * this.level - m[13]!, m[14]!);
    eye.up.set(m[4]!, -m[5]!, m[6]!);
    ahead.set(-m[8]!, m[9]!, -m[10]!).add(eye.position);
    eye.lookAt(ahead);
    eye.near = camera.near;
    eye.far = camera.far;
    eye.updateMatrixWorld();
    eye.projectionMatrix.copy(camera.projectionMatrix);
    this.uniforms.uMirrorView.value.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1).multiply(eye.projectionMatrix).multiply(eye.matrixWorldInverse);

    // Its near plane tipped onto the surface (Lengyel), so nothing under it shows.
    const v = eye.matrixWorldInverse.elements;
    const [nx, ny, nz] = [v[4]!, v[5]!, v[6]!];
    const y = this.level + this.clear;
    plane.set(nx, ny, nz, -(nx * (v[4]! * y + v[12]!) + ny * (v[5]! * y + v[13]!) + nz * (v[6]! * y + v[14]!)));
    const p = eye.projectionMatrix.elements;
    corner.set((Math.sign(plane.x) + p[8]!) / p[0]!, (Math.sign(plane.y) + p[9]!) / p[5]!, -1, (1 + p[10]!) / p[14]!);
    plane.multiplyScalar(2 / plane.dot(corner));
    p[2] = plane.x;
    p[6] = plane.y;
    p[10] = plane.z + 1;
    p[14] = plane.w;
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert();

    const shown = hidden.map((o) => o.visible);
    const shadows = gl.shadowMap.autoUpdate;
    const target = gl.getRenderTarget();
    for (const o of hidden) o.visible = false;
    gl.shadowMap.autoUpdate = false;
    aim?.(eye, w, h);
    gl.setRenderTarget(this.target);
    gl.clear();
    gl.render(scene, eye);
    gl.setRenderTarget(target);
    aim?.(camera, size.x, size.y);
    gl.shadowMap.autoUpdate = shadows;
    hidden.forEach((o, i) => (o.visible = shown[i]!));
  }

  dispose(): void {
    this.target.dispose();
  }
}
