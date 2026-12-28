"use client";

/**
 * The blizzard closing in: a wall of driven snow on the safe circle as it is this frame, thick at its
 * foot and torn away into the sky (still under reduced motion). It rings you inside the circle and
 * walls you in outside it. A dashed white ring marks the circle it closes to next.
 *
 * Two draw calls; nothing allocates per frame. The tint while you're outside is the HUD's.
 */
import { royale } from "@lofi/game-core";
import { useFrame } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import { AdditiveBlending, Color, CylinderGeometry, DoubleSide, type Mesh, NormalBlending, ShaderMaterial } from "three";
import type { RoyaleLoop } from "../session/royale-loop";

/** The wall's foot (under the sea floor) and height, metres. */
const WALL_BOTTOM = -12;
const WALL_HEIGHT = 150;
/** The next circle's marker: a dashed curtain from under the sea to this high, fading up (m). */
const RING_BOTTOM = -5;
const RING_HEIGHT = 16;

/** The cloud's blue, the snow in it, and the next circle's dashes. */
export const STORM_COLORS = { wall: "#6f9fd6", edge: "#f6fbff", next: "#ffffff" } as const;

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  varying float vHeight;
  void main() {
    vUv = uv;
    vec4 world = modelMatrix * vec4(position, 1.0);
    vHeight = world.y;
    gl_Position = projectionMatrix * viewMatrix * world;
  }
`;

const WALL_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uEdge;
  uniform float uTime;
  uniform float uOpacity;
  uniform float uBands;
  uniform float uRadius;
  varying vec2 vUv;
  varying float vHeight;
  float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  // Smooth noise, whole turns of the wall apart: turn cells round it, so it has no seam.
  float noise(vec2 p, float turn) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    float a = mod(i.x, turn);
    float b = mod(i.x + 1.0, turn);
    return mix(mix(hash(vec2(a, i.y)), hash(vec2(b, i.y)), f.x), mix(hash(vec2(a, i.y + 1.0)), hash(vec2(b, i.y + 1.0)), f.x), f.y);
  }
  void main() {
    float t = uTime * uBands;
    float round = 6.2831853 * uRadius;
    // Clouds about 14 m across rolling round the wall, and snow streaking through them.
    float big = max(3.0, floor(round / 14.0));
    float small = max(6.0, floor(round / 5.0));
    float streaks = max(12.0, floor(round / 2.6));
    float x = vUv.x;
    float cloud = 0.6 * noise(vec2(x * big + t * 0.35, vHeight * 0.075 - t * 0.12), big)
                + 0.4 * noise(vec2(x * small + t * 0.9, vHeight * 0.19 - t * 0.2), small);
    float snow = noise(vec2(x * streaks + t * 3.4 + vHeight * 0.22, vHeight * 1.5 - t * 1.1), streaks);
    snow = smoothstep(0.6, 0.95, snow);
    float up = clamp(vHeight / 62.0, 0.0, 1.0);
    float body = pow(1.0 - up, 1.5) * (0.45 + 0.75 * cloud);
    float foot = smoothstep(9.0, 0.0, abs(vHeight - 0.5));
    float a = clamp(body + foot * 0.4 + snow * 0.3 * (1.0 - up), 0.0, 0.94) * uOpacity;
    vec3 color = mix(uColor, uEdge, clamp(cloud * cloud * 0.9 + snow * 0.5 + foot * 0.45, 0.0, 1.0));
    gl_FragColor = vec4(color, a);
    #include <colorspace_fragment>
  }
`;

const RING_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uRadius;
  varying vec2 vUv;
  varying float vHeight;
  void main() {
    // Dashes about 3 m long around the ring, fading up.
    float dash = step(0.5, fract(vUv.x * 6.2831853 * uRadius / 6.0));
    float a = dash * pow(1.0 - vUv.y, 2.0) * uOpacity;
    if (a < 0.01) discard;
    gl_FragColor = vec4(uColor, a);
    #include <colorspace_fragment>
  }
`;

export function RoyaleStorm({ loop, reducedMotion }: { loop: RoyaleLoop; reducedMotion: boolean }) {
  const wall = useRef<Mesh>(null);
  const ring = useRef<Mesh>(null);
  const geometry = useMemo(() => {
    // A unit open cylinder standing on y = 0.
    const g = new CylinderGeometry(1, 1, 1, 128, 1, true);
    g.translate(0, 0.5, 0);
    return g;
  }, []);
  const wallMaterial = useMemo(
    () =>
      new ShaderMaterial({
        name: "royale-storm-wall",
        vertexShader: VERTEX,
        fragmentShader: WALL_FRAGMENT,
        uniforms: {
          uColor: { value: new Color(STORM_COLORS.wall) },
          uEdge: { value: new Color(STORM_COLORS.edge) },
          uTime: { value: 0 },
          uOpacity: { value: 1 },
          uBands: { value: 1 },
          uRadius: { value: 150 },
        },
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        blending: NormalBlending,
        fog: false,
      }),
    [],
  );
  const ringMaterial = useMemo(
    () =>
      new ShaderMaterial({
        name: "royale-storm-next",
        vertexShader: VERTEX,
        fragmentShader: RING_FRAGMENT,
        uniforms: { uColor: { value: new Color(STORM_COLORS.next) }, uOpacity: { value: 0.42 }, uRadius: { value: 90 } },
        transparent: true,
        depthWrite: false,
        side: DoubleSide,
        // Additive: the order of its faces doesn't matter, so both draw in one pass.
        forceSinglePass: true,
        blending: AdditiveBlending,
      }),
    [],
  );
  useEffect(
    () => () => {
      geometry.dispose();
      wallMaterial.dispose();
      ringMaterial.dispose();
    },
    [geometry, wallMaterial, ringMaterial],
  );
  useEffect(() => {
    wallMaterial.uniforms.uBands!.value = reducedMotion ? 0 : 1;
  }, [wallMaterial, reducedMotion]);

  useFrame(() => {
    const storm = loop.state.storm;
    const w = wall.current;
    const r = ring.current;
    if (!w || !r) return;
    wallMaterial.uniforms.uTime!.value = loop.time;
    const radius = Math.max(0.05, storm.radius * 0.001);
    w.position.set(storm.x * 0.001, WALL_BOTTOM, storm.z * 0.001);
    w.scale.set(radius, WALL_HEIGHT, radius);
    wallMaterial.uniforms.uRadius!.value = radius;
    w.visible = storm.radius > 0;
    // The next circle, while it's still ahead of the storm.
    const next = royale.nextStormCircle(storm);
    const showNext = storm.stage !== "closed" && next.radius > 0 && next.radius < storm.radius - 500;
    r.visible = showNext;
    if (showNext) {
      const nr = next.radius * 0.001;
      r.position.set(next.x * 0.001, RING_BOTTOM, next.z * 0.001);
      r.scale.set(nr, RING_HEIGHT, nr);
      ringMaterial.uniforms.uRadius!.value = nr;
    }
  });

  return (
    <group name="royale-storm">
      <mesh ref={wall} geometry={geometry} material={wallMaterial} frustumCulled={false} renderOrder={6} />
      <mesh ref={ring} geometry={geometry} material={ringMaterial} frustumCulled={false} renderOrder={5} />
    </group>
  );
}
