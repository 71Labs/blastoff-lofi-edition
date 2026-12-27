"use client";

/**
 * The sky and the light: a full-screen quad that looks up the painted mountains by view
 * direction (its uniforms are shared, so the surroundings fade into exactly what it draws)
 * and the light rig. None of it suspends or downloads anything.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import { Color, DirectionalLight, Matrix3, PerspectiveCamera, PlaneGeometry, ShaderMaterial, Vector2, Vector3 } from "three";
import { MOUNTAIN_COLORS, paintPanorama } from "../scene/mountains";
import { arenaKit } from "./ArenaKit";
import { SKY_FRAGMENT, SKY_VERTEX } from "./backdrop";
import { ARENA_COLORS, UNMIRRORED_GROUP, easeNow, type ArenaSettings } from "./config";
import { letGo, piece } from "./pieces";
import { KEY_TOWARD, LIGHT_RIG, SUN_TOWARD } from "./look";
import { StillShadows, fitShadow, type CasterBox } from "./still-shadows";
import type { BackdropUniforms } from "./surroundings-shaders";

/* --------------------------------------------------------------------- sky */

/** The backdrop's uniforms (BACKDROP_PARS), made once per arena and shared by the sky quad and the surroundings. */
export function makeBackdropUniforms(): BackdropUniforms {
  return {
    uMap: { value: null },
    uLook: { value: new Matrix3() },
    uLens: { value: new Vector2(1, 1) },
    uSunColor: { value: new Color(MOUNTAIN_COLORS.sun) },
    uSunToward: { value: new Vector3(...SUN_TOWARD) },
    uViewportInv: { value: new Vector2(1, 1) },
    uSun: { value: new Vector2(-9, 0) },
    uAspect: { value: 1 },
  };
}

const seen = new Vector3();

/** Points the backdrop down a camera's view, `width` by `height` pixels: its turn, its lens and where the sun falls on screen (no allocation). */
export function aimBackdrop(uniforms: BackdropUniforms, camera: PerspectiveCamera, width: number, height: number): void {
  (uniforms.uViewportInv!.value as Vector2).set(1 / Math.max(1, width), 1 / Math.max(1, height));
  (uniforms.uLook!.value as Matrix3).setFromMatrix4(camera.matrixWorld);
  const lens = uniforms.uLens!.value as Vector2;
  lens.set(1 / camera.projectionMatrix.elements[0]!, 1 / camera.projectionMatrix.elements[5]!);
  seen.set(...SUN_TOWARD).transformDirection(camera.matrixWorldInverse);
  const sun = uniforms.uSun!.value as Vector2;
  if (seen.z > -0.05) sun.set(-9, 0);
  else sun.set(0.5 + seen.x / -seen.z / lens.x / 2, 0.5 + seen.y / -seen.z / lens.y / 2);
}
const buffer = new Vector2();

/** The painted mountains, `width` pixels round. */
export const panoramaPiece = (width: number) => piece(`panorama-${width}`, () => paintPanorama(width));

export function ArenaSky({ settings, uniforms }: { settings: ArenaSettings; uniforms: BackdropUniforms }) {
  const width = useThree((s) => s.size.width);
  const height = useThree((s) => s.size.height);

  const geometry = useMemo(() => new PlaneGeometry(2, 2), []);
  const material = useMemo(
    () =>
      new ShaderMaterial({
        name: "arena-sky",
        vertexShader: SKY_VERTEX,
        fragmentShader: SKY_FRAGMENT,
        uniforms,
        // Drawn last of the solid things, at the far plane: only where nothing covers it.
        depthWrite: false,
      }),
    [uniforms],
  );

  useEffect(
    () => () => {
      geometry.dispose();
      material.dispose();
    },
    [geometry, material],
  );

  useLayoutEffect(() => {
    uniforms.uAspect!.value = width / Math.max(1, height);
  }, [width, height, uniforms]);

  useEffect(() => {
    const texture = panoramaPiece(settings.panorama);
    uniforms.uMap!.value = texture;
    return () => {
      uniforms.uMap!.value = null;
      texture?.dispose();
      letGo(texture);
    };
  }, [settings.panorama, uniforms]);

  useFrame(({ gl, camera }) => {
    if (!(camera instanceof PerspectiveCamera)) return;
    camera.updateMatrixWorld();
    gl.getDrawingBufferSize(buffer);
    aimBackdrop(uniforms, camera, buffer.x, buffer.y);
  });

  return <mesh name="arena-sky" geometry={geometry} material={material} frustumCulled={false} renderOrder={900} dispose={null} />;
}

/* ------------------------------------------------------------------ lights */

/** The key light, from the front-left: it lights the faces the camera sees in both orientations. */
export const SUN_DIRECTION = new Vector3(...KEY_TOWARD);
/** The fill comes from the other side, low, onto the faces the key misses. */
const FILL_DIRECTION = new Vector3(12, 6, -8).normalize();
const SUN_DISTANCE = 45;
/** A tier's shadow map would cover this much (m) either side of the middle; it's cut to the arena, texel for texel. */
const SHADOW_EXTENT = 27;
/** How high over a floor something can still cast a shadow (m): rockets, and anyone in the air. */
const SHADOW_CLEARANCE = 8;
/** The back light's height above the horizon (radians). */
const RIM_ELEVATION = (20 * Math.PI) / 180;

const ahead = new Vector3();

/** The arena as boxes, for the sun to see all of and no more. */
function shadowBoxes(): CasterBox[] {
  const { slabs, columns } = arenaKit();
  return [
    ...slabs.map((s) => ({ minX: s.minX, maxX: s.maxX, minZ: s.minZ, maxZ: s.maxZ, bottom: s.hullBottom, top: s.top + SHADOW_CLEARANCE })),
    ...columns.map((c) => ({ minX: c.x - c.size, maxX: c.x + c.size, minZ: c.z - c.size, maxZ: c.z + c.size, bottom: c.bottom, top: c.top })),
  ];
}

export function ArenaLights({ settings }: { settings: ArenaSettings }) {
  const sun = useRef<DirectionalLight>(null);
  const fill = useRef<DirectionalLight>(null);
  const rim = useRef<DirectionalLight>(null);
  const still = useRef<StillShadows | null>(null);

  useLayoutEffect(() => {
    for (const light of [fill.current, rim.current]) {
      if (!light) continue;
      light.target.position.set(0, 0, 0);
      light.target.updateMatrixWorld();
    }
    fill.current?.position.copy(FILL_DIRECTION).multiplyScalar(SUN_DISTANCE);
  }, []);

  // The back light is always ahead of the camera, so characters keep a bright edge whichever
  // way you look: turn it with the camera's heading (two vector ops a frame, no allocation).
  useFrame(({ camera }) => {
    const light = rim.current;
    if (!light) return;
    camera.getWorldDirection(ahead);
    ahead.y = 0;
    if (ahead.lengthSq() < 1e-6) ahead.set(0, 0, -1);
    ahead.normalize().multiplyScalar(Math.cos(RIM_ELEVATION));
    ahead.y = Math.sin(RIM_ELEVATION);
    light.position.copy(ahead).multiplyScalar(SUN_DISTANCE);
  });

  useLayoutEffect(() => {
    const light = sun.current;
    if (!light) return;
    light.position.copy(SUN_DIRECTION).multiplyScalar(SUN_DISTANCE);
    light.target.position.set(0, 0, 0);
    light.target.updateMatrixWorld();
    light.castShadow = settings.shadows;
    if (settings.shadows) {
      const shadow = light.shadow;
      const fit = fitShadow(SUN_DIRECTION, shadowBoxes(), 0.5);
      const texel = (SHADOW_EXTENT * 2) / settings.shadowMapSize;
      const size = Math.ceil((fit.half * 2) / texel);
      const half = (size * texel) / 2;
      shadow.mapSize.set(size, size);
      shadow.bias = -0.0004;
      shadow.normalBias = 0.03;
      shadow.radius = 2.2;
      const cam = shadow.camera;
      cam.left = fit.x - half;
      cam.right = fit.x + half;
      cam.top = fit.y + half;
      cam.bottom = fit.y - half;
      cam.near = 5;
      cam.far = SUN_DISTANCE + 50;
      cam.updateProjectionMatrix();
      shadow.needsUpdate = true;
      const kept = new StillShadows(light, UNMIRRORED_GROUP);
      still.current = kept;
      return () => {
        still.current = null;
        kept.dispose();
      };
    }
  }, [settings.shadows, settings.shadowMapSize]);

  const frames = useRef(0);
  useFrame(({ gl, scene, camera }) => {
    still.current?.aim(gl, scene, camera);
    const shadow = sun.current?.shadow;
    if (!shadow) return;
    // Every frame, unless frames run slow.
    const { shadowEvery } = easeNow();
    shadow.autoUpdate = shadowEvery === 1;
    if (++frames.current % shadowEvery === 0) shadow.needsUpdate = true;
  });
  const canvas = useThree((s) => s.gl.domElement);
  useEffect(() => {
    // A GPU reset empties the kept copy.
    const forget = () => still.current?.forget();
    canvas.addEventListener("webglcontextrestored", forget);
    return () => canvas.removeEventListener("webglcontextrestored", forget);
  }, [canvas]);

  const power = settings.shadows ? LIGHT_RIG.full : LIGHT_RIG.low;
  return (
    <>
      <hemisphereLight args={[ARENA_COLORS.light.sky, ARENA_COLORS.light.ground, power.hemisphere]} />
      <directionalLight ref={sun} color={ARENA_COLORS.light.sun} intensity={power.sun} />
      <directionalLight ref={fill} color={ARENA_COLORS.light.fill} intensity={power.fill} />
      <directionalLight ref={rim} color={ARENA_COLORS.light.rim} intensity={power.rim} />
    </>
  );
}
