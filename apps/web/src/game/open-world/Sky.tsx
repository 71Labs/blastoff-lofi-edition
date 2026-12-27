"use client";
/**
 * The island's sky and the light it casts: the painted mountains (scene/mountains.ts) at
 * infinity; on tiers with reflections, a small sky of the same colours as image-based light;
 * the sun, its shadow frustum kept tight around the hero; the haze and the exposure.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  BackSide,
  Color,
  DataTexture,
  DirectionalLight,
  EquirectangularReflectionMapping,
  FloatType,
  FogExp2,
  LinearFilter,
  LinearSRGBColorSpace,
  Mesh,
  ACESFilmicToneMapping,
  Object3D,
  PMREMGenerator,
  RGBAFormat,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type WebGLRenderTarget,
} from "three";
import { airGlsl } from "@/game/scene/light";
import { MOUNTAIN_COLORS, MOUNTAIN_VIEW_GLSL, paintPanorama } from "@/game/scene/mountains";
import type { CullRegistry } from "@/game/scene/culled-instances";
import { ISLAND_LIGHT, sunDirection, type WorldLook } from "./look";
import { easedNow } from "./settings";
import { SunShadow } from "./sun-shadow";

const SKY_RADIUS = 600;

const VERTEX = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // on the far plane
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D uSky;
uniform vec3 uSunToward;
uniform vec3 uSunColor;
varying vec3 vDir;
${airGlsl(ISLAND_LIGHT)}
${MOUNTAIN_VIEW_GLSL}
void main() {
  vec3 dir = normalize(vDir);
  vec3 color = mountainView(uSky, dir, uSunToward, uSunColor);
  // The feet of the mountains sink into the haze the far sea fades to.
  color = mix(color, airColor(dir), 1.0 - smoothstep(-0.01, 0.07, dir.y));
  gl_FragColor = vec4(color, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** A small equirect of the same sky for reflections: snow-lit below, blue above, a bright patch at the sun. */
function lightSky(toward: Vector3, sunColor: Color): DataTexture {
  const [w, h] = [64, 32];
  const data = new Float32Array(w * h * 4);
  const [top, horizon, snow] = [new Color(MOUNTAIN_COLORS.upper), new Color(MOUNTAIN_COLORS.horizon), new Color("#b9cfe8")];
  const c = new Color();
  const d = new Vector3();
  for (let y = 0; y < h; y += 1) {
    const lat = ((y + 0.5) / h - 0.5) * Math.PI;
    for (let x = 0; x < w; x += 1) {
      const lon = ((x + 0.5) / w - 0.5) * Math.PI * 2;
      d.set(Math.cos(lat) * Math.cos(lon), Math.sin(lat), Math.cos(lat) * Math.sin(lon));
      if (d.y > 0) c.lerpColors(horizon, top, Math.min(1, d.y * 1.6));
      else c.lerpColors(horizon, snow, Math.min(1, -d.y * 4));
      const glow = Math.max(0, d.dot(toward)) ** 60 * 9;
      const at = (y * w + x) * 4;
      data[at] = c.r + sunColor.r * glow;
      data[at + 1] = c.g + sunColor.g * glow;
      data[at + 2] = c.b + sunColor.b * glow;
      data[at + 3] = 1;
    }
  }
  const texture = new DataTexture(data, w, h, RGBAFormat, FloatType);
  texture.mapping = EquirectangularReflectionMapping;
  texture.colorSpace = LinearSRGBColorSpace;
  texture.magFilter = texture.minFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function IslandSky({
  look,
  focus,
  panorama,
  reflections,
  shadows,
  shadowSize,
  sets,
  settled,
}: {
  look: WorldLook;
  /** Where the shadow frustum goes (m, read every frame). */
  focus: { readonly x: number; readonly z: number };
  /** The painting's width (px). */
  panorama: number;
  /** Light and reflections from the sky; off, a brighter fill light stands in (weak GPUs). */
  reflections: boolean;
  shadows: boolean;
  shadowSize: number;
  /** What picks its instances by the view: the sun's shadow map has a view of its own. */
  sets: CullRegistry;
  /** Everything that never moves is in the scene. */
  settled: boolean;
}) {
  const { gl, scene, camera } = useThree();
  const toward = useMemo(() => new Vector3(...sunDirection(look)), [look]);

  const sphere = useMemo(() => {
    const material = new ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      side: BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        uSky: { value: paintPanorama(panorama) },
        uSunToward: { value: toward },
        uSunColor: { value: new Color(MOUNTAIN_COLORS.sun) },
      },
    });
    const mesh = new Mesh(new SphereGeometry(SKY_RADIUS, 32, 16), material);
    mesh.frustumCulled = false;
    // Last of the solid things: only the pixels nothing else covered are shaded.
    mesh.renderOrder = 1000;
    return mesh;
  }, [look, panorama, toward]);
  useEffect(
    () => () => {
      const material = sphere.material as ShaderMaterial;
      material.uniforms.uSky!.value?.dispose();
      sphere.geometry.dispose();
      material.dispose();
    },
    [sphere],
  );

  /** GPU resets so far. One empties whatever was drawn just once: the sky's light and the sun's still shadows. */
  const [resets, setResets] = useState(0);
  useEffect(() => {
    const canvas = gl.domElement;
    const again = () => setResets((n) => n + 1);
    canvas.addEventListener("webglcontextrestored", again);
    return () => canvas.removeEventListener("webglcontextrestored", again);
  }, [gl]);

  // Image-based light, haze and exposure.
  useLayoutEffect(() => {
    let target: WebGLRenderTarget | null = null;
    if (reflections) {
      const equirect = lightSky(toward, new Color(look.sunColor));
      const pmrem = new PMREMGenerator(gl);
      target = pmrem.fromEquirectangular(equirect);
      pmrem.dispose();
      equirect.dispose();
    }
    const prior = { environment: scene.environment, intensity: scene.environmentIntensity, background: scene.background, fog: scene.fog, exposure: gl.toneMappingExposure, toneMapping: gl.toneMapping };
    scene.environment = target?.texture ?? null;
    scene.environmentIntensity = look.envIntensity;
    scene.background = null;
    scene.fog = new FogExp2(look.fogColor, look.fogDensity);
    // The film curve: bright snow rolls off softly instead of clipping. (The finish applies the same one.)
    gl.toneMapping = ACESFilmicToneMapping;
    gl.toneMappingExposure = look.exposure;
    return () => {
      gl.toneMapping = prior.toneMapping;
      gl.toneMappingExposure = prior.exposure;
      scene.environment = prior.environment;
      scene.environmentIntensity = prior.intensity;
      scene.background = prior.background;
      scene.fog = prior.fog;
      target?.dispose();
    };
  }, [gl, scene, look, reflections, toward, resets]);

  // The sun, its shadow frustum following the hero.
  const sun = useRef<DirectionalLight>(null);
  const target = useMemo(() => new Object3D(), []);
  /** How far round you shadows fall (m): a smaller map covers less, so they stay as sharp. */
  const reach = shadowSize > 1024 ? 36 : 24;
  const shadow = useRef<SunShadow | null>(null);
  const warm = useRef(0);
  useLayoutEffect(() => {
    const light = sun.current;
    if (!light) return undefined;
    // (Both ends: with shadows on they follow you, and one left behind turns the sun.)
    light.target = target;
    target.position.set(0, 0, 0);
    target.updateMatrixWorld();
    light.position.copy(toward);
    if (!shadows) return undefined;
    const mine = new SunShadow(light, toward, reach, shadowSize, sets);
    shadow.current = mine;
    return () => {
      shadow.current = null;
      mine.dispose();
    };
  }, [target, toward, reach, shadowSize, shadows, sets, resets]);
  useEffect(() => {
    warm.current = 0;
  }, [settled, sets, shadowSize, resets]);
  useFrame(() => {
    sphere.position.copy(camera.position);
    if (!shadow.current || !settled) return;
    // Its first drawings take in everything, so no shader is left to build mid-flight.
    shadow.current.follow(gl, scene, camera, focus.x, focus.z - 6, easedNow().shadow, warm.current < 2);
    warm.current += 1;
  });

  return (
    <>
      <primitive object={sphere} />
      <primitive object={target} />
      {/* Open sky overhead, snow bounce from below: cool shadows against the warm sun. */}
      <hemisphereLight args={["#bcd8ff", "#9fb4da", reflections ? 1.15 : 2.1]} />
      <directionalLight
        ref={sun}
        color={look.sunColor}
        intensity={look.sunIntensity}
        castShadow={shadows}
        shadow-radius={2.6}
        shadow-bias={-0.0004}
        shadow-normalBias={0.045}
      />
    </>
  );
}
