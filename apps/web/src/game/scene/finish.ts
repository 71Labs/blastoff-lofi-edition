/**
 * The picture's finish, on tiers that can afford it. The scene is drawn in full-range light to a
 * texture of its own, then, each pass a single triangle:
 *
 *   occlusion   gaps and corners darken by what the depth says is close by (half size)
 *   bloom       what's brighter than sunlit snow spills over: flames, fuel, lamps, the sun on ice
 *               (a chain of ever smaller copies, added back up)
 *   shafts      the sun's light raked across the air from where the sky shows past things (quarter size)
 *   film        all of it through the ACES film curve, a touch of colour back, darker corners, and
 *               the edges pulled outward at speed
 *   edges       smoothed (FXAA) where the scene itself wasn't drawn with several samples a pixel
 *
 * The low tier draws straight to the screen with the same curve and none of this.
 */
import {
  BufferGeometry,
  DepthTexture,
  Float32BufferAttribute,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NearestFilter,
  NoBlending,
  AdditiveBlending,
  OrthographicCamera,
  RGFormat,
  ShaderMaterial,
  UnsignedByteType,
  UnsignedIntType,
  Vector2,
  Vector3,
  Vector4,
  WebGLRenderTarget,
  Color,
  type IUniform,
  type PerspectiveCamera,
  type Scene,
  type Texture,
  type WebGLRenderer,
} from "three";

export interface FinishSettings {
  /** Samples a pixel for the scene (4), or 0 for smoothed edges afterwards. */
  samples: 0 | 4;
  occlusion: boolean;
}

/** The parts of the finish a view can leave out for a while. */
export interface FinishExtras {
  readonly occlusion: boolean;
  /** Several samples a pixel, where the settings ask for them; without, the edges are smoothed afterwards. */
  readonly samples: boolean;
}
const ALL_EXTRAS: FinishExtras = { occlusion: true, samples: true };

export interface FinishLook {
  /** Toward the sun (unit), and the colour of its shafts. */
  toward: readonly [number, number, number];
  shafts: { color: string; strength: number };
  bloom: { threshold: number; strength: number };
  /** How far occlusion reaches (m) and how dark it gets. */
  occlusion: { reach: number; strength: number };
}

const VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** The depth buffer's value to metres from the camera (uLens: 1/P00, 1/P11, P22, P32). */
const DEPTH = /* glsl */ `
uniform sampler2D tDepth;
uniform vec4 uLens;
float metres(float depth) { return uLens.w / (depth * 2.0 - 1.0 + uLens.z); }
vec3 place(vec2 uv, float far) { return vec3((uv * 2.0 - 1.0) * uLens.xy * far, -far); }`;

const OCCLUSION = /* glsl */ `
${DEPTH}
uniform vec2 uTexel;
uniform float uReach;
varying vec2 vUv;
void main() {
  float raw = texture2D(tDepth, vUv).r;
  float far = metres(raw);
  if (raw > 0.9999 || far > 90.0) { gl_FragColor = vec4(1.0, min(far, 1000.0), 0.0, 1.0); return; }
  vec3 at = place(vUv, far);
  // The surface's slope from its nearer neighbours, so edges don't smear it.
  vec2 dx = vec2(uTexel.x, 0.0);
  vec2 dy = vec2(0.0, uTexel.y);
  float l = metres(texture2D(tDepth, vUv - dx).r), r = metres(texture2D(tDepth, vUv + dx).r);
  float d = metres(texture2D(tDepth, vUv - dy).r), u = metres(texture2D(tDepth, vUv + dy).r);
  vec3 across = abs(l - far) < abs(r - far) ? at - place(vUv - dx, l) : place(vUv + dx, r) - at;
  vec3 upward = abs(d - far) < abs(u - far) ? at - place(vUv - dy, d) : place(vUv + dy, u) - at;
  vec3 normal = normalize(cross(across, upward));
  float turn = 6.2832 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  vec2 spread = uReach / (uLens.xy * far) * 0.5;
  spread *= min(1.0, 0.18 / max(spread.x, spread.y));
  float dark = 0.0;
  for (int i = 0; i < TAPS; i++) {
    float k = (float(i) + 0.5) / float(TAPS);
    float a = turn + float(i) * 2.39996;
    vec2 uv = vUv + vec2(cos(a), sin(a)) * spread * k;
    vec3 v = place(uv, metres(texture2D(tDepth, uv).r)) - at;
    float d2 = dot(v, v);
    dark += max(dot(v, normal) - 0.012 - 0.0025 * far, 0.0) / (d2 + 0.02) * smoothstep(uReach * uReach * 1.6, 0.0, d2);
  }
  float light = max(0.0, 1.0 - dark * uReach * 2.2 / float(TAPS));
  gl_FragColor = vec4(mix(light, 1.0, smoothstep(45.0, 90.0, far)), far, 0.0, 1.0);
}`;

const SOFTEN = /* glsl */ `
uniform sampler2D tFrom;
uniform vec2 uStep;
varying vec2 vUv;
void main() {
  vec2 mid = texture2D(tFrom, vUv).rg;
  float sum = mid.r, weight = 1.0;
  for (int i = -2; i <= 2; i++) {
    if (i == 0) continue;
    vec2 s = texture2D(tFrom, vUv + uStep * float(i)).rg;
    float w = max(0.0, 1.0 - abs(s.g - mid.g) / (0.04 * mid.g + 0.08));
    sum += s.r * w;
    weight += w;
  }
  gl_FragColor = vec4(sum / weight, mid.g, 0.0, 1.0);
}`;

/** Down a size: thirteen reads in a rosette. The first pass keeps only what's brighter than sunlit snow. */
const SHRINK = /* glsl */ `
uniform sampler2D tFrom;
uniform vec2 uTexel;
varying vec2 vUv;
#ifdef FIRST
uniform float uExposure;
uniform float uThreshold;
vec3 bright(vec3 c) {
  c = min(c * uExposure, vec3(24.0));
  float peak = max(c.r, max(c.g, c.b));
  float over = max(peak - uThreshold, 0.0);
  float knee = clamp(peak - uThreshold * 0.7, 0.0, uThreshold * 0.6);
  return c * max(over, knee * knee / (uThreshold * 1.2)) / max(peak, 1e-4) / (1.0 + over * 0.18);
}
#else
#define bright(c) (c)
#endif
vec3 at(float x, float y) { return bright(texture2D(tFrom, vUv + vec2(x, y) * uTexel).rgb); }
void main() {
  vec3 middle = at(0.0, 0.0) * 0.125 + (at(-1.0, -1.0) + at(1.0, -1.0) + at(-1.0, 1.0) + at(1.0, 1.0)) * 0.125;
  vec3 ring = (at(-2.0, 0.0) + at(2.0, 0.0) + at(0.0, -2.0) + at(0.0, 2.0)) * 0.0625 + (at(-2.0, -2.0) + at(2.0, -2.0) + at(-2.0, 2.0) + at(2.0, 2.0)) * 0.03125;
  gl_FragColor = vec4(middle + ring, 1.0);
}`;

/** Up a size, added to the copy that size: nine reads in a tent. */
const GROW = /* glsl */ `
uniform sampler2D tFrom;
uniform vec2 uTexel;
uniform float uShare;
varying vec2 vUv;
vec3 at(float x, float y) { return texture2D(tFrom, vUv + vec2(x, y) * uTexel).rgb; }
void main() {
  vec3 c = at(0.0, 0.0) * 4.0 + (at(-1.0, 0.0) + at(1.0, 0.0) + at(0.0, -1.0) + at(0.0, 1.0)) * 2.0 + at(-1.0, -1.0) + at(1.0, -1.0) + at(-1.0, 1.0) + at(1.0, 1.0);
  gl_FragColor = vec4(c * uShare / 16.0, 1.0);
}`;

/** Open sky round the sun. */
const SKYLIGHT = /* glsl */ `
uniform sampler2D tDepth;
uniform vec3 uSun; // where on screen, and how much it's in view
uniform float uAspect;
varying vec2 vUv;
void main() {
  vec2 d = (vUv - uSun.xy) * vec2(uAspect, 1.0);
  gl_FragColor = vec4(vec3(step(0.9999, texture2D(tDepth, vUv).r) * exp(-dot(d, d) * 5.0)), 1.0);
}`;

/** Smears it away from the sun: eight reads twice over do the work of sixty-four. */
const RAKE = /* glsl */ `
uniform sampler2D tFrom;
uniform vec3 uSun;
uniform float uLength;
varying vec2 vUv;
void main() {
  vec2 pace = (uSun.xy - vUv) * uLength / 8.0;
  float sum = 0.0;
  for (int i = 0; i < 8; i++) sum += texture2D(tFrom, vUv + pace * float(i)).r;
  gl_FragColor = vec4(vec3(sum / 8.0), 1.0);
}`;

const FILM = /* glsl */ `
uniform sampler2D tScene;
uniform sampler2D tBloom;
uniform sampler2D tShafts;
uniform float uExposure;
uniform float uBloom;
uniform vec3 uShafts;
uniform float uSpeed;
uniform float uAspect;
#ifdef OCCLUDE
uniform sampler2D tDark;
uniform float uDark;
#endif
varying vec2 vUv;

vec3 curve(vec3 v) { return (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.4329510) + 0.238081); }
/** ACES filmic (Stephen Hill's fit), as three draws it. */
vec3 aces(vec3 c) {
  c = vec3(dot(c, vec3(0.59719, 0.35458, 0.04823)), dot(c, vec3(0.07600, 0.90834, 0.01566)), dot(c, vec3(0.02840, 0.13383, 0.83777))) / 0.6;
  c = curve(c);
  return clamp(vec3(dot(c, vec3(1.60475, -0.53108, -0.07367)), dot(c, vec3(-0.10208, 1.10813, -0.00605)), dot(c, vec3(-0.00327, -0.07276, 1.07602))), 0.0, 1.0);
}

void main() {
  vec2 out2 = vUv - 0.5;
  vec3 color = texture2D(tScene, vUv).rgb;
  float rim = dot(out2, out2);
  if (uSpeed > 0.01) {
    // Speed: the edges streak away from where you're going.
    float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    vec2 pull = out2 * uSpeed * smoothstep(0.03, 0.4, rim) * 0.16;
    for (int i = 1; i < 7; i++) color += texture2D(tScene, vUv - pull * (float(i) - grain) / 6.0).rgb;
    color /= 7.0;
  }
  #ifdef OCCLUDE
    float light = mix(1.0, texture2D(tDark, vUv).r, uDark);
    // Shade in snow is blue, never black.
    color *= mix(vec3(0.10, 0.17, 0.32), vec3(1.0), light);
  #endif
  color = color * uExposure + texture2D(tBloom, vUv).rgb * uBloom + uShafts * texture2D(tShafts, vUv).r;
  color = aces(color);
  float grey = dot(color, vec3(0.2126, 0.7152, 0.0722));
  color = mix(vec3(grey), color, 1.16);
  color *= 1.0 - 0.2 * smoothstep(0.16, 0.62, rim * mix(1.0, uAspect * 0.7, 0.4));
  // A little more snap than the curve leaves.
  color = clamp(color, 0.0, 1.0);
  color = mix(color, color * color * (3.0 - 2.0 * color), 0.22);
  // The screen's colours, by hand: three leaves pictures drawn to a texture linear.
  gl_FragColor = sRGBTransferOETF(vec4(color, 1.0));
  // Hides the steps in a smooth sky.
  gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
}`;

/** Edges smoothed along their direction, by brightness (after Lottes' FXAA). */
const EDGES = /* glsl */ `
uniform sampler2D tFrom;
uniform vec2 uTexel;
varying vec2 vUv;
#define LUMA(c) dot(c, vec3(0.299, 0.587, 0.114))
vec3 at(vec2 o) { return texture2D(tFrom, vUv + o * uTexel).rgb; }
void main() {
  vec3 mid = at(vec2(0.0));
  float m = LUMA(mid), nw = LUMA(at(vec2(-1.0, 1.0))), ne = LUMA(at(vec2(1.0, 1.0))), sw = LUMA(at(vec2(-1.0))), se = LUMA(at(vec2(1.0, -1.0)));
  float low = min(m, min(min(nw, ne), min(sw, se))), high = max(m, max(max(nw, ne), max(sw, se)));
  if (high - low < max(0.04, high * 0.11)) { gl_FragColor = vec4(mid, 1.0); return; }
  vec2 dir = vec2(-((nw + ne) - (sw + se)), (nw + sw) - (ne + se));
  float ease = 1.0 / (min(abs(dir.x), abs(dir.y)) + max((nw + ne + sw + se) * 0.03125, 0.0078));
  dir = clamp(dir * ease, -8.0, 8.0);
  vec3 a = 0.5 * (at(dir * (1.0 / 3.0 - 0.5)) + at(dir * (2.0 / 3.0 - 0.5)));
  vec3 b = a * 0.5 + 0.25 * (at(dir * -0.5) + at(dir * 0.5));
  float lb = LUMA(b);
  gl_FragColor = vec4(lb < low || lb > high ? a : b, 1.0);
}`;

const pass = (name: string, fragmentShader: string, uniforms: Record<string, IUniform>, defines: Record<string, string | number> = {}): ShaderMaterial =>
  new ShaderMaterial({ name: `finish-${name}`, vertexShader: VERTEX, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, blending: NoBlending, toneMapped: false });

const light = (samples = 0): WebGLRenderTarget => new WebGLRenderTarget(4, 4, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, samples });

/** Sizes of the bloom, from a quarter of the screen down. */
const BLOOM_STEPS = 5;

/** Whether this GPU can draw full-range light to a texture (nearly all can). */
export const canFinish = (gl: WebGLRenderer): boolean => gl.extensions.has("EXT_color_buffer_float") || gl.extensions.has("EXT_color_buffer_half_float");

export class Finish {
  /** 0 still, 1 flat out: how hard the edges streak. */
  speed = 0;
  /** What may be left out while frames run slow. */
  extras: FinishExtras = ALL_EXTRAS;
  private readonly size = new Vector2();
  private readonly sun = new Vector3();
  private readonly scene: WebGLRenderTarget;
  private readonly dark: readonly [WebGLRenderTarget, WebGLRenderTarget] | null;
  private readonly blooms = Array.from({ length: BLOOM_STEPS }, () => light());
  private readonly shafts = [light(), light()] as const;
  private readonly flat = new WebGLRenderTarget(4, 4, { type: UnsignedByteType, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
  private readonly occlusion;
  private readonly soften;
  private readonly first;
  private readonly shrink;
  private readonly grow;
  private readonly skylight;
  private readonly rake;
  private readonly film;
  private readonly edges;
  private readonly screen: Mesh<BufferGeometry, ShaderMaterial>;
  private readonly eye = new OrthographicCamera(-1, 1, 1, -1, 0, 1);

  constructor(
    private readonly settings: FinishSettings,
    private readonly look: FinishLook,
  ) {
    this.scene = new WebGLRenderTarget(4, 4, { type: HalfFloatType, minFilter: LinearFilter, magFilter: LinearFilter, samples: settings.samples });
    this.scene.texture.name = "finish-scene";
    this.scene.depthTexture = new DepthTexture(4, 4, UnsignedIntType);
    this.scene.depthTexture.minFilter = this.scene.depthTexture.magFilter = NearestFilter;
    const two = () => new WebGLRenderTarget(4, 4, { type: HalfFloatType, format: RGFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false });
    this.dark = settings.occlusion ? [two(), two()] : null;

    const depth: IUniform = { value: this.scene.depthTexture };
    const lens: IUniform = { value: new Vector4() };
    const sun: IUniform = { value: new Vector3() };
    const aspect: IUniform = { value: 1 };
    const exposure: IUniform = { value: 1 };
    const texel = (): IUniform<Vector2> => ({ value: new Vector2() });
    const from = (): IUniform<Texture | null> => ({ value: null });
    this.occlusion = pass("occlusion", OCCLUSION, { tDepth: depth, uLens: lens, uTexel: texel(), uReach: { value: look.occlusion.reach } }, { TAPS: 9 });
    this.soften = pass("soften", SOFTEN, { tFrom: from(), uStep: texel() });
    this.first = pass("bright", SHRINK, { tFrom: from(), uTexel: texel(), uExposure: exposure, uThreshold: { value: look.bloom.threshold } }, { FIRST: "" });
    this.shrink = pass("shrink", SHRINK, { tFrom: from(), uTexel: texel() });
    this.grow = pass("grow", GROW, { tFrom: from(), uTexel: texel(), uShare: { value: 1 } });
    this.grow.blending = AdditiveBlending;
    this.skylight = pass("skylight", SKYLIGHT, { tDepth: depth, uSun: sun, uAspect: aspect });
    this.rake = pass("rake", RAKE, { tFrom: from(), uSun: sun, uLength: { value: 1 } });
    this.film = pass(
      "film",
      FILM,
      {
        tScene: { value: this.scene.texture },
        tBloom: { value: this.blooms[0]!.texture },
        tShafts: { value: this.shafts[0].texture },
        tDark: { value: this.dark?.[0].texture ?? null },
        uDark: { value: look.occlusion.strength },
        uExposure: exposure,
        uBloom: { value: look.bloom.strength },
        uShafts: { value: new Color() },
        uSpeed: { value: 0 },
        uAspect: aspect,
      },
      this.dark ? { OCCLUDE: "" } : {},
    );
    this.edges = pass("edges", EDGES, { tFrom: { value: this.flat.texture }, uTexel: texel() });
    const triangle = new BufferGeometry();
    triangle.setAttribute("position", new Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.screen = new Mesh(triangle, this.film);
    this.screen.frustumCulled = false;
  }

  private fit(w: number, h: number): void {
    if (this.scene.width === w && this.scene.height === h) return;
    this.scene.setSize(w, h);
    this.flat.setSize(w, h);
    const part = (target: WebGLRenderTarget, n: number) => target.setSize(Math.max(1, Math.round(w / n)), Math.max(1, Math.round(h / n)));
    this.dark?.forEach((t) => part(t, 2));
    this.blooms.forEach((t, i) => part(t, 4 * 2 ** i));
    this.shafts.forEach((t) => part(t, 4));
    (this.edges.uniforms.uTexel!.value as Vector2).set(1 / w, 1 / h);
    (this.occlusion.uniforms.uTexel!.value as Vector2).set(2 / w, 2 / h);
  }

  private draw(gl: WebGLRenderer, material: ShaderMaterial, to: WebGLRenderTarget | null, from?: WebGLRenderTarget): void {
    if (from) {
      material.uniforms.tFrom!.value = from.texture;
      (material.uniforms.uTexel?.value as Vector2 | undefined)?.set(1 / from.width, 1 / from.height);
    }
    this.screen.material = material;
    gl.setRenderTarget(to);
    gl.render(this.screen, this.eye);
  }

  render(gl: WebGLRenderer, scene: Scene, camera: PerspectiveCamera): void {
    const { size, look, sun } = this;
    gl.getDrawingBufferSize(size);
    this.fit(size.x, size.y);
    const samples = this.extras.samples ? this.settings.samples : 0;
    if (this.scene.samples !== samples) {
      this.scene.samples = samples;
      this.scene.dispose();
    }
    gl.setRenderTarget(this.scene);
    gl.render(scene, camera);

    const autoClear = gl.autoClear;
    gl.autoClear = false;
    const p = camera.projectionMatrix.elements;
    (this.occlusion.uniforms.uLens!.value as Vector4).set(1 / p[0]!, 1 / p[5]!, p[10]!, p[14]!);
    this.film.uniforms.uAspect!.value = size.x / size.y;
    this.film.uniforms.uExposure!.value = gl.toneMappingExposure;
    this.film.uniforms.uSpeed!.value = this.speed;

    this.film.uniforms.uDark!.value = this.extras.occlusion ? look.occlusion.strength : 0;
    if (this.dark && this.extras.occlusion) {
      const [a, b] = this.dark;
      this.draw(gl, this.occlusion, b);
      const step = this.soften.uniforms.uStep!.value as Vector2;
      step.set(1 / b.width, 0);
      this.draw(gl, this.soften, a, b);
      step.set(0, 1 / b.height);
      this.draw(gl, this.soften, b, a);
      this.film.uniforms.tDark!.value = b.texture;
    }

    this.draw(gl, this.first, this.blooms[0]!, this.scene);
    for (let i = 1; i < BLOOM_STEPS; i += 1) this.draw(gl, this.shrink, this.blooms[i]!, this.blooms[i - 1]!);
    for (let i = BLOOM_STEPS - 1; i > 0; i -= 1) this.draw(gl, this.grow, this.blooms[i - 1]!, this.blooms[i]!);

    // The sun on screen, and the shafts only while it's in front of you and near enough to matter.
    sun.set(...look.toward).transformDirection(camera.matrixWorldInverse);
    const ahead = -sun.z;
    const at = this.skylight.uniforms.uSun!.value as Vector3;
    at.set(0.5 + ((sun.x * p[0]! + sun.z * p[8]!) / ahead) * 0.5, 0.5 + ((sun.y * p[5]! + sun.z * p[9]!) / ahead) * 0.5, 0);
    const off = Math.max(Math.abs(at.x - 0.5), Math.abs(at.y - 0.5));
    const seen = ahead > 0.05 ? Math.min(1, Math.max(0, (1.35 - off) / 0.75)) : 0;
    const shafts = this.film.uniforms.uShafts!.value as Color;
    shafts.set(look.shafts.color).multiplyScalar(look.shafts.strength * seen);
    if (seen > 0) {
      this.draw(gl, this.skylight, this.shafts[1]);
      this.rake.uniforms.uLength!.value = 0.14;
      this.draw(gl, this.rake, this.shafts[0], this.shafts[1]);
      this.rake.uniforms.uLength!.value = 0.95;
      this.draw(gl, this.rake, this.shafts[1], this.shafts[0]);
      this.film.uniforms.tShafts!.value = this.shafts[1].texture;
    }

    // (The flat picture has no memory until it's first drawn to.)
    this.draw(gl, this.film, samples ? null : this.flat);
    if (!samples) this.draw(gl, this.edges, null);
    gl.setRenderTarget(null);
    gl.autoClear = autoClear;
  }

  dispose(): void {
    this.scene.depthTexture?.dispose();
    for (const target of [this.scene, ...(this.dark ?? []), ...this.blooms, ...this.shafts, this.flat]) target.dispose();
    for (const material of [this.occlusion, this.soften, this.first, this.shrink, this.grow, this.skylight, this.rake, this.film, this.edges]) material.dispose();
    this.screen.geometry.dispose();
  }
}
