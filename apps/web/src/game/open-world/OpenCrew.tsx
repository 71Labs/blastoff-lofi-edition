"use client";
/**
 * The crew in the open world (game-core campaign/npcs.ts: chapter 1's talk points), inside the
 * Canvas, and the story's overlay written every frame after the camera.
 *
 * - The crew: each crew member is its roster model (/models/roster/<characterId>.glb, the
 *   battles' clips, actors/bodies.ts SkinnedBody) standing at the spot the sim gives it, on the
 *   idle held on its calm opening frame with a breath over it (as Lofi's: hero-poses.ts
 *   HeroPoser; the clip itself swings the hips round and reads as turned). Its model loads once
 *   you're within LOAD_RADIUS of one of its spots, and stays.
 *   It turns to face you when you're within FACE_RADIUS (back to its spot's way after), and
 *   in a conversation it faces you (the sim turns it) and its head follows yours, round and up
 *   or down to your face.
 * - Cost: a body past the tier's view distance or outside the view isn't drawn and its mixer
 *   waits; at most CREW_SKINNED_MAX draw at once (the nearest); mixers past 20 m step every
 *   other frame, past 45 m every third. With Lofi that keeps the
 *   island's skinned bodies to at most 1 + CREW_SKINNED_MAX (under the budget of 16).
 * - Tashi's recording: a hologram-style screen at the gantry's top (his portrait on a coral-edged
 *   panel with scanlines and a flicker), there while his talk point is; brighter while it plays.
 * - The workbench: a bench at its spot in the safehouse yard (one draw).
 * - The staff, until it's yours (story-view hasStaff): lying in the cracked ice at
 *   its talk point (STAFF_PICKUP), one end propped up, a glint winking over it every
 *   GLINT_EVERY s (steady with reduced motion); gone the moment you take it.
 * - The overlay (story-runtime.ts): each talk point's tag (its name within NAME_RANGE, the
 *   yellow chevron within MARKER_RANGE when it has something new to say: story-view hasNewToSay),
 *   the world marker over the tracked quest's target (campaign.compassTarget: on screen, or
 *   clamped to the edge pointing the way, fading as you reach it), and the compass's strip (its
 *   headings, the target and the lit beacons) are moved straight in their nodes; none while
 *   you talk or the ending plays.
 */
import { lamp } from "@/game/scene/light";
import { useGLTF, useTexture } from "@react-three/drei";
import { useFrame, useThree } from "@react-three/fiber";
import { campaign } from "@lofi/game-core";
import { Suspense, useEffect, useMemo, useState } from "react";
import {
  BoxGeometry,
  DataTexture,
  Color,
  DoubleSide,
  Frustum,
  Group,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  PlaneGeometry,
  Quaternion,
  RepeatWrapping,
  SRGBColorSpace,
  Sphere,
  Sprite,
  SpriteMaterial,
  Vector3,
  type BufferGeometry,
  type Material,
  type Object3D,
  type PerspectiveCamera,
} from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { PAINT_2D, paintedTexture } from "@/game/canvas-2d";
import { dampAngle } from "@/game/actors/anim-logic";
import { SkinnedBody } from "@/game/actors/bodies";
import { characterTemplate } from "@/game/actors/character-clips";
import { YETI_URL, yetiScene } from "@/game/actors/yeti";
import type { CharacterId } from "@/game/contracts";
import { getCharacter } from "@/game/data/roster";
import { DISPLAY_HEIGHT } from "@/game/actors/tuning";
import { wrapAngle } from "@/game/world/coords";
import { restWhenHidden } from "./rest";
import { addStaffParts, disposeObject } from "./staff";
import { HeroPoser, type HeroPoseInput } from "./hero-poses";
import { paintStaff } from "./OpenHero";
import type { OpenSettings } from "./settings";
import type { StoryRuntime } from "./story-runtime";
import { COMPASS_SPAN, COMPASS_TICKS, STAFF_PICKUP, bearingDegrees, compassDegrees, formatDistance, hasNewToSay, hasStaff, markerOpacity, placeMarker, stripPlace, stripPosition, type MarkerPlace } from "./story-view";
import { facingOf } from "./traversal-view";
import type { OpenWalker } from "./walker";
import { glow } from "../scene/glow";

const MM = 0.001;
/** A crew member's model loads once you're this near one of its spots (m). */
const LOAD_RADIUS = 160;
/** Bodies past this (m, by tier) aren't drawn. */
const VIEW_DISTANCE = { low: 70, medium: 100, high: 140 } as const;
/** At most this many crew draw as skinned bodies at once (the nearest). */
const CREW_SKINNED_MAX = 6;
/** Within this (m) a crew member turns to face you. */
const FACE_RADIUS = 6;
const FACE_RATE = 4;
/** The head follows you this far round (radians) at most, and this far up or down. */
const HEAD_TURN = 1.05;
const HEAD_PITCH = 0.5;
/** Your face over your feet (m): where a crew member's eyes go. */
const YOUR_FACE = 1.45;
const MIXER_NEAR = 20;
const MIXER_MID = 45;
const MAX_MIXER_DEBT = 0.4;
/** A tag's name shows within NAME_RANGE (m); the chevron within MARKER_RANGE. */
const NAME_RANGE = 16;
const MARKER_RANGE = 45;
/** Over a talk point's feet (m): where its tag sits. */
const TAG_HEIGHT: Record<campaign.TalkPointKind, number> = { crew: DISPLAY_HEIGHT + 0.2, recording: 3.15, prop: 1.5 };
/** The world marker sits this high over its target (m), and keeps out of the HUD's edges (px). */
const MARKER_LIFT = 2.6;
const MARKER_INSETS_DESKTOP = { top: 120, right: 64, bottom: 120, left: 64 };
const MARKER_INSETS_SHORT = { top: 96, right: 120, bottom: 96, left: 120 };
/** Touch: clear of the stick (bottom left) and the button cluster (bottom right). */
const MARKER_INSETS_TOUCH = { top: 96, right: 250, bottom: 110, left: 150 };
/** The objective's mark stays this far along the compass's half (its ends fade out). */
const OBJECTIVE_END = 0.86;
/** The overlay's slower reads (the marker's target, who's new, the lit beacons), this often (s). */
const SLOW_READ = 0.2;
/** The view-distance check pads a body by this (m). */
const BODY_RADIUS = 1.4;
/** Overlay frame: after the camera (-0.25). Bodies: after the sim (-2), with the hero (-0.5). */
const OVERLAY_PRIORITY = -0.2;
const BODY_PRIORITY = -0.45;

interface CrewView {
  index: number;
  group: Group;
  body: SkinnedBody;
  facing: number;
  head: Object3D | null;
  headWeight: number;
  poser: HeroPoser;
  pose: HeroPoseInput;
  frame: number;
  debt: number;
}

/** The registry the members join (their models load one by one). */
type Registry = Map<number, CrewView>;

export function OpenCrew({
  walker,
  story,
  settings,
  castShadow,
  reducedMotion,
}: {
  walker: OpenWalker;
  story: StoryRuntime;
  settings: OpenSettings;
  castShadow: boolean;
  reducedMotion: boolean;
}) {
  const chapter = walker.chapter;
  const st = chapter.story;
  const registry = useMemo<Registry>(() => new Map(), []);
  // The members whose model may load: the ones near you (checked twice a second), and any loaded already.
  const [near, setNear] = useState<ReadonlySet<number>>(() => nearMembers(walker, new Set()));
  const clock = useMemo(() => ({ t: 0 }), []);
  useFrame((_, delta) => {
    clock.t += delta;
    if (clock.t < 0.5) return;
    clock.t = 0;
    const next = nearMembers(walker, near);
    if (next.size !== near.size) setNear(next);
  });
  if (!st) return null;
  return (
    <>
      {st.npcs.map((npc, i) =>
        npc.kind === "crew" && npc.characterId && near.has(i) ? (
          <Suspense key={npc.id} fallback={null}>
            <CrewMember index={i} characterId={npc.characterId as CharacterId} registry={registry} castShadow={castShadow} />
          </Suspense>
        ) : null,
      )}
      {st.npcs.map((npc, i) =>
        npc.kind === "recording" && npc.characterId ? (
          <Suspense key={npc.id} fallback={null}>
            <Hologram walker={walker} index={i} characterId={npc.characterId} reducedMotion={reducedMotion} />
          </Suspense>
        ) : null,
      )}
      {st.npcs.map((npc, i) => (npc.kind === "prop" && npc.use ? <Workbench key={npc.id} walker={walker} index={i} castShadow={castShadow} /> : null))}
      {st.npcs.map((npc, i) =>
        npc.kind === "prop" && npc.id === STAFF_PICKUP ? (
          <StaffPickup key={npc.id} walker={walker} index={i} castShadow={castShadow} reducedMotion={reducedMotion} />
        ) : null,
      )}
      <CrewFrame walker={walker} story={story} registry={registry} settings={settings} reducedMotion={reducedMotion} />
    </>
  );
}

/** The crew members within LOAD_RADIUS of one of their spots (and the ones already loading). */
function nearMembers(walker: OpenWalker, already: ReadonlySet<number>): Set<number> {
  const out = new Set(already);
  const st = walker.chapter.story;
  if (!st) return out;
  const x = walker.curr.x;
  const z = walker.curr.z;
  st.npcs.forEach((npc, i) => {
    if (npc.kind !== "crew" || out.has(i)) return;
    if (npc.spots.some((s) => Math.hypot(s.x * MM - x, s.z * MM - z) < LOAD_RADIUS)) out.add(i);
  });
  return out;
}

/** One crew member's body: its model on a lit standard material (as the hero's), on the idle. */
function CrewMember({ index, characterId, registry, castShadow }: { index: number; characterId: CharacterId; registry: Registry; castShadow: boolean }) {
  const { scene, animations } = useGLTF(YETI_URL, false);
  const template = useMemo(() => characterTemplate(scene, animations), [scene, animations]);
  const parent = useThree((s) => s.scene);
  useEffect(() => {
    const body = new SkinnedBody(yetiScene(scene, characterId), template, index + 1, castShadow);
    // The idle held on its calm opening frame (the breath is the poser's).
    body.setPose("idle", 0, 0);
    const group = new Group();
    group.name = `open-crew-${characterId}`;
    group.visible = false;
    restWhenHidden(group);
    group.add(body.root);
    parent.add(group);
    const head = body.modelRoot.getObjectByName("Head") ?? null;
    const view: CrewView = {
      index,
      group,
      body,
      facing: Number.NaN,
      head,
      headWeight: 0,
      poser: new HeroPoser(body.modelRoot),
      pose: { breath: 1, hands: "none", left: new Vector3(), right: new Vector3(), tuck: 0, hang: 0, still: false },
      frame: index,
      debt: 0,
    };
    registry.set(index, view);
    return () => {
      registry.delete(index);
      group.removeFromParent();
      body.dispose();
    };
  }, [scene, template, index, characterId, castShadow, parent, registry]);
  return null;
}

/** Tashi's recording: a hologram-style screen (his portrait, a coral edge, scanlines) on a slim post at his spot. */
function Hologram({ walker, index, characterId, reducedMotion }: { walker: OpenWalker; index: number; characterId: string; reducedMotion: boolean }) {
  const portrait = useTexture(getCharacter(characterId as CharacterId).badgeUrl);
  const parts = useMemo(() => {
    portrait.colorSpace = SRGBColorSpace;
    const group = new Group();
    group.name = "open-crew-hologram";
    const screenMat = glow(new MeshBasicMaterial({ name: "hologram-screen", map: portrait, color: new Color("#ffdad6"), transparent: true, opacity: 0.82, depthWrite: false, side: DoubleSide, toneMapped: false }));
    const screen = new Mesh(new PlaneGeometry(1.25, 1.25), screenMat);
    screen.position.y = 2.15;
    const lines = scanlineTexture();
    const linesMat = glow(new MeshBasicMaterial({ name: "hologram-lines", map: lines, color: new Color("#ff6c5c"), transparent: true, opacity: 0.32, depthWrite: false, side: DoubleSide, toneMapped: false }));
    const scan = new Mesh(new PlaneGeometry(1.45, 1.45), linesMat);
    scan.position.set(0, 2.15, 0.01);
    // The frame and the post: one coral-lit draw.
    const frameGeo = mergeGeometries([edge(1.5, 0.05, 0, 2.875), edge(1.5, 0.05, 0, 1.425), edge(0.05, 1.5, -0.725, 2.15), edge(0.05, 1.5, 0.725, 2.15), edge(0.06, 1.4, 0, 0.7)]);
    const frameMat = lamp(new MeshBasicMaterial({ name: "hologram-frame", color: new Color("#ff6c5c"), toneMapped: false }));
    const frame = new Mesh(frameGeo ?? new BoxGeometry(0.1, 0.1, 0.1), frameMat);
    group.add(frame, screen, scan);
    return { group, screenMat, linesMat, lines, frame };
  }, [portrait]);
  const parent = useThree((s) => s.scene);
  useEffect(() => {
    parent.add(parts.group);
    return () => {
      parts.group.removeFromParent();
      parts.group.traverse((o) => {
        const m = o as Mesh;
        if (m.isMesh) m.geometry.dispose();
      });
      parts.screenMat.dispose();
      parts.linesMat.dispose();
      (parts.frame.material as Material).dispose();
      parts.lines.dispose();
    };
  }, [parent, parts]);
  const clock = useMemo(() => ({ t: 0 }), []);
  useFrame((_, delta) => {
    const s = walker.state.story.npcs[index];
    const g = parts.group;
    if (!s || s.spot < 0) {
      g.visible = false;
      return;
    }
    g.visible = true;
    clock.t += delta;
    g.position.set(s.x * MM, s.y * MM, s.z * MM);
    // A hologram turns to whoever is watching.
    const want = Math.atan2(walker.curr.x - s.x * MM, walker.curr.z - s.z * MM);
    g.rotation.y = reducedMotion ? want : dampAngle(g.rotation.y, want, 3, Math.min(0.1, delta));
    const playing = walker.state.dialogue?.npc === index;
    const flicker = reducedMotion ? 1 : 0.9 + Math.sin(clock.t * 23) * 0.05 + Math.sin(clock.t * 3.1) * 0.05;
    parts.screenMat.opacity = (playing ? 1 : 0.72) * flicker;
    parts.linesMat.opacity = playing ? 0.4 : 0.28;
    if (!reducedMotion) parts.lines.offset.y = (clock.t * 0.35) % 1;
  });
  return null;
}

/** A thin box (w x h, 4 cm deep) at (x, y) in the screen's plane. */
function edge(w: number, h: number, x: number, y: number): BufferGeometry {
  const g = new BoxGeometry(w, h, 0.04);
  g.translate(x, y, 0);
  return g;
}

/** Horizontal scanlines (a small repeating texture). */
function scanlineTexture(): DataTexture {
  const c = document.createElement("canvas");
  c.width = 4;
  c.height = 32;
  const ctx = c.getContext("2d", PAINT_2D);
  if (ctx) {
    ctx.fillStyle = "#000";
    ctx.fillRect(0, 0, 4, 32);
    ctx.fillStyle = "#fff";
    for (let y = 0; y < 32; y += 4) ctx.fillRect(0, y, 4, 1.5);
  }
  const t = paintedTexture(c);
  t.wrapS = RepeatWrapping;
  t.wrapT = RepeatWrapping;
  t.repeat.set(1, 6);
  return t;
}

/** The safehouse's workbench: a bench, its vice and a tool board, one draw at its talk point's spot. */
function Workbench({ walker, index, castShadow }: { walker: OpenWalker; index: number; castShadow: boolean }) {
  const parent = useThree((s) => s.scene);
  const mesh = useMemo(() => {
    const box = (w: number, h: number, d: number, x: number, y: number, z: number) => {
      const g = new BoxGeometry(w, h, d);
      g.translate(x, y, z);
      return g;
    };
    const geo = mergeGeometries([
      box(1.7, 0.09, 0.75, 0, 0.92, 0),
      box(0.09, 0.88, 0.65, -0.75, 0.44, 0),
      box(0.09, 0.88, 0.65, 0.75, 0.44, 0),
      box(1.5, 0.06, 0.55, 0, 0.3, 0),
      box(1.7, 0.75, 0.05, 0, 1.38, -0.36),
      box(0.22, 0.16, 0.2, 0.55, 1.04, 0.1),
      box(0.5, 0.05, 0.05, -0.35, 1.5, -0.32),
      box(0.05, 0.4, 0.05, 0.1, 1.35, -0.32),
    ]);
    const m = new Mesh(geo ?? new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ name: "open-workbench", color: new Color("#a76437"), roughness: 0.8, metalness: 0.1 }));
    m.name = "open-workbench";
    m.castShadow = castShadow;
    m.receiveShadow = castShadow;
    return m;
  }, [castShadow]);
  useEffect(() => {
    const s = walker.state.story.npcs[index];
    if (s) {
      mesh.position.set(s.x * MM, s.y * MM, s.z * MM);
      // The bench stands just behind its talk point, its front the way the point faces (to you as you use it).
      mesh.rotation.y = facingOf(s.yaw);
      mesh.translateZ(-0.45);
    }
    parent.add(mesh);
    return () => {
      mesh.removeFromParent();
      mesh.geometry.dispose();
      (mesh.material as Material).dispose();
    };
  }, [parent, mesh, walker, index]);
  return null;
}

/** The staff lying at the pod: the hero's staff at his scale (OpenHero), this far in front of the talk point toward the hatch (m), its near end propped this high. */
const PICKUP_SCALE = 0.6;
const PICKUP_AHEAD = 0.55;
const PICKUP_PROP = 0.32;
/** The glint: its size steady and at its flash (m), a flash every GLINT_EVERY s lasting GLINT_FLASH s. */
const GLINT_SIZE = 0.4;
const GLINT_PEAK = 0.85;
const GLINT_EVERY = 2.2;
const GLINT_FLASH = 0.55;

/**
 * Chapter 1's staff where it thawed out, until you take it: lying in the ice's opening
 * (its talk point, the way the point faces), the near end propped on the hull, a glint over
 * its raised light. Hidden the moment it's yours (the talk point goes with it).
 */
function StaffPickup({ walker, index, castShadow, reducedMotion }: { walker: OpenWalker; index: number; castShadow: boolean; reducedMotion: boolean }) {
  const parent = useThree((s) => s.scene);
  const parts = useMemo(() => {
    const group = new Group();
    group.name = "open-staff-pickup";
    const staff = new Group();
    addStaffParts(staff);
    paintStaff(staff, "");
    staff.traverse((o) => {
      const m = o as Mesh;
      if (m.isMesh) m.castShadow = castShadow;
    });
    // Its shaft (local y) laid along the sill (x), one end up on the hull.
    const half = 1.3 * 1.14 * PICKUP_SCALE;
    const tilt = Math.asin(Math.min(1, PICKUP_PROP / (2 * half)));
    staff.scale.setScalar(PICKUP_SCALE);
    staff.rotation.set(0, 0, Math.PI / 2 - tilt);
    staff.position.set(0, 0.08 + PICKUP_PROP / 2, PICKUP_AHEAD);
    group.add(staff);
    const glintMap = glintTexture();
    const glintMat = glow(new SpriteMaterial({ name: "open-staff-glint", map: glintMap, color: new Color("#d6dded"), transparent: true, depthWrite: false, toneMapped: false }));
    const glint = new Sprite(glintMat);
    glint.name = "open-staff-glint";
    glint.renderOrder = 3;
    // Over the raised end's light (the shaft's +y end, turned by the tilt to -x and up).
    glint.position.set(-Math.cos(tilt) * half, 0.08 + PICKUP_PROP + 0.06, PICKUP_AHEAD);
    group.add(glint);
    return { group, staff, glint, glintMat, glintMap };
  }, [castShadow]);
  useEffect(() => {
    parent.add(parts.group);
    return () => {
      parts.group.removeFromParent();
      disposeObject(parts.staff);
      parts.glintMat.dispose();
      parts.glintMap.dispose();
    };
  }, [parent, parts]);
  const clock = useMemo(() => ({ t: 0 }), []);
  useFrame((_, delta) => {
    const s = walker.state.story.npcs[index];
    const g = parts.group;
    if (!s || s.spot < 0 || hasStaff(walker.chapter.id, walker.state.flags)) {
      g.visible = false;
      return;
    }
    g.visible = true;
    g.position.set(s.x * MM, s.y * MM, s.z * MM);
    g.rotation.y = facingOf(s.yaw);
    if (reducedMotion) {
      parts.glint.scale.setScalar(GLINT_SIZE * 1.4);
      parts.glintMat.opacity = 0.75;
      parts.glintMat.rotation = 0;
      return;
    }
    clock.t += Math.min(0.1, delta);
    // A steady sparkle, and every GLINT_EVERY s a flash that swells, turns and fades.
    const since = clock.t % GLINT_EVERY;
    const f = since < GLINT_FLASH ? Math.sin((since / GLINT_FLASH) * Math.PI) : 0;
    const shimmer = 0.85 + 0.15 * Math.sin(clock.t * 7.3);
    parts.glint.scale.setScalar(GLINT_SIZE * shimmer + (GLINT_PEAK - GLINT_SIZE) * f);
    parts.glintMat.opacity = 0.55 + 0.45 * f;
    parts.glintMat.rotation = f * 0.9;
  });
  return null;
}

/** A glint: a four-point star with a soft core (painted once, kept as pixels). */
function glintTexture(): DataTexture {
  const size = 64;
  const c = document.createElement("canvas");
  c.width = size;
  c.height = size;
  const ctx = c.getContext("2d", PAINT_2D);
  if (ctx) {
    const h = size / 2;
    const core = ctx.createRadialGradient(h, h, 0, h, h, h);
    core.addColorStop(0, "rgba(255,255,255,1)");
    core.addColorStop(0.18, "rgba(255,255,255,0.7)");
    core.addColorStop(0.5, "rgba(255,255,255,0.12)");
    core.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = core;
    ctx.fillRect(0, 0, size, size);
    // The rays: thin diamonds, long across and up, short on the diagonals.
    ctx.fillStyle = "rgba(255,255,255,0.95)";
    for (const [len, wide, turn] of [
      [h, 2.4, 0],
      [h * 0.55, 1.6, Math.PI / 4],
    ] as const) {
      for (let k = 0; k < 2; k += 1) {
        ctx.save();
        ctx.translate(h, h);
        ctx.rotate(turn + (k * Math.PI) / 2);
        ctx.beginPath();
        ctx.moveTo(-len, 0);
        ctx.lineTo(0, -wide);
        ctx.lineTo(len, 0);
        ctx.lineTo(0, wide);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
  }
  return paintedTexture(c);
}

/** The crew's poses, and the overlay's nodes, every frame. */
function CrewFrame({ walker, story, registry, settings, reducedMotion }: { walker: OpenWalker; story: StoryRuntime; registry: Registry; settings: OpenSettings; reducedMotion: boolean }) {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const size = useThree((s) => s.size);
  const work = useMemo(
    () => ({
      frustum: new Frustum(),
      matrix: new Matrix4(),
      sphere: new Sphere(new Vector3(), BODY_RADIUS),
      v: new Vector3(),
      q: new Quaternion(),
      qp: new Quaternion(),
      qi: new Quaternion(),
      up: new Vector3(0, 1, 0),
      axis: new Vector3(1, 0, 0),
      q2: new Quaternion(),
      order: [] as { view: CrewView; d: number }[],
      slow: SLOW_READ,
      target: null as (campaign.ObjectiveTarget & { objective: string; quest: string }) | null,
      fresh: new Set<number>(),
      lit: [] as { k: number; x: number; z: number }[],
      place: { x: 0, y: 0, onScreen: false, angle: 0 } as MarkerPlace,
      distanceText: "",
      ticks: null as HTMLElement[] | null,
      compassNode: null as HTMLElement | null,
      objectiveNode: null as HTMLElement | null,
      beaconNodes: [] as HTMLElement[],
      compassWidth: 0,
    }),
    [],
  );
  const sc = useMemo(() => campaign.storyCtxOf(walker.chapter), [walker]);

  // The bodies: placed, turned, posed (after the sim and with the hero, before the camera).
  useFrame((_, delta) => {
    const dt = Math.min(0.1, Math.max(0, delta));
    const state = walker.state;
    const talking = state.dialogue?.npc ?? -1;
    // You as drawn (a conversation up close draws you back a little: walker.talkGap).
    const px = walker.curr.x + walker.talkGap.x;
    const py = walker.curr.y + walker.talkGap.y;
    const pz = walker.curr.z + walker.talkGap.z;
    const cam = camera.position;
    work.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    work.frustum.setFromProjectionMatrix(work.matrix);
    const far = VIEW_DISTANCE[settings.tier];
    work.order.length = 0;
    for (const view of registry.values()) {
      const s = state.story.npcs[view.index];
      if (!s || s.spot < 0) {
        view.group.visible = false;
        continue;
      }
      const x = s.x * MM;
      const y = s.y * MM;
      const z = s.z * MM;
      const d = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
      work.sphere.center.set(x, y + 1.1, z);
      if (d > far || !work.frustum.intersectsSphere(work.sphere)) {
        view.group.visible = false;
        continue;
      }
      work.order.push({ view, d });
    }
    work.order.sort((a, b) => a.d - b.d);
    let calls = 0;
    let skinned = 0;
    work.order.forEach(({ view, d }, k) => {
      const show = k < CREW_SKINNED_MAX;
      view.group.visible = show;
      if (!show) return;
      skinned += 1;
      calls += 1;
      const s = state.story.npcs[view.index]!;
      const x = s.x * MM;
      const y = s.y * MM;
      const z = s.z * MM;
      view.group.position.set(x, y, z);
      const toYou = Math.atan2(px - x, pz - z);
      const close = Math.hypot(px - x, pz - z) < FACE_RADIUS && Math.abs(py - y) < 3;
      const want = view.index === talking ? facingOf(s.yaw) : close ? toYou : facingOf(s.yaw);
      view.facing = Number.isNaN(view.facing) || reducedMotion ? want : dampAngle(view.facing, want, FACE_RATE, dt);
      view.group.rotation.y = view.facing;
      view.group.updateMatrixWorld();
      // The mixer: every frame near, every other frame further, every third far; the breath over it.
      view.debt = Math.min(MAX_MIXER_DEBT, view.debt + dt);
      view.frame += 1;
      const every = d < MIXER_NEAR ? 1 : d < MIXER_MID ? 2 : 3;
      view.poser.restore();
      if (view.frame % every === 0) {
        view.body.update(view.debt);
        view.debt = 0;
      }
      view.pose.still = reducedMotion;
      view.poser.apply(dt, view.group, view.pose);
      // The head follows you while you talk, or stand right by them.
      const look = view.index === talking || (close && Math.hypot(px - x, pz - z) < 3.5) ? 1 : 0;
      view.headWeight += (look - view.headWeight) * (reducedMotion ? 1 : 1 - Math.exp(-5 * dt));
      if (view.head && view.headWeight > 0.01) {
        const turn = Math.max(-HEAD_TURN, Math.min(HEAD_TURN, wrapAngle(toYou - view.facing))) * view.headWeight;
        const parentBone = view.head.parent;
        if (parentBone) {
          parentBone.updateWorldMatrix(true, false);
          parentBone.getWorldQuaternion(work.qp);
          work.q.setFromAxisAngle(work.up, turn);
          // Up or down to your face too (you on the steps, a crate, the pier below): about the
          // head's own left-right axis once it has turned, at most HEAD_PITCH.
          view.head.getWorldPosition(work.v);
          const look = view.facing + turn;
          const flat = Math.max(0.5, Math.hypot(px - work.v.x, pz - work.v.z));
          const pitch = Math.max(-HEAD_PITCH, Math.min(HEAD_PITCH, Math.atan2(py + YOUR_FACE - work.v.y, flat))) * view.headWeight;
          work.axis.set(Math.cos(look), 0, -Math.sin(look));
          work.q2.setFromAxisAngle(work.axis, -pitch);
          work.q.premultiply(work.q2);
          // local' = P^-1 q P local
          work.qi.copy(work.qp).invert().multiply(work.q).multiply(work.qp);
          view.head.quaternion.premultiply(work.qi);
        }
      }
    });
    story.crew.drawCalls = calls;
    story.crew.skinned = skinned;
  }, BODY_PRIORITY);

  // The overlay: the tags, the world marker and the compass, from this frame's camera.
  useFrame((_, delta) => {
    const state = walker.state;
    const hidden = state.dialogue !== null || story.endingAt >= 0 || walker.paused;
    const st = walker.chapter.story;
    work.slow += delta;
    if (work.slow >= SLOW_READ && st && sc) {
      work.slow = 0;
      work.target = campaign.compassTarget(sc, state);
      work.fresh.clear();
      st.npcs.forEach((_, i) => {
        if (hasNewToSay(st, state, i)) work.fresh.add(i);
      });
      work.lit.length = 0;
      walker.chapter.objects.beacons.forEach((b, k) => {
        if (state.props.used[b.interactable] === 1) work.lit.push({ k, x: b.at.x * MM, z: b.at.z * MM });
      });
    }
    const w = size.width;
    const h = size.height;
    const px = walker.curr.x;
    const pz = walker.curr.z;
    // The tags.
    if (st) {
      for (const [i, node] of story.tags) {
        const s = state.story.npcs[i];
        const npc = st.npcs[i];
        if (!s || !npc || s.spot < 0 || hidden) {
          if (node.dataset.on !== "false") node.dataset.on = "false";
          continue;
        }
        const x = s.x * MM;
        const y = s.y * MM + TAG_HEIGHT[npc.kind];
        const z = s.z * MM;
        const d = Math.hypot(x - px, z - pz);
        const fresh = work.fresh.has(i);
        const shown = d <= NAME_RANGE || (fresh && d <= MARKER_RANGE);
        work.v.set(x, y, z).project(camera);
        const onScreen = shown && work.v.z < 1 && Math.abs(work.v.x) < 1.05 && Math.abs(work.v.y) < 1.05;
        if (!onScreen) {
          if (node.dataset.on !== "false") node.dataset.on = "false";
          continue;
        }
        node.style.transform = `translate3d(${(((work.v.x + 1) / 2) * w).toFixed(1)}px, ${(((1 - work.v.y) / 2) * h).toFixed(1)}px, 0)`;
        if (node.dataset.on !== "true") node.dataset.on = "true";
        const near = String(d <= NAME_RANGE);
        if (node.dataset.near !== near) node.dataset.near = near;
        const isNew = String(fresh);
        if (node.dataset.new !== isNew) node.dataset.new = isNew;
      }
    }
    // The world marker.
    const marker = story.marker.current;
    const t = work.target;
    if (marker) {
      if (!t || hidden) {
        if (marker.dataset.on !== "false") marker.dataset.on = "false";
      } else {
        const tx = t.x * MM;
        const ty = t.y * MM + MARKER_LIFT;
        const tz = t.z * MM;
        const d = Math.hypot(tx - px, tz - pz, (ty - MARKER_LIFT - walker.curr.y) * 0.5);
        work.v.set(tx, ty, tz).applyMatrix4(camera.matrixWorldInverse);
        const behind = work.v.z > 0;
        work.v.set(tx, ty, tz).project(camera);
        const insets = story.touch ? MARKER_INSETS_TOUCH : h < 480 ? MARKER_INSETS_SHORT : MARKER_INSETS_DESKTOP;
        const p = placeMarker(work.v.x, work.v.y, behind, w, h, insets, work.place);
        const opacity = p.onScreen ? markerOpacity(d) : 1;
        marker.style.transform = `translate3d(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px, 0)`;
        marker.style.opacity = opacity.toFixed(2);
        if (marker.dataset.on !== "true") marker.dataset.on = "true";
        const edgeOn = String(!p.onScreen);
        if (marker.dataset.edge !== edgeOn) marker.dataset.edge = edgeOn;
        const arrow = marker.firstElementChild as HTMLElement | null;
        if (arrow && !p.onScreen) arrow.style.transform = `rotate(${p.angle.toFixed(3)}rad)`;
        const text = formatDistance(d);
        if (text !== work.distanceText) {
          work.distanceText = text;
          const label = marker.querySelector<HTMLElement>("[data-distance]");
          if (label) label.textContent = text;
        }
      }
    }
    // The compass: the headings, the objective and the lit beacons along the strip.
    const compass = story.compass.current;
    if (compass) {
      if (compass !== work.compassNode) {
        work.compassNode = compass;
        work.ticks = [...compass.querySelectorAll<HTMLElement>("[data-tick]")];
        work.objectiveNode = compass.querySelector<HTMLElement>("[data-objective]");
        work.beaconNodes = [...compass.querySelectorAll<HTMLElement>("[data-beacon]")];
        work.compassWidth = compass.clientWidth;
      }
      if (work.compassWidth === 0) work.compassWidth = compass.clientWidth;
      const half = work.compassWidth / 2;
      // The view's heading: where the camera looks.
      camera.getWorldDirection(work.v);
      const view = compassDegrees(Math.atan2(work.v.x, work.v.z));
      work.ticks?.forEach((node, k) => {
        const at = stripPosition(COMPASS_TICKS[k]!.degrees, view, COMPASS_SPAN);
        if (at === null) {
          if (node.dataset.on !== "false") node.dataset.on = "false";
          return;
        }
        if (node.dataset.on !== "true") node.dataset.on = "true";
        node.style.transform = `translate3d(${(at * half).toFixed(1)}px, 0, 0)`;
      });
      const obj = work.objectiveNode;
      if (obj) {
        if (!t) {
          if (obj.dataset.on !== "false") obj.dataset.on = "false";
        } else {
          const place = stripPlace(bearingDegrees(px, pz, t.x * MM, t.z * MM), view, COMPASS_SPAN);
          // Kept inside the strip's faded ends, so a target behind you still shows which way to turn.
          const x = Math.max(-OBJECTIVE_END, Math.min(OBJECTIVE_END, place.at)) * half;
          obj.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0)`;
          if (obj.dataset.on !== "true") obj.dataset.on = "true";
          const past = String(place.past);
          if (obj.dataset.past !== past) obj.dataset.past = past;
        }
      }
      work.beaconNodes.forEach((node) => {
        const k = Number(node.dataset.beacon);
        const b = work.lit.find((l) => l.k === k);
        const at = b ? stripPosition(bearingDegrees(px, pz, b.x, b.z), view, COMPASS_SPAN) : null;
        if (at === null) {
          if (node.dataset.on !== "false") node.dataset.on = "false";
          return;
        }
        if (node.dataset.on !== "true") node.dataset.on = "true";
        node.style.transform = `translate3d(${(at * half).toFixed(1)}px, 0, 0)`;
      });
    }
  }, OVERLAY_PRIORITY);
  // The compass's width again when the view resizes.
  useEffect(() => {
    work.compassWidth = 0;
  }, [size.width, size.height, work]);
  return null;
}
