/**
 * Team identity and status drawn around each character, without relying on colour alone:
 * - a ring decal under the feet (team 0 solid, team 1 dashed; a notch shows the heading),
 * - an overhead portrait badge: the character's HUD portrait in a glossy team-coloured
 *   frame with a pointer at the head (your crew a rounded square, the rival a circle);
 *   badges that would cover each other on screen slide apart into a row,
 * - a shimmer shell while the agent can't be pulsed (spawn protection, recovery),
 * - a count badge beside the carried fuel row, which stacks above the portrait badge,
 * - a "you" marker under the character you drive, a thin bright ring just
 *   outside its team ring with a chevron pointing where it aims (a slow breathe, still
 *   under reduced motion).
 *
 * Rings are instanced per team (2 draw calls for all six). The six portrait badges are
 * sprites cut from one canvas atlas (one texture upload; the portraits decode once per
 * page). Shells and count badges only draw while visible. Nothing allocates per frame.
 */
import { lamp } from "../scene/light";
import {
  CapsuleGeometry,
  Color,
  DoubleSide,
  DynamicDrawUsage,
  Group,
  InstancedMesh,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  ShaderMaterial,
  Sprite,
  SpriteMaterial,
  Vector3,
  type BufferGeometry,
  type Texture,
} from "three";
import type { TeamId } from "../contracts";
import { FUEL_COLOR, TEAM_COLORS } from "../world/palette";
import type { ActorController, FrameContext } from "./actor-controller";
import { badgeFade, badgeWorldSize, carryBadgeOffset, damp, spreadBadges } from "./anim-logic";
import {
  PORTRAIT_ATLAS_COLUMNS,
  PORTRAIT_ATLAS_ROWS,
  PORTRAIT_TIP_V,
  badgeTexture,
  drawPortraitBadge,
  loadPortrait,
  portraitAtlas,
  ringTexture,
} from "./textures";
import {
  BADGE_SIZE,
  CARRY_ROW_GAP,
  CARRY_ROW_SPACING,
  PORTRAIT_FADE_FAR,
  PORTRAIT_FADE_NEAR,
  PORTRAIT_GAP,
  PORTRAIT_MAX_PX,
  PORTRAIT_MIN_PX,
  PORTRAIT_SIZE,
  RING_LIFT,
  RING_RADIUS,
} from "./tuning";
import { glow } from "../scene/glow";

const TEAMS: readonly TeamId[] = [0, 1];
const MAX_BADGE = 3;
const ACTORS = 6;
/** The count badge's centre above the carried row's base (the cells are about 0.65 m tall). */
const COUNT_BADGE_LIFT = 0.4;
const SHELL_RADIUS = 0.72;
/** Furthest a crowded portrait badge slides sideways, as a fraction of its width. */
const BADGE_MAX_SHIFT = 1;
/** How fast badges slide into and out of a row (1/s). */
const BADGE_SPREAD_RATE = 10;
const SHELL_LENGTH = 1.3;
/** The "you" marker: plane half-size (m); the ring and chevron are drawn inside it (MARKER_FRAGMENT). */
const MARKER_SIZE = 1.6;
/** Its colour: the team colour this far toward white. */
const MARKER_WHITEN = 0.55;

const MARKER_VERTEX = /* glsl */ `
  varying vec2 vP;
  void main() {
    // The plane lies flat (rotated onto XZ): local x and z, scaled to -1..1, +z toward the aim.
    vP = vec2(position.x, position.z) / ${MARKER_SIZE.toFixed(2)};
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const MARKER_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uMotion;
  uniform float uOpacity;
  varying vec2 vP;
  float segment(vec2 p, vec2 a, vec2 b) {
    vec2 pa = p - a;
    vec2 ba = b - a;
    float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
    return length(pa - ba * h);
  }
  void main() {
    float aa = 0.02;
    float d = length(vP);
    // Ring: about 1.25-1.36 m, just outside the 1.05 m team ring.
    float ring = smoothstep(0.78 - aa, 0.78 + aa, d) * (1.0 - smoothstep(0.85 - aa, 0.85 + aa, d));
    // Chevron in front, pointing along +z (the aim).
    vec2 tip = vec2(0.0, 0.99);
    float c = min(segment(vP, tip, vec2(-0.15, 0.87)), segment(vP, tip, vec2(0.15, 0.87)));
    float chevron = 1.0 - smoothstep(0.03 - aa, 0.03 + aa, c);
    float breathe = 0.82 + 0.18 * sin(uTime * 3.0) * uMotion;
    float a = max(ring * 0.75, chevron) * breathe * uOpacity;
    if (a < 0.004) discard;
    gl_FragColor = vec4(uColor, a);
    #include <colorspace_fragment>
  }
`;

const SHELL_VERTEX = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vHeight;
  void main() {
    vec4 world = modelMatrix * vec4(position, 1.0);
    vHeight = world.y;
    vec4 mv = viewMatrix * world;
    vNormal = normalize(normalMatrix * normal);
    vView = normalize(-mv.xyz);
    gl_Position = projectionMatrix * mv;
  }
`;

const SHELL_FRAGMENT = /* glsl */ `
  uniform vec3 uColor;
  uniform float uTime;
  uniform float uMotion;
  varying vec3 vNormal;
  varying vec3 vView;
  varying float vHeight;
  void main() {
    float rim = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 2.2);
    float bands = 0.5 + 0.5 * sin(vHeight * 9.0 - uTime * 7.0 * uMotion);
    float pulse = 0.8 + 0.2 * sin(uTime * 10.0 * uMotion);
    float alpha = clamp((rim * 0.9 + rim * bands * 0.4 + 0.05) * pulse, 0.0, 1.0);
    gl_FragColor = vec4(uColor, alpha);
    #include <colorspace_fragment>
  }
`;

/** Badges lifted by this share of a lamp's light, so the film curve leaves their white white. */
const BADGE_LIFT = 0.3;

export class TeamOverlays {
  readonly root = new Group();
  private readonly rings: InstancedMesh[] = [];
  private readonly shells: Mesh[] = [];
  private readonly badges: Sprite[] = [];
  private readonly portraits: Sprite[] = [];
  private readonly portraitMaterials: SpriteMaterial[] = [];
  private readonly atlas = portraitAtlas();
  /** Per-badge views of the atlas (one cell each); they share its image, so it uploads once. */
  private readonly cells: Texture[] = [];
  private portraitUrls: (string | null)[] = [];
  /** Bumped by every setPortraits and by dispose, so a late portrait never draws into a stale atlas. */
  private portraitGeneration = 0;
  private readonly geometries: BufferGeometry[] = [];
  private readonly materials: (MeshBasicMaterial | ShaderMaterial | SpriteMaterial)[] = [];
  private readonly textures: Texture[] = [];
  private readonly badgeMaterials: SpriteMaterial[] = [];
  private readonly dummy = new Object3D();
  private readonly tip = new Vector3();
  /* Per-badge scratch for the declutter (screen px unless noted). */
  private readonly badgeX = new Float32Array(ACTORS);
  private readonly badgeY = new Float32Array(ACTORS);
  private readonly badgePx = new Float32Array(ACTORS);
  private readonly badgeTarget = new Float32Array(ACTORS);
  private readonly badgeShift = new Float32Array(ACTORS);
  private readonly badgeAlpha = new Float32Array(ACTORS);
  /** World size (m) and camera distance (m). */
  private readonly badgeSize = new Float32Array(ACTORS);
  private readonly badgeDistance = new Float32Array(ACTORS);
  private readonly uniforms = { time: { value: 0 }, motion: { value: 1 } };
  private readonly marker: Mesh;
  private readonly markerColor = { value: new Color() };
  private readonly markerOpacity = { value: 0 };
  private readonly markerTeamColors = TEAMS.map((team) => new Color(TEAM_COLORS[team]).lerp(new Color("#ffffff"), MARKER_WHITEN));

  constructor() {
    this.root.name = "actor-overlays";

    const ringGeometry = new PlaneGeometry(RING_RADIUS * 2, RING_RADIUS * 2);
    ringGeometry.rotateX(-Math.PI / 2);
    const shellGeometry = new CapsuleGeometry(SHELL_RADIUS, SHELL_LENGTH, 4, 16);
    shellGeometry.translate(0, SHELL_LENGTH / 2 + SHELL_RADIUS - 0.12, 0);
    this.geometries.push(ringGeometry, shellGeometry);

    for (const team of TEAMS) {
      const color = TEAM_COLORS[team];
      const texture = ringTexture(team);
      this.textures.push(texture);
      const ringMaterial = lamp(new MeshBasicMaterial({
        map: texture,
        color,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
        toneMapped: false,
      }), 0.35);
      const ring = new InstancedMesh(ringGeometry, ringMaterial, 3);
      ring.name = `team-ring-${team}`;
      ring.instanceMatrix.setUsage(DynamicDrawUsage);
      ring.frustumCulled = false;
      ring.renderOrder = -1;
      this.rings.push(ring);

      const shellMaterial = glow(new ShaderMaterial({
        uniforms: { uColor: { value: new Color(color) }, uTime: this.uniforms.time, uMotion: this.uniforms.motion },
        vertexShader: SHELL_VERTEX,
        fragmentShader: SHELL_FRAGMENT,
        transparent: true,
        depthWrite: false,
                side: DoubleSide,
      }));
      this.materials.push(ringMaterial, shellMaterial);
      for (let slot = 0; slot < 3; slot += 1) {
        const shell = new Mesh(shellGeometry, shellMaterial);
        shell.name = `shield-${team}-${slot}`;
        shell.visible = false;
        shell.frustumCulled = false;
        shell.renderOrder = 2;
        this.shells.push(shell);
      }
      this.root.add(ring);
    }
    for (const shell of this.shells) this.root.add(shell);

    const markerGeometry = new PlaneGeometry(MARKER_SIZE * 2, MARKER_SIZE * 2);
    markerGeometry.rotateX(-Math.PI / 2);
    const markerMaterial = glow(new ShaderMaterial({
      uniforms: { uColor: this.markerColor, uTime: this.uniforms.time, uMotion: this.uniforms.motion, uOpacity: this.markerOpacity },
      vertexShader: MARKER_VERTEX,
      fragmentShader: MARKER_FRAGMENT,
      transparent: true,
      depthWrite: false,
            polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }));
    this.geometries.push(markerGeometry);
    this.materials.push(markerMaterial);
    this.marker = new Mesh(markerGeometry, markerMaterial);
    this.marker.name = "controlled-marker";
    this.marker.visible = false;
    this.marker.frustumCulled = false;
    this.marker.renderOrder = -1;
    this.root.add(this.marker);

    for (let count = 1; count <= MAX_BADGE; count += 1) {
      const texture = badgeTexture(count, FUEL_COLOR);
      this.textures.push(texture);
      const material = lamp(new SpriteMaterial({ map: texture, transparent: true, depthWrite: false, toneMapped: false }), BADGE_LIFT);
      this.badgeMaterials.push(material);
      this.materials.push(material);
    }
    this.textures.push(this.atlas.texture);
    for (let i = 0; i < ACTORS; i += 1) {
      const cell = this.atlas.texture.clone();
      cell.repeat.set(1 / PORTRAIT_ATLAS_COLUMNS, 1 / PORTRAIT_ATLAS_ROWS);
      cell.offset.set(
        (i % PORTRAIT_ATLAS_COLUMNS) / PORTRAIT_ATLAS_COLUMNS,
        1 - (Math.floor(i / PORTRAIT_ATLAS_COLUMNS) + 1) / PORTRAIT_ATLAS_ROWS,
      );
      this.cells.push(cell);
      this.textures.push(cell);
      const material = lamp(new SpriteMaterial({ map: cell, transparent: true, depthWrite: false, toneMapped: false, fog: false }), BADGE_LIFT);
      this.portraitMaterials.push(material);
      this.materials.push(material);
      const portrait = new Sprite(material);
      portrait.name = `portrait-badge-${i}`;
      // Pivot on the pointer's tip, so the badge grows upward from above the head.
      portrait.center.set(0.5, PORTRAIT_TIP_V);
      portrait.visible = false;
      portrait.renderOrder = 3;
      this.portraits.push(portrait);
      this.root.add(portrait);
    }
    this.drawPortraits(null);

    for (let i = 0; i < ACTORS; i += 1) {
      const badge = new Sprite(this.badgeMaterials[0]);
      badge.name = `carry-badge-${i}`;
      badge.scale.setScalar(BADGE_SIZE);
      badge.visible = false;
      badge.renderOrder = 3;
      this.badges.push(badge);
      this.root.add(badge);
    }
  }

  /**
   * The portrait for each actor (index = team * 3 + slot; null draws an empty frame).
   * Frames draw at once; the portraits follow in one more upload when they have decoded
   * (usually at once: the HUD cards show the same files).
   */
  setPortraits(urls: readonly (string | null)[]): void {
    if (urls.length === this.portraitUrls.length && urls.every((url, i) => url === this.portraitUrls[i])) return;
    this.portraitUrls = urls.slice(0, ACTORS);
    const generation = ++this.portraitGeneration;
    this.drawPortraits(null);
    void Promise.all(this.portraitUrls.map((url) => (url ? loadPortrait(url) : Promise.resolve(null)))).then((images) => {
      if (generation === this.portraitGeneration) this.drawPortraits(images);
    });
  }

  private drawPortraits(images: readonly (HTMLImageElement | null)[] | null): void {
    const ctx = this.atlas.ctx;
    if (!ctx) return;
    for (let i = 0; i < ACTORS; i += 1) {
      const team: TeamId = i < 3 ? 0 : 1;
      drawPortraitBadge(ctx, i, team, TEAM_COLORS[team], images?.[i] ?? null);
    }
    // Copy the cells into the texture's pixels, then every view needs a new version (the
    // shared pixels still upload only once).
    this.atlas.capture();
    for (const cell of this.cells) cell.needsUpdate = true;
  }

  update(ctx: FrameContext, controllers: readonly ActorController[]): void {
    const dummy = this.dummy;
    this.uniforms.time.value = ctx.time;
    this.uniforms.motion.value = ctx.reducedMotion ? 0 : 1;
    const count = Math.min(ACTORS, controllers.length);

    // Rings, and where each portrait badge would go: held to a readable size on screen,
    // faded out in close-ups, and its tip's spot on screen for the declutter below.
    for (let i = 0; i < count; i += 1) {
      const actor = controllers[i]!;
      const team = actor.team;
      const slot = i % 3;
      const { x, z } = actor.group.position;

      // Ring decal (and its contact shadow), tilted to the ramp slope along the heading. It
      // stays on the floor while the body hops.
      if (actor.ringVisible) {
        dummy.position.set(x, actor.groundY + RING_LIFT, z);
        dummy.rotation.set(-actor.ringSlope, actor.ringYaw, 0, "YXZ");
        dummy.scale.setScalar(Math.min(1, actor.scale));
      } else {
        dummy.scale.setScalar(0);
      }
      dummy.updateMatrix();
      this.rings[team]!.setMatrixAt(slot, dummy.matrix);

      this.badgeAlpha[i] = 0;
      this.badgePx[i] = 0;
      if (!actor.visible) continue;
      const tipY = actor.headY + PORTRAIT_GAP;
      const distance = Math.hypot(ctx.cameraX - x, ctx.cameraY - tipY, ctx.cameraZ - z);
      const size = badgeWorldSize(PORTRAIT_SIZE, distance, ctx.viewScale, PORTRAIT_MIN_PX, PORTRAIT_MAX_PX) * Math.min(1, actor.scale);
      const alpha = badgeFade(distance, PORTRAIT_FADE_NEAR, PORTRAIT_FADE_FAR);
      this.badgeAlpha[i] = alpha;
      this.badgeSize[i] = size;
      this.badgeDistance[i] = distance;
      if (alpha <= 0.01 || !ctx.camera || !(ctx.viewScale > 0) || !(ctx.viewWidth > 0)) continue;
      const tip = this.tip.set(x, tipY, z).project(ctx.camera);
      if (tip.z > 1) continue;
      this.badgeX[i] = ((tip.x + 1) / 2) * ctx.viewWidth;
      this.badgeY[i] = ((1 - tip.y) / 2) * ctx.viewHeight;
      this.badgePx[i] = (size * ctx.viewScale) / distance;
    }

    // The "you" marker under the character you drive, pointing where it aims.
    let driven: ActorController | null = null;
    for (let i = 0; i < count; i += 1) if (controllers[i]!.controlled) driven = controllers[i]!;
    this.marker.visible = !!driven && driven.ringVisible;
    if (driven && this.marker.visible) {
      const { x, z } = driven.group.position;
      this.marker.position.set(x, driven.groundY + RING_LIFT + 0.004, z);
      this.marker.rotation.set(0, driven.aimYaw, 0);
      this.marker.scale.setScalar(Math.min(1, driven.scale));
      this.markerColor.value.copy(this.markerTeamColors[driven.team]!);
      this.markerOpacity.value = 0.9;
    }

    // Crowded badges spread into a row instead of covering each other.
    spreadBadges(this.badgeX, this.badgeY, this.badgePx, count, BADGE_MAX_SHIFT, this.badgeTarget);

    for (let i = 0; i < count; i += 1) {
      const actor = controllers[i]!;
      const { x, y, z } = actor.group.position;

      const target = this.badgePx[i]! > 0 ? this.badgeTarget[i]! : 0;
      this.badgeShift[i] = ctx.dt > 0 ? damp(this.badgeShift[i]!, target, BADGE_SPREAD_RATE, ctx.dt) : target;
      const portrait = this.portraits[i]!;
      const alpha = this.badgeAlpha[i]!;
      if (alpha > 0.01) {
        const size = this.badgeSize[i]!;
        const metres = ctx.viewScale > 0 ? (this.badgeShift[i]! * this.badgeDistance[i]!) / ctx.viewScale : 0;
        const shiftX = ctx.rightX * metres;
        const shiftZ = ctx.rightZ * metres;
        portrait.position.set(x + shiftX, actor.headY + PORTRAIT_GAP, z + shiftZ);
        portrait.scale.set(size, size, 1);
        this.portraitMaterials[i]!.opacity = alpha;
        // The carried row stacks on the badge's top (and settles back onto the head as it fades).
        actor.stackTop = actor.headY + (PORTRAIT_GAP + size * (1 - PORTRAIT_TIP_V)) * alpha;
        actor.stackShiftX = shiftX * alpha;
        actor.stackShiftZ = shiftZ * alpha;
      }
      portrait.visible = alpha > 0.01;

      // Protection shimmer.
      const shell = this.shells[i]!;
      shell.visible = actor.visible && actor.shielded;
      if (shell.visible) {
        shell.position.set(x, y, z);
        shell.scale.setScalar(actor.scale);
      }

      // Carried count badge, just right of the carried row (as seen from the camera). Not on
      // the character you drive: the chase camera sits a few metres behind it, where a
      // world-sized badge fills the view, and the HUD's panel already shows what it carries.
      const badge = this.badges[i]!;
      const carrying = Math.min(MAX_BADGE, actor.carrying);
      badge.visible = actor.visible && carrying > 0 && !actor.controlled;
      if (badge.visible) {
        const offset = carryBadgeOffset(carrying, CARRY_ROW_SPACING);
        badge.position.set(
          x + actor.stackShiftX + ctx.rightX * offset,
          actor.stackTop + CARRY_ROW_GAP + COUNT_BADGE_LIFT,
          z + actor.stackShiftZ + ctx.rightZ * offset,
        );
        badge.material = this.badgeMaterials[carrying - 1]!;
      }
    }
    for (let team = 0; team < this.rings.length; team += 1) {
      this.rings[team]!.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    this.portraitGeneration += 1;
    for (const geometry of this.geometries) geometry.dispose();
    for (const material of this.materials) material.dispose();
    for (const texture of this.textures) texture.dispose();
    for (const mesh of this.rings) mesh.dispose();
    this.root.clear();
  }
}
