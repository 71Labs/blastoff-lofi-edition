/**
 * Whether anything of a mesh showed in the picture, asked of the GPU (an occlusion query round its
 * draw). The answer comes a frame or two late, without waiting for it. Until the first one, yes.
 */
import type { Camera, Mesh, WebGLRenderer } from "three";

/** ANY_SAMPLES_PASSED_CONSERVATIVE */
const ANY = 0x8d6a;

export class Seen {
  value = true;
  private query: WebGLQuery | null = null;
  private asking = false;
  private waiting = false;

  /** `mesh`: drawn once a picture, after whatever can hide it. `camera`: only its pictures count (not a mirror's). */
  constructor(mesh: Mesh, camera: () => Camera) {
    mesh.onBeforeRender = (gl, _scene, eye) => {
      if (this.waiting || eye !== camera()) return;
      const g = gl.getContext() as WebGL2RenderingContext;
      // (A GPU reset leaves the old one dead.)
      if (!this.query || !g.isQuery(this.query)) this.query = g.createQuery();
      if (!this.query) return;
      g.beginQuery(ANY, this.query);
      this.asking = true;
    };
    mesh.onAfterRender = (gl) => {
      if (!this.asking) return;
      (gl.getContext() as WebGL2RenderingContext).endQuery(ANY);
      this.asking = false;
      this.waiting = true;
    };
  }

  /** Takes the last answer if it's in. Once a frame. */
  read(gl: WebGLRenderer): boolean {
    if (this.waiting && this.query) {
      const g = gl.getContext() as WebGL2RenderingContext;
      // (A GPU reset takes the question with it: ask again.)
      if (g.isContextLost() || !g.isQuery(this.query)) this.waiting = false;
      else if (g.getQueryParameter(this.query, g.QUERY_RESULT_AVAILABLE)) {
        this.value = Boolean(g.getQueryParameter(this.query, g.QUERY_RESULT));
        this.waiting = false;
      }
    }
    return this.value;
  }

  dispose(gl: WebGLRenderer): void {
    if (this.query) (gl.getContext() as WebGL2RenderingContext).deleteQuery(this.query);
    this.query = null;
    this.waiting = false;
  }
}
