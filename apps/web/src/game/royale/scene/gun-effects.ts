/** Spent cases: they fly from the ejection port, tumble, bounce, lie a moment and vanish. Pooled, one draw. */
import { DynamicDrawUsage, InstancedMesh, Matrix4, MeshStandardMaterial, Quaternion, Vector3, type BufferGeometry } from "three";

const GRAVITY = 9.8;
const m = new Matrix4();
const p = new Vector3();
const s = new Vector3();
const q = new Quaternion();
const spin = new Quaternion();
const AXIS_X = new Vector3(1, 0, 0);
const AXIS_Z = new Vector3(0, 0, 1);

export class CasingField {
  readonly mesh: InstancedMesh;
  private readonly material = new MeshStandardMaterial({ name: "royale-brass", vertexColors: true, metalness: 0.7, roughness: 0.32 });
  private readonly p: Float32Array;
  private readonly v: Float32Array;
  private readonly r: Float32Array;
  private readonly w: Float32Array;
  private readonly life: Float32Array;
  private readonly scale: Float32Array;
  private readonly bounces: Uint8Array;
  private next = 0;
  private alive = 0;

  constructor(
    geometry: BufferGeometry,
    private readonly capacity = 48,
  ) {
    this.mesh = new InstancedMesh(geometry, this.material, capacity);
    this.mesh.name = "royale-brass";
    this.mesh.instanceMatrix.setUsage(DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.count = capacity;
    this.mesh.visible = false;
    this.p = new Float32Array(capacity * 3);
    this.v = new Float32Array(capacity * 3);
    this.r = new Float32Array(capacity * 3);
    this.w = new Float32Array(capacity * 3);
    this.life = new Float32Array(capacity);
    this.scale = new Float32Array(capacity);
    this.bounces = new Uint8Array(capacity);
    s.setScalar(0);
    m.compose(p.set(0, -1000, 0), q.identity(), s);
    for (let i = 0; i < capacity; i += 1) this.mesh.setMatrixAt(i, m);
  }

  /** A case leaving `at` along `direction` (unit, world) at about `speed` m/s; `scale` sizes it (a shell is bigger). */
  spawn(at: Vector3, direction: Vector3, speed: number, scale = 1): void {
    const i = this.next++ % this.capacity;
    const k = i * 3;
    const sp = speed * (0.8 + Math.random() * 0.4);
    this.p.set([at.x, at.y, at.z], k);
    this.v.set([direction.x * sp + (Math.random() - 0.5) * 0.4, direction.y * sp + 0.6 + Math.random() * 0.5, direction.z * sp + (Math.random() - 0.5) * 0.4], k);
    this.r.set([Math.random() * 6, Math.random() * 6, Math.random() * 6], k);
    this.w.set([8 + Math.random() * 10, 6 + Math.random() * 8, 4 + Math.random() * 6], k);
    this.life[i] = 1.6;
    this.scale[i] = scale;
    this.bounces[i] = 0;
    this.alive = this.capacity;
  }

  /** `floor(x, z)`: the ground's (or the water's) height there, m. */
  update(dt: number, floor: (x: number, z: number) => number): void {
    if (this.alive === 0) return;
    let any = false;
    for (let i = 0; i < this.capacity; i += 1) {
      const k = i * 3;
      if (this.life[i]! <= 0) continue;
      this.life[i] = this.life[i]! - dt;
      if (this.life[i]! <= 0) {
        s.setScalar(0);
        m.compose(p.set(0, -1000, 0), q.identity(), s);
        this.mesh.setMatrixAt(i, m);
        continue;
      }
      any = true;
      if (this.bounces[i]! < 3) {
        this.v[k + 1] = this.v[k + 1]! - GRAVITY * dt;
        for (let a = 0; a < 3; a += 1) this.p[k + a] = this.p[k + a]! + this.v[k + a]! * dt;
        const ground = floor(this.p[k]!, this.p[k + 2]!) + 0.01;
        if (this.p[k + 1]! < ground) {
          this.p[k + 1] = ground;
          this.v[k] = this.v[k]! * 0.4;
          this.v[k + 1] = -this.v[k + 1]! * 0.3;
          this.v[k + 2] = this.v[k + 2]! * 0.4;
          this.bounces[i] = this.bounces[i]! + 1;
        }
        for (let a = 0; a < 3; a += 1) this.r[k + a] = this.r[k + a]! + this.w[k + a]! * dt * (this.bounces[i]! > 0 ? 0.3 : 1);
      }
      p.set(this.p[k]!, this.p[k + 1]!, this.p[k + 2]!);
      q.setFromAxisAngle(AXIS_Z, this.r[k + 2]!).multiply(spin.setFromAxisAngle(AXIS_X, this.r[k]!));
      s.setScalar(this.scale[i]!);
      m.compose(p, q, s);
      this.mesh.setMatrixAt(i, m);
    }
    this.mesh.visible = any;
    if (!any) this.alive = 0;
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    this.material.dispose();
    this.mesh.dispose();
  }
}
