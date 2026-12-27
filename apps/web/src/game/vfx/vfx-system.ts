/**
 * Event-driven battle effects, outside React. MatchEvents come in through onEvent (inside
 * the sim step, so only cheap pool writes happen there); update() advances everything once
 * per frame on the loop clock, so effects freeze while the battle is paused.
 *
 * Four draws in total: particles, ground rings, beams and shot tracers. Particle counts
 * scale with the tier's maxParticles; reduced motion swaps bursts and orbits for short
 * in-place glows, holds rings still, keeps tracers still and faint, and drops confetti and
 * the smoke trail.
 *
 * Every `shot` event draws a tracer from the shooter's chest to its target (or the end of
 * its range), in the shooter's team colour and styled by its result: a miss fades quickly, a hit or knockdown flashes on the victim, a shield throws
 * a deflect sparkle. An AI pulse on the driven agent (a hit, knockdown, shield, deflect or
 * Regroup-shield event with a `tracer` and no shot behind it) draws one too.
 */
import { ARENA_LAYOUT, RULES, type PointMilli } from "@lofi/game-core";
import { Color, Group, IcosahedronGeometry, Mesh, MeshStandardMaterial, Vector3, type Object3D } from "three";
import { ACTOR_DISPLAY } from "../actors/display";
import { CHEST_HEIGHT, DISPLAY_HEIGHT } from "../actors/tuning";
import type { AgentRef, BattleEvent, CommandKind, NodeId, OrderEffect, RenderFrame, TeamId, WorldVec3 } from "../contracts";
import { KNOCKED_SECONDS, OUTRO_SECONDS } from "../session";
import { nodeToWorld, simMetresToWorld } from "../world/coords";
import { TEAM_COLORS } from "../world/palette";
import { COMMAND_COLORS, CONFETTI_COLORS, VFX_COLORS } from "./palette";
import { ParticleField, SHAPE } from "./particle-field";
import { ShapeField } from "./shape-field";
import { TracerField } from "./tracer-field";
import {
  LAUNCH_IGNITION_SECONDS,
  TRACER_MUZZLE,
  TRACER_STYLE,
  ballisticVelocity,
  launchHeight,
  scaledCount,
  shotTracerStyle,
  tracerEndpoints,
  type TracerResult,
} from "./vfx-logic";

/**
 * Scene names of the Arena's moving rocket groups (origin at the rocket's base; the
 * Arena moves them during the launch). The exhaust follows whichever it finds first.
 */
const ROCKET_OBJECT_NAMES = [
  ["rocket-rig-0", "rocket-0"],
  ["rocket-rig-1", "rocket-1"],
] as const;
/** The engine nozzle sits just above the rocket's base, between the fins. */
const NOZZLE_LIFT = 0.25;

const RING_POOL = 20;
const BEAM_POOL = 8;
const TRACER_POOL = 12;
const MAX_DT = 0.1;
const COMMAND_PULSE_EVERY = 1.4;
/** Abilities: how often a flier's jet emits, a magnet's field pulses and frozen ice glints, seconds. */
const JET_EVERY = 1 / 40;
const MAGNET_PULSE_EVERY = 0.45;
const ICE_GLINT_EVERY = 0.3;
const OVERTIME_PULSE_EVERY = 2;
const GRAVITY = -9;

const PADS: readonly WorldVec3[] = ARENA_LAYOUT.bases.map((base) => simMetresToWorld(base.pad.x, base.pad.y, base.pad.z));
const ROCKETS: readonly WorldVec3[] = ARENA_LAYOUT.bases.map((base) =>
  simMetresToWorld(base.rocket.x, base.rocket.y, base.rocket.z),
);
const ROCKET_HEIGHT = ARENA_LAYOUT.bases[0].rocket.height;
/** The Arena stands each rocket on a 0.3 m launch plinth (a pad_deposit). */
const ROCKET_PLINTH = 0.3;

type ColorKey = string;

/** The order behind each agent effect (its colour). */
const EFFECT_ORDER: Record<OrderEffect, CommandKind> = {
  banking: "rush",
  shielded: "regroup",
  rallying: "regroup",
  striking: "defend",
};

interface LaunchState {
  team: TeamId;
  start: number;
  rocket: Object3D | null;
  /** The scene is searched for the Arena's rocket once per launch. */
  searched: boolean;
  exhaustCarry: number;
  trailCarry: number;
  confetti: boolean;
}

export class VfxSystem {
  readonly root = new Group();
  private readonly particles: ParticleField;
  private readonly rings: ShapeField;
  private readonly beams: ShapeField;
  private readonly tracers = new TracerField(TRACER_POOL);
  /** The tick of each agent's last aimed shot (its tracer is drawn; the hit events after it skip theirs). */
  private readonly shotTick: number[] = [-1, -1, -1, -1, -1, -1];
  private readonly budget: number;
  private reduced = false;
  private now = 0;
  private lastFrame: RenderFrame | null = null;
  private launch: LaunchState | null = null;
  private readonly commandPulseAt: [number, number] = [0, 0];
  /** Each actor's order effect last frame, to mark the moment an order takes hold. */
  private readonly effects: (OrderEffect | null)[] = [null, null, null, null, null, null];
  private overtimePulseAt = 0;
  private readonly colors = new Map<ColorKey, Color>();
  private readonly at: WorldVec3 = { x: 0, y: 0, z: 0 };
  private readonly to: WorldVec3 = { x: 0, y: 0, z: 0 };
  private readonly velocity: WorldVec3 = { x: 0, y: 0, z: 0 };
  private readonly rocketWorld = new Vector3();
  /** Abilities: the ice shell drawn round each frozen actor, and each actor's effect clocks. */
  private readonly iceGeometry = new IcosahedronGeometry(1, 1);
  private readonly iceMaterial = new MeshStandardMaterial({
    color: VFX_COLORS.ice,
    emissive: VFX_COLORS.ice,
    emissiveIntensity: 0.35,
    roughness: 0.12,
    metalness: 0,
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    flatShading: true,
  });
  private readonly ice: Mesh[] = [];
  private readonly jetAt = [0, 0, 0, 0, 0, 0];
  private readonly magnetAt = [0, 0, 0, 0, 0, 0];
  private readonly glintAt = [0, 0, 0, 0, 0, 0];
  constructor(maxParticles: number) {
    this.budget = Math.max(8, maxParticles);
    this.particles = new ParticleField(this.budget);
    this.rings = new ShapeField("ring", RING_POOL);
    this.beams = new ShapeField("beam", BEAM_POOL);
    this.root.name = "vfx";
    this.root.add(this.rings.mesh, this.beams.mesh, this.tracers.mesh, this.particles.mesh);
    for (let k = 0; k < 6; k += 1) {
      const shell = new Mesh(this.iceGeometry, this.iceMaterial);
      shell.name = `ice-${k}`;
      shell.visible = false;
      shell.renderOrder = 2;
      this.ice.push(shell);
      this.root.add(shell);
    }
  }

  setReducedMotion(reduced: boolean): void {
    this.reduced = reduced;
    this.rings.reducedMotion = reduced;
    this.tracers.reducedMotion = reduced;
  }

  /* ------------------------------------------------------------- events */

  onEvent(event: BattleEvent, frame: RenderFrame): void {
    this.syncBattle(frame);
    switch (event.kind) {
      case "spawn":
        nodeToWorld(event.node, this.at);
        this.pop(this.at, VFX_COLORS.fuel);
        break;
      case "pickup":
        this.pickup(event.team * 3 + event.slot, event.node);
        break;
      case "drop":
        nodeToWorld(event.node, this.at);
        this.burst(this.at.x, this.at.y + 0.6, this.at.z, VFX_COLORS.fuel, 5, 3.2, SHAPE.dot, 0.35);
        this.ring(this.at.x, this.at.y, this.at.z, 0.3, 1.4, 0.16, VFX_COLORS.fuel, 0.4, 0.8);
        break;
      case "deposit":
        this.deposit(event.team, event.team * 3 + event.slot);
        break;
      case "shot":
        this.shot(event.team, event.slot, event.tick, event.from, event.to, event.result);
        break;
      case "hit":
        this.hit(event.team * 3 + event.slot, event.node, event.by ? event.by.team * 3 + event.by.slot : -1);
        this.pulseTracer(event.tick, event.by, event.tracer, "hit");
        break;
      case "knockdown":
        this.knockdown(
          event.team,
          event.team * 3 + event.slot,
          event.from,
          event.to,
          event.by ? event.by.team * 3 + event.by.slot : -1,
          event.recoveryTicks / RULES.simHz,
        );
        this.pulseTracer(event.tick, event.by, event.tracer, "knockdown");
        break;
      case "shield":
        this.shield(event.team * 3 + event.slot, event.node, event.guard.team * 3 + event.guard.slot);
        this.pulseTracer(event.tick, event.by, event.tracer, "shield");
        break;
      case "regroupShield":
        // A Regroup shield blocked the pulse (no guard to ring).
        this.shield(event.team * 3 + event.slot, event.node, -1, COMMAND_COLORS.regroup);
        this.pulseTracer(event.tick, event.by, event.tracer, "shield");
        break;
      case "steal":
        this.steal(event.team * 3 + event.slot, event.node, event.from.team * 3 + event.from.slot);
        break;
      case "command":
        this.command(event.team, event.command);
        break;
      case "overtime":
        this.overtime();
        break;
      case "launch":
        this.startLaunch(event.team);
        break;
      case "ability":
        this.ability(event.team * 3 + event.slot, event.ability, event.target ? event.target.team * 3 + event.target.slot : -1, frame);
        break;
      case "go":
        for (const team of [0, 1] as const) {
          const pad = PADS[team]!;
          this.ring(pad.x, pad.y, pad.z, 0.8, 3.6, 0.3, TEAM_COLORS[team], 0.6, 0.9, 0.2);
        }
        break;
      default:
        break;
    }
  }

  /* ------------------------------------------------------------- frames */

  update(frame: RenderFrame, scene: Object3D): void {
    this.syncBattle(frame);
    const dt = Math.min(MAX_DT, Math.max(0, frame.time - this.now));
    this.now = frame.time;

    // An order acts on some agents only. The moment one takes hold on an agent (it starts
    // banking, is shielded, rallies or may strike), a ring pops under that agent.
    this.orderOnsets(frame);
    // While an order lasts it keeps pulsing softly under the agents it acts on, in its colour.
    for (let team: TeamId = 0; team <= 1; team = (team + 1) as TeamId) {
      const command = frame.commands[team];
      if (command && frame.status === "live" && this.now - this.commandPulseAt[team] >= COMMAND_PULSE_EVERY) {
        this.commandPulseAt[team] = this.now;
        for (let slot = 0; slot < 3; slot += 1) {
          const k = team * 3 + slot;
          if (!ACTOR_DISPLAY.visible[k]) continue;
          const effect = frame.actors[k]?.effect ?? null;
          if (!effect) continue;
          const color = COMMAND_COLORS[EFFECT_ORDER[effect]];
          this.ring(ACTOR_DISPLAY.x[k]!, ACTOR_DISPLAY.y[k]!, ACTOR_DISPLAY.z[k]!, 0.5, 1.7, 0.14, color, 0.45, 0.8);
        }
      }
    }
    // Overtime: the next deposit wins, so the pads throb.
    if (frame.phase === "overtime" && frame.status === "live" && this.now - this.overtimePulseAt >= OVERTIME_PULSE_EVERY) {
      this.overtimePulseAt = this.now;
      for (let team = 0; team < PADS.length; team += 1) {
        const pad = PADS[team]!;
        this.ring(pad.x, pad.y, pad.z, 1.2, 3.2, 0.25, VFX_COLORS.warning, 0.55, 0.9);
      }
    }

    if (this.launch) this.updateLaunch(dt, scene);
    this.updateAbilities(frame);

    this.particles.update(dt);
    this.rings.update(dt);
    this.beams.update(dt);
    this.tracers.update(dt);
  }

  dispose(): void {
    this.iceGeometry.dispose();
    this.iceMaterial.dispose();
    this.particles.dispose();
    this.rings.dispose();
    this.beams.dispose();
    this.tracers.dispose();
    this.root.clear();
  }

  /* ---------------------------------------------------------- abilities */

  /** An ability's moment: Fly's take-off, Magnet's first pulse, Freeze's blast on its target. */
  private ability(k: number, kind: "fly" | "magnet" | "freeze", target: number, frame: RenderFrame): void {
    const actor = frame.actors[k];
    if (!actor) return;
    const { x, y, z } = actor.position;
    if (kind === "fly") {
      this.ring(x, y, z, 0.4, 2.6, 0.22, VFX_COLORS.jet, 0.6, 0.6, 0.3);
      this.burst(x, y + 0.2, z, VFX_COLORS.dust, 10, 3.4, SHAPE.dot, 0.45);
    } else if (kind === "magnet") {
      this.ring(x, y, z, 0.6, 4.5, 0.18, VFX_COLORS.magnet, 0.55, 0.7, 0.35);
      this.magnetAt[k] = this.now;
    } else if (target >= 0) {
      const victim = frame.actors[target];
      if (!victim) return;
      const v = victim.position;
      this.burst(v.x, v.y + 1.2, v.z, VFX_COLORS.iceCore, 14, 4, SHAPE.sparkle, 0.4);
      this.ring(v.x, v.y, v.z, 0.3, 2.2, 0.24, VFX_COLORS.ice, 0.7, 0.6, 0.4);
      this.burst(x, y + 1.3, z, VFX_COLORS.ice, 6, 2.6, SHAPE.sparkle, 0.3);
    } else {
      // No rival in reach: a small cold puff, nothing spent.
      this.glow(x, y + 1.3, z, VFX_COLORS.ice, 0.6, 0.35);
    }
  }

  /** Running abilities each frame: a flier's jet, a pulling magnet's field, the ice round a frozen actor. */
  private updateAbilities(frame: RenderFrame): void {
    const live = frame.status === "live" || frame.status === "intro";
    for (let k = 0; k < 6; k += 1) {
      const actor = frame.actors[k];
      const shell = this.ice[k]!;
      const visible = Boolean(actor) && ACTOR_DISPLAY.visible[k] === 1;
      if (!actor || !visible) {
        shell.visible = false;
        continue;
      }
      const { x, y, z } = actor.position;
      // Freeze: a translucent ice shell the size of the character, glinting now and then.
      shell.visible = actor.frozen;
      if (actor.frozen) {
        const height = Math.max(1, (ACTOR_DISPLAY.head[k] ?? y + DISPLAY_HEIGHT) - ACTOR_DISPLAY.y[k]!);
        shell.position.set(x, y + height * 0.5, z);
        shell.scale.set(0.75, height * 0.56, 0.75);
        if (!this.reduced && this.now - this.glintAt[k]! >= ICE_GLINT_EVERY) {
          this.glintAt[k] = this.now;
          this.glow(x + (Math.random() - 0.5) * 0.8, y + Math.random() * height, z + (Math.random() - 0.5) * 0.8, VFX_COLORS.iceCore, 0.35, 0.3, SHAPE.sparkle);
        }
      }
      if (!live) continue;
      // Fly: two short jet plumes from the boots, hot core first.
      if (actor.flying && this.now - this.jetAt[k]! >= JET_EVERY) {
        this.jetAt[k] = this.now;
        if (this.reduced) this.glow(x, y - 0.1, z, VFX_COLORS.jet, 0.6, 0.12);
        else for (const side of [-0.18, 0.18]) this.jet(x + side * Math.cos(actor.facing), y, z - side * Math.sin(actor.facing));
      }
      // Magnet: a field that tightens toward the character while it pulls.
      if (actor.magnet && this.now - this.magnetAt[k]! >= MAGNET_PULSE_EVERY) {
        this.magnetAt[k] = this.now;
        this.ring(x, y, z, 4.5, 0.6, 0.12, VFX_COLORS.magnet, 0.38, 0.55, 0.2);
      }
    }
  }

  /** One puff of jet flame falling from a boot. */
  private jet(x: number, y: number, z: number): void {
    const s = this.particles.spec;
    s.x = x + (Math.random() - 0.5) * 0.08;
    s.y = y + 0.05;
    s.z = z + (Math.random() - 0.5) * 0.08;
    s.vx = (Math.random() - 0.5) * 0.6;
    s.vy = -3.2 - Math.random() * 1.6;
    s.vz = (Math.random() - 0.5) * 0.6;
    s.gravity = 0;
    s.drag = 3;
    s.life = 0.22 + Math.random() * 0.1;
    s.size0 = 0.26;
    s.size1 = 0.06;
    s.rotation = Math.random() * Math.PI;
    s.color.copy(this.color(Math.random() < 0.4 ? VFX_COLORS.flameCore : VFX_COLORS.jet));
    s.shape = SHAPE.dot as 0 | 1 | 2 | 3;
    this.particles.emit();
  }

  /* ------------------------------------------------------------ recipes */

  /** Spawn pop: a quick ring and a few sparkles rising from the spawner. */
  private pop(p: WorldVec3, color: string): void {
    this.ring(p.x, p.y, p.z, 0.3, 1.9, 0.2, color, 0.5, 0.9, 0.25);
    this.burst(p.x, p.y + 0.4, p.z, color, 6, 3, SHAPE.sparkle, 0.4);
  }

  private pickup(actor: number, node: NodeId): void {
    const [x, y, z] = this.actorPoint(actor, node, 1.3);
    this.burst(x, y, z, VFX_COLORS.fuel, 8, 3.6, SHAPE.sparkle, 0.42);
    this.ring(x, y - 1.3, z, 0.3, 1.4, 0.14, VFX_COLORS.fuel, 0.35, 0.8);
  }

  /** A stream of fuel arcing from the depositor into its rocket, then a flash at the rocket. */
  private deposit(team: TeamId, actor: number): void {
    const pad = PADS[team]!;
    const rocket = ROCKETS[team]!;
    const [x, y, z] = this.actorPoint(actor, null, DISPLAY_HEIGHT * 0.8, pad);
    const travel = 0.45;
    this.to.x = rocket.x;
    this.to.y = rocket.y + ROCKET_PLINTH + ROCKET_HEIGHT * 0.5;
    this.to.z = rocket.z;
    if (this.reduced) {
      this.glow(this.to.x, this.to.y, this.to.z, VFX_COLORS.fuel, 2.4, 0.5);
    } else {
      const count = scaledCount(6, this.budget);
      this.at.x = x;
      this.at.y = y;
      this.at.z = z;
      ballisticVelocity(this.at, this.to, travel, GRAVITY, this.velocity);
      for (let i = 0; i < count; i += 1) {
        const s = this.particles.spec;
        s.x = x + jitter(0.15);
        s.y = y + jitter(0.15);
        s.z = z + jitter(0.15);
        s.vx = this.velocity.x;
        s.vy = this.velocity.y;
        s.vz = this.velocity.z;
        s.gravity = GRAVITY;
        s.delay = i * 0.04;
        s.life = travel;
        s.size0 = 0.55;
        s.size1 = 0.3;
        s.color.copy(this.color(VFX_COLORS.fuel));
        s.shape = SHAPE.dot;
        this.particles.emit();
      }
      // The flash where the stream lands.
      const s = this.particles.spec;
      s.x = this.to.x;
      s.y = this.to.y;
      s.z = this.to.z;
      s.delay = travel;
      s.life = 0.35;
      s.size0 = 2.6;
      s.size1 = 0.6;
      s.color.copy(this.color(VFX_COLORS.spark));
      s.shape = SHAPE.sparkle;
      this.particles.emit();
    }
    this.ring(rocket.x, rocket.y, rocket.z, 1, 2.8, 0.3, TEAM_COLORS[team], 0.7, 0.7, 0.2, this.reduced ? 0 : travel);
    this.beam(pad.x, pad.y, pad.z, 1.2, 2.8, VFX_COLORS.fuel, 0.35, 0.5);
  }

  /**
   * A guard (or a Regroup shield: no guard, the regroup colour) blocked a pulse: a bubble on
   * the carrier and a ring on the guard.
   */
  private shield(carrier: number, node: NodeId, guard: number, color: string = COMMAND_COLORS.defend): void {
    const [x, y, z] = this.actorPoint(carrier, node, 1.2);
    this.glow(x, y, z, color, 3, 0.35, SHAPE.sparkle);
    this.ring(x, y - 1.2, z, 0.6, 1.6, 0.22, color, 0.7, 0.45);
    if (guard >= 0 && ACTOR_DISPLAY.visible[guard]) {
      this.ring(ACTOR_DISPLAY.x[guard]!, ACTOR_DISPLAY.y[guard]!, ACTOR_DISPLAY.z[guard]!, 0.3, 1.4, 0.18, color, 0.6, 0.4);
    }
  }

  /** A ring and a few sparkles under each agent the moment an order takes hold on it, in that order's colour. */
  private orderOnsets(frame: RenderFrame): void {
    for (let k = 0; k < 6; k += 1) {
      const effect = frame.actors[k]?.effect ?? null;
      const before = this.effects[k] ?? null;
      this.effects[k] = effect;
      if (!effect || effect === before || frame.status !== "live" || !ACTOR_DISPLAY.visible[k]) continue;
      const color = COMMAND_COLORS[EFFECT_ORDER[effect]];
      const x = ACTOR_DISPLAY.x[k]!;
      const y = ACTOR_DISPLAY.y[k]!;
      const z = ACTOR_DISPLAY.z[k]!;
      this.ring(x, y, z, 0.4, 2.5, 0.26, color, 0.9, 0.7, 0.3);
      if (!this.reduced) this.burst(x, y + 1.2, z, color, 3, 2.4, SHAPE.sparkle, 0.35);
    }
  }

  /** Siphon: fuel sparks burst off the victim and land on the thief. */
  private steal(thief: number, node: NodeId, victim: number): void {
    if (ACTOR_DISPLAY.visible[victim] && !this.reduced) {
      this.burst(ACTOR_DISPLAY.x[victim]!, ACTOR_DISPLAY.y[victim]! + 1.3, ACTOR_DISPLAY.z[victim]!, VFX_COLORS.fuel, 5, 3.2, SHAPE.dot, 0.3);
    }
    this.pickup(thief, node);
  }

  /**
   * An aimed pulse's tracer in the shooter's colour, with a muzzle flash, then
   * by result: an impact flash on the victim (hit, knockdown), a deflect sparkle (shield), or a
   * few sparks where a miss ends. Your own shot (the agent you drive) gets a punchier tracer
   * (shotTracerStyle) and a white-hot core in its muzzle flash.
   */
  private shot(team: TeamId, slot: number, tick: number, from: PointMilli, to: PointMilli, result: TracerResult): void {
    this.shotTick[team * 3 + slot] = tick;
    const color = TEAM_COLORS[team];
    const mine = this.lastFrame?.actors[team * 3 + slot]?.controlled === true;
    const style = shotTracerStyle(result, mine);
    tracerEndpoints(from, to, CHEST_HEIGHT, TRACER_MUZZLE, this.at, this.to);
    this.tracers.emit(this.at, this.to, this.color(color), style.life, style.width, style.alpha, style.core);
    if (mine) this.glow(this.at.x, this.at.y, this.at.z, VFX_COLORS.flameCore, 0.65, 0.06, SHAPE.sparkle);
    this.glow(this.at.x, this.at.y, this.at.z, color, mine ? 1.15 : 0.9, mine ? 0.12 : 0.1, SHAPE.sparkle);
    const { x, y, z } = this.to;
    switch (result) {
      case "hit":
      case "knockdown":
        this.glow(x, y, z, color, result === "knockdown" ? 2.1 : 1.6, 0.18, SHAPE.sparkle);
        if (!this.reduced) this.burst(x, y, z, VFX_COLORS.spark, 3, 3.4, SHAPE.dot, 0.22);
        break;
      case "shield":
        this.glow(x, y, z, COMMAND_COLORS.defend, 1.6, 0.2, SHAPE.sparkle);
        if (!this.reduced) this.burst(x, y, z, COMMAND_COLORS.defend, 4, 4, SHAPE.sparkle, 0.25);
        break;
      default:
        // A miss: a few sparks where it ends.
        if (!this.reduced) this.burst(x, y, z, VFX_COLORS.spark, 2, 2.6, SHAPE.dot, 0.16);
        break;
    }
  }

  /**
   * A pulse that reached or came from the driven agent carries a tracer. One the driven
   * agent fired was drawn by its shot event; an AI pulse on the driven agent draws it here,
   * in the attacker's colour (its event already flashes the victim).
   */
  private pulseTracer(tick: number, by: AgentRef | null, tracer: { from: PointMilli; to: PointMilli } | undefined, result: TracerResult): void {
    if (!tracer || !by) return;
    if (this.shotTick[by.team * 3 + by.slot] === tick) return;
    const style = TRACER_STYLE[result];
    tracerEndpoints(tracer.from, tracer.to, CHEST_HEIGHT, TRACER_MUZZLE, this.at, this.to);
    this.tracers.emit(this.at, this.to, this.color(TEAM_COLORS[by.team]), style.life, style.width, style.alpha, style.core);
  }

  /** Ground pulse: a white flash on the victim, a shockwave from the attacker. */
  private hit(victim: number, node: NodeId, attacker: number): void {
    const [x, y, z] = this.actorPoint(victim, node, 1.3);
    this.glow(x, y, z, VFX_COLORS.flash, 2.6, 0.22, SHAPE.sparkle);
    this.ring(x, y - 1.3, z, 0.4, 1.9, 0.18, VFX_COLORS.flash, 0.6, 0.35);
    if (!this.reduced) this.burst(x, y, z, VFX_COLORS.star, 4, 4, SHAPE.sparkle, 0.3);
    if (attacker >= 0 && ACTOR_DISPLAY.visible[attacker]) {
      const team = attacker < 3 ? 0 : 1;
      this.ring(ACTOR_DISPLAY.x[attacker]!, ACTOR_DISPLAY.y[attacker]!, ACTOR_DISPLAY.z[attacker]!, 0.3, 2.1, 0.22, TEAM_COLORS[team], 0.7, 0.4);
    }
  }

  /**
   * Knockdown off the deck: a flash where the victim was hit; then, as it reappears at
   * the landing node, a respawn beam, a dust puff and dizzy stars for the rest of the
   * recovery.
   */
  private knockdown(team: TeamId, victim: number, from: NodeId, to: NodeId, attacker: number, recoverySeconds: number): void {
    nodeToWorld(from, this.at);
    this.glow(this.at.x, this.at.y + 1.3, this.at.z, VFX_COLORS.flash, 3, 0.25, SHAPE.sparkle);
    this.ring(this.at.x, this.at.y, this.at.z, 0.4, 2.4, 0.22, VFX_COLORS.flash, 0.7, 0.4);
    if (attacker >= 0) {
      const attackerTeam = attacker < 3 ? 0 : 1;
      this.ring(this.at.x, this.at.y, this.at.z, 0.3, 2.8, 0.25, TEAM_COLORS[attackerTeam], 0.6, 0.45);
    }

    nodeToWorld(to, this.to);
    const delay = KNOCKED_SECONDS;
    this.beam(this.to.x, this.to.y, this.to.z, 0.95, 4.2, TEAM_COLORS[team], 0.6, 0.7, delay);
    this.ring(this.to.x, this.to.y, this.to.z, 0.3, 2, 0.2, TEAM_COLORS[team], 0.6, 0.6, 0.3, delay);
    if (this.reduced) return;
    const dust = scaledCount(6, this.budget);
    for (let i = 0; i < dust; i += 1) {
      const angle = (i / dust) * Math.PI * 2 + Math.random() * 0.5;
      const s = this.particles.spec;
      s.x = this.to.x + Math.cos(angle) * 0.4;
      s.y = this.to.y + 0.25;
      s.z = this.to.z + Math.sin(angle) * 0.4;
      s.vx = Math.cos(angle) * 2.4;
      s.vy = 0.6;
      s.vz = Math.sin(angle) * 2.4;
      s.drag = 3;
      s.delay = delay;
      s.life = 0.7;
      s.size0 = 0.5;
      s.size1 = 1.4;
      s.color.copy(this.color(VFX_COLORS.dust));
      s.alpha = 0.55;
      s.opaque = 1;
      s.shape = SHAPE.puff;
      this.particles.emit();
    }
    // Kits change the recovery length; a recovery that ends with the fall gets no stars.
    const starLife = recoverySeconds - delay;
    const stars = starLife > 0.2 ? scaledCount(3, this.budget) : 0;
    for (let i = 0; i < stars; i += 1) {
      const s = this.particles.spec;
      s.anchor = victim;
      s.rotation = (i / stars) * Math.PI * 2;
      s.orbitRadius = 0.55;
      s.orbitSpeed = 6;
      s.orbitHeight0 = 0.9;
      s.orbitHeight1 = DISPLAY_HEIGHT + 0.15;
      s.delay = delay;
      s.life = starLife;
      s.size0 = 0.5;
      s.size1 = 0.45;
      s.color.copy(this.color(VFX_COLORS.star));
      s.shape = SHAPE.sparkle;
      this.particles.emit();
    }
  }

  /** An order is given: a ring and a beam at the team's base (orderOnsets marks the agents it acts on). */
  private command(team: TeamId, command: CommandKind): void {
    const color = COMMAND_COLORS[command];
    this.commandPulseAt[team] = this.now;
    const pad = PADS[team]!;
    this.ring(pad.x, pad.y, pad.z, 1, 5.2, 0.4, color, 0.8, 1);
    this.beam(pad.x, pad.y, pad.z, 1.4, 3.6, color, 0.45, 0.6);
  }

  private overtime(): void {
    this.overtimePulseAt = this.now;
    this.ring(0, 0, 0, 2, 26, 0.9, VFX_COLORS.warning, 0.75, 1.6, 0.05);
    this.ring(0, 0, 0, 2, 26, 0.6, VFX_COLORS.warning, 0.5, 1.6, 0, this.reduced ? 0 : 0.35);
    for (const pad of PADS) this.beam(pad.x, pad.y, pad.z, 1.5, 4, VFX_COLORS.warning, 0.45, 0.8);
  }

  /* ------------------------------------------------------------- launch */

  private startLaunch(team: TeamId): void {
    const rocket = ROCKETS[team]!;
    this.launch = { team, start: this.now, rocket: null, searched: false, exhaustCarry: 0, trailCarry: 0, confetti: false };
    this.ring(rocket.x, rocket.y, rocket.z, 1, 6.5, 0.6, VFX_COLORS.flame, 0.9, 0.9, 0.3);
    this.beam(rocket.x, rocket.y, rocket.z, 1.4, 5, VFX_COLORS.flameCore, 0.6, 0.7);
    if (this.reduced) this.glow(rocket.x, rocket.y + 0.6, rocket.z, VFX_COLORS.flame, 3.4, 1.4);
  }

  private updateLaunch(dt: number, scene: Object3D): void {
    const launch = this.launch!;
    const t = this.now - launch.start;
    if (t > OUTRO_SECONDS + 0.5) {
      this.launch = null;
      return;
    }
    if (this.reduced) return;

    // Follow the Arena's rocket if it's in the scene; otherwise climb on our own curve.
    if (!launch.searched) {
      launch.searched = true;
      launch.rocket = findRocket(scene, launch.team);
    }
    const base = ROCKETS[launch.team]!;
    let nx = base.x;
    let ny = base.y + ROCKET_PLINTH + NOZZLE_LIFT + launchHeight(t);
    let nz = base.z;
    if (launch.rocket) {
      launch.rocket.getWorldPosition(this.rocketWorld);
      nx = this.rocketWorld.x;
      ny = this.rocketWorld.y + NOZZLE_LIFT;
      nz = this.rocketWorld.z;
    }

    const burning = t > LAUNCH_IGNITION_SECONDS * 0.4;
    if (burning) {
      launch.exhaustCarry += 42 * (this.budget / 64) * dt;
      while (launch.exhaustCarry >= 1) {
        launch.exhaustCarry -= 1;
        const s = this.particles.spec;
        s.x = nx + jitter(0.35);
        s.y = ny + 0.2;
        s.z = nz + jitter(0.35);
        s.vx = jitter(1.4);
        s.vy = -6 - Math.random() * 3;
        s.vz = jitter(1.4);
        s.drag = 1.5;
        s.life = 0.35 + Math.random() * 0.15;
        s.size0 = 1.2;
        s.size1 = 0.25;
        s.color.copy(this.color(Math.random() < 0.4 ? VFX_COLORS.flameCore : VFX_COLORS.flame));
        s.shape = SHAPE.dot;
        this.particles.emit();
      }
    }
    if (t > LAUNCH_IGNITION_SECONDS) {
      launch.trailCarry += 10 * (this.budget / 64) * dt;
      while (launch.trailCarry >= 1) {
        launch.trailCarry -= 1;
        const s = this.particles.spec;
        s.x = nx + jitter(0.3);
        s.y = ny - 0.4;
        s.z = nz + jitter(0.3);
        s.vx = jitter(0.6);
        s.vy = 0.3;
        s.vz = jitter(0.6);
        s.drag = 0.8;
        s.life = 1.3;
        s.size0 = 0.9;
        s.size1 = 2.6;
        s.color.copy(this.color(VFX_COLORS.smoke));
        s.alpha = 0.5;
        s.opaque = 1;
        s.shape = SHAPE.puff;
        this.particles.emit();
      }
    }
    if (!launch.confetti && t > 0.35) {
      launch.confetti = true;
      const pad = PADS[launch.team]!;
      const count = Math.min(this.particles.free, scaledCount(32, this.budget));
      for (let i = 0; i < count; i += 1) {
        const angle = Math.random() * Math.PI * 2;
        const spread = 1.5 + Math.random() * 3;
        const s = this.particles.spec;
        s.x = pad.x + jitter(1);
        s.y = pad.y + 1;
        s.z = pad.z + jitter(1);
        s.vx = Math.cos(angle) * spread;
        s.vy = 7 + Math.random() * 4;
        s.vz = Math.sin(angle) * spread;
        s.gravity = -7;
        s.drag = 1.2;
        s.life = 2.6 + Math.random() * 0.6;
        s.size0 = 0.3;
        s.size1 = 0.26;
        s.rotation = Math.random() * Math.PI;
        s.spin = jitter(16);
        s.color.copy(this.color(CONFETTI_COLORS[i % CONFETTI_COLORS.length]!));
        s.opaque = 1;
        s.shape = SHAPE.confetti;
        this.particles.emit();
      }
    }
  }

  /* ------------------------------------------------------------ helpers */

  /** Clears everything when a new battle starts (the frame object is replaced). */
  private syncBattle(frame: RenderFrame): void {
    if (frame === this.lastFrame && frame.time >= this.now) return;
    this.lastFrame = frame;
    this.now = frame.time;
    this.launch = null;
    this.commandPulseAt[0] = 0;
    this.commandPulseAt[1] = 0;
    this.effects.fill(null);
    this.overtimePulseAt = 0;
    this.particles.clear();
    this.rings.clear();
    this.beams.clear();
    this.tracers.clear();
    this.shotTick.fill(-1);
  }

  /** Where an actor is drawn (plus `lift`), falling back to a node or point if it's hidden. */
  private actorPoint(actor: number, node: NodeId | null, lift: number, fallback?: WorldVec3): [number, number, number] {
    if (actor >= 0 && actor < 6 && ACTOR_DISPLAY.visible[actor]) {
      return setPoint(ACTOR_DISPLAY.x[actor]!, ACTOR_DISPLAY.y[actor]! + lift, ACTOR_DISPLAY.z[actor]!);
    }
    const p = node ? nodeToWorld(node, this.at) : (fallback ?? this.at);
    return setPoint(p.x, p.y + lift, p.z);
  }

  private burst(x: number, y: number, z: number, color: string, base: number, speed: number, shape: number, size: number): void {
    if (this.reduced) {
      this.glow(x, y, z, color, size * 3, 0.35);
      return;
    }
    const count = scaledCount(base, this.budget);
    for (let i = 0; i < count; i += 1) {
      const angle = Math.random() * Math.PI * 2;
      const out = speed * (0.4 + Math.random() * 0.6);
      const s = this.particles.spec;
      s.x = x;
      s.y = y;
      s.z = z;
      s.vx = Math.cos(angle) * out;
      s.vy = speed * (0.6 + Math.random() * 0.6);
      s.vz = Math.sin(angle) * out;
      s.gravity = GRAVITY;
      s.drag = 2;
      s.life = 0.45 + Math.random() * 0.25;
      s.size0 = size;
      s.size1 = size * 0.2;
      s.rotation = Math.random() * Math.PI;
      s.color.copy(this.color(color));
      s.shape = shape as 0 | 1 | 2 | 3;
      this.particles.emit();
    }
  }

  /** One still, fading glow. Also the reduced-motion stand-in for bursts. */
  private glow(x: number, y: number, z: number, color: string, size: number, life: number, shape: number = SHAPE.dot): void {
    const s = this.particles.spec;
    s.x = x;
    s.y = y;
    s.z = z;
    s.life = life;
    s.size0 = size;
    s.size1 = size * (this.reduced ? 0.9 : 0.4);
    s.color.copy(this.color(color));
    s.shape = shape as 0 | 1 | 2 | 3;
    this.particles.emit();
  }

  private ring(
    x: number,
    y: number,
    z: number,
    radius0: number,
    radius1: number,
    thickness: number,
    color: string,
    alpha: number,
    life: number,
    glow = 0,
    delay = 0,
  ): void {
    const s = this.rings.spec;
    s.x = x;
    s.y = y + 0.06;
    s.z = z;
    s.radius0 = radius0;
    s.radius1 = radius1;
    s.thickness = thickness;
    s.color.copy(this.color(color));
    s.alpha = alpha;
    s.life = life;
    s.glow = glow;
    s.delay = delay;
    this.rings.emit();
  }

  private beam(x: number, y: number, z: number, radius: number, height: number, color: string, alpha: number, life: number, delay = 0): void {
    const s = this.beams.spec;
    s.x = x;
    s.y = y;
    s.z = z;
    s.radius0 = radius;
    s.radius1 = this.reduced ? radius : radius * 0.6;
    s.height = height;
    s.color.copy(this.color(color));
    s.alpha = alpha;
    s.life = life;
    s.delay = delay;
    this.beams.emit();
  }

  /** Linear colours, cached per hex string (no allocation after the first use). */
  private color(hex: string): Color {
    let color = this.colors.get(hex);
    if (!color) {
      color = new Color(hex);
      this.colors.set(hex, color);
    }
    return color;
  }
}

const POINT: [number, number, number] = [0, 0, 0];

/** Returns a shared tuple (read it immediately; no allocation). */
function setPoint(x: number, y: number, z: number): [number, number, number] {
  POINT[0] = x;
  POINT[1] = y;
  POINT[2] = z;
  return POINT;
}

function jitter(amount: number): number {
  return (Math.random() * 2 - 1) * amount;
}

/**
 * The Arena's rocket for a team: the first object named in ROCKET_OBJECT_NAMES[team], or
 * one with userData.rocketTeam === team. Looked up once per launch.
 */
function findRocket(scene: Object3D, team: TeamId): Object3D | null {
  for (const name of ROCKET_OBJECT_NAMES[team]) {
    const named = scene.getObjectByName(name);
    if (named) return named;
  }
  let found: Object3D | null = null;
  scene.traverse((object) => {
    if (!found && (object.userData as { rocketTeam?: unknown }).rocketTeam === team) found = object;
  });
  return found;
}
