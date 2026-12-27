/**
 * The types the 3v3 battle shares between its loop, scene, HUD and sound.
 *
 * Units: sim positions are integer milli-metres in the sim frame; everything in a
 * RenderFrame is world metres (see world/coords.ts for the mapping).
 */
import type {
  AbilityKind,
  AgentRef,
  AgentStats,
  CommandKind,
  HouseLevel,
  MatchEvent,
  NodeId,
  Outcome,
  Phase,
  Ruleset,
  Role,
  SlotIndex,
  Strategy,
  TeamId,
} from "@lofi/game-core";

export type {
  AgentRef,
  AgentStats,
  CommandKind,
  MatchEvent,
  NodeId,
  Outcome,
  Phase,
  SlotIndex,
  TeamId,
} from "@lofi/game-core";

/** The sim's role vocabulary: collect, escort, disrupt. */
export type SimRole = Role;

/* ------------------------------------------------------------------ roster */

export type CharacterId =
  | "lofi"
  | "tashi"
  | "pema"
  | "boulder"
  | "drift"
  | "shiver"
  | "howl"
  | "momo"
  | "static"
  | "juniper"
  | "nima"
  | "shade"
  | "echo"
  | "flint"
  | "dorje";

/** What a character is good at. Each maps onto one sim role plus default tactics. */
export type PlanRole = "Runner" | "Collector" | "Engineer" | "Defender" | "Support" | "Disruptor";

export interface RosterCharacter {
  id: CharacterId;
  name: string;
  role: PlanRole;
  /** The painted head and shoulders, small, square with alpha, for the 3D scene (ui/art-manifest.ts). */
  badgeUrl: string;
  /** #rrggbb. For UI pass it through a CSS custom property, never a raw class. */
  accent: string;
}

/* ---------------------------------------------------------- squads, crews */

/** Character ids in sim slot order: index 0 is slot 0. */
export type Lineup = readonly [CharacterId, CharacterId, CharacterId];

/** A lineup being built on the squad screen. */
export type DraftLineup = [CharacterId | null, CharacterId | null, CharacterId | null];

/** A crew ready for battle: who plays each slot and how they play it. */
export interface Squad {
  id: string;
  name: string;
  lineup: Lineup;
  /** Always produced by parseStrategy. slots[i] belongs to lineup[i]. */
  strategy: Strategy;
}

/** How a house crew fires Rush / Regroup / Defend during a battle. */
export type CommandPolicy = "none" | "balanced" | "aggressive" | "defensive";

export interface HouseCrew extends Squad {
  blurb: string;
  difficulty: "easy" | "normal" | "hard";
  commandPolicy: CommandPolicy;
  /** Its AI level (game-core house-ai.ts); null: the plain AI. */
  level: HouseLevel | null;
}

/** Everything needed to start one battle. The player is always team 0 (blue, bottom). */
export interface BattleSetup {
  /** Increments per battle; use it as a React key to remount per battle. */
  id: number;
  seed: number;
  playerTeam: 0;
  squads: [Squad, HouseCrew];
  /** The ruleset the match plays. */
  rules: Ruleset;
  /** The slot of team 0 the player drives first. */
  manual: { slot: SlotIndex };
}

/* ----------------------------------------------------------------- screens */

/** menu -> squad -> battle -> results (-> battle for a rematch, or squad, or menu). */
export type ScreenId = "menu" | "squad" | "battle" | "results";

/* -------------------------------------------------------- quality, settings */

export type QualityTier = "low" | "medium" | "high";
export type QualitySetting = QualityTier | "auto";

export interface QualityPreset {
  tier: QualityTier;
  /** Upper bound for the Canvas dpr range [1, maxDpr]. 1.5 on the default tier. */
  maxDpr: number;
  antialias: boolean;
  /** Real-time shadows. Off on low. */
  shadows: boolean;
  /** Cap on live particles/effect instances across the whole scene. */
  maxParticles: number;
  /** Arena dressing: "minimal" keeps only gameplay-relevant props. */
  decorDensity: "minimal" | "full";
  /** Largest texture size to keep; downscale bigger ones on load. */
  textureSize: 512 | 1024;
}

export interface Settings {
  quality: QualitySetting;
  sound: boolean;
  music: boolean;
  /**
   * The island's ambience (waves, wind, machinery, gulls): its level, 0 (off), 0.5
   * (low) or 1 (full). Under the sound effects switch.
   */
  ambience: number;
  /**
   * The player's own choice. The device's prefers-reduced-motion applies on top of it,
   * live: read useReducedMotion() from the session, not this flag.
   */
  reducedMotion: boolean;
  /** Android vibration on commands, launches and hits. */
  haptics: boolean;
  /**
   * A gamepad's rumble (game/input/haptics.ts): hits, blasts, crashes, bosses, in every mode.
   * On by default; does nothing on a pad or browser without it.
   */
  padVibration: boolean;
  /**
   * The battle camera follows the action and pushes in on key moves (battle/camera-director.ts).
   * Off keeps the fixed wide shot of the whole arena. Reduced motion calms it either way.
   */
  actionCamera: boolean;
}

/* -------------------------------------------------------------------- loop */

/**
 * intro: countdown before the first sim step. live: stepping at rules.simHz.
 * outro: the sim finished; the winner's rocket launches. done: results are out.
 */
export type LoopStatus = "intro" | "live" | "outro" | "done";

/* --------------------------------------------------------------------- HUD */

/** One word per agent for the HUD, most urgent first when several apply. */
export type AgentStatus = "stunned" | "knocked" | "recovering" | "depositing" | "carrying" | "moving" | "idle";

export interface AgentHud extends AgentRef {
  characterId: CharacterId;
  simRole: SimRole;
  status: AgentStatus;
  carrying: number;
}

/**
 * What an order is doing to an agent. Orders act on some agents only: Rush banks carriers
 * holding 2+ cells, Regroup shields its anchor and anyone near it from the next pulse and
 * sends the anchor home to bank (rallying), Defend lets hunters and empty escorts strike
 * unguarded rival carriers close by.
 */
export type OrderEffect = "banking" | "shielded" | "rallying" | "striking";

/** One order's button. */
export interface OrderHud {
  /** True when a tap on this order's button would be accepted right now. */
  ready: boolean;
  /** Its window is open. */
  active: boolean;
  /** Seconds until this order can be issued: the longer of the shared lockout and its own recharge. */
  cooldownSeconds: number;
  /** What `cooldownSeconds` counts down from (its recharge, or the lockout while that is longer). */
  cooldownTotal: number;
}

/** Published into the store about 10 times a second, and at once on score or command changes. */
export interface HudSnapshot {
  status: LoopStatus;
  paused: boolean;
  /**
   * The battle is waiting for the 3D scene: the intro holds until it first loads, and live
   * play stops while it reloads after a failure or a lost WebGL context.
   */
  loading: boolean;
  /** Whole seconds left in the intro countdown (3, 2, 1), 0 once live. */
  countdown: number;
  tick: number;
  phase: Phase;
  outcome: Outcome;
  /** Seconds left in the current phase: regulation (90) or overtime (20). */
  secondsLeft: number;
  scores: [number, number];
  fuelToWin: number;
  playerTeam: TeamId;
  /** Your orders. Each recharges on its own, behind a short lockout after any of them. */
  orders: Record<CommandKind, OrderHud>;
  /** The rival's active command, shown so the player can react. */
  opponentCommand: CommandKind | null;
  /** Six entries: team 0 slots 0-2, then team 1 slots 0-2. */
  agents: AgentHud[];
  /** The character you drive and its cooldowns. */
  manual: ManualHud;
}

/** The player's controlled character for the HUD (reticle, cooldown rings, carried fuel). */
export interface ManualHud {
  /** The slot you drive (on HudSnapshot.playerTeam). */
  slot: SlotIndex;
  characterId: CharacterId;
  /** Seconds until the aimed pulse can fire again; 0 when ready. */
  pulseCooldown: number;
  /** What `pulseCooldown` counts down from, seconds (0 before the first shot). */
  pulseCooldownTotal: number;
  /** Seconds until the next dash; 0 when ready. */
  dashCooldown: number;
  /** What `dashCooldown` counts down from, seconds (0 before the first dash). */
  dashCooldownTotal: number;
  /** Seconds until you can switch character again; 0 when ready. */
  switchCooldown: number;
  /** Cells the controlled character carries. */
  carried: number;
  /** In the air (a jump or a fall). */
  airborne: boolean;
  /** Sprint stamina left, 0..1 in steps of 0.05. */
  stamina: number;
  /** Your abilities this battle, in ABILITY_KINDS order. */
  abilities: AbilityHud[];
}

/** One ability you brought, for its HUD button. */
export interface AbilityHud {
  kind: AbilityKind;
  /** Uses left this battle. */
  uses: number;
  /** Seconds of its effect left (Fly, Magnet); 0 when not running. */
  active: number;
  /** Seconds until it can be used again (its effect plus the cooldown); 0 when ready. */
  cooldown: number;
  /** What `cooldown` counts down from, seconds. */
  cooldownTotal: number;
  /** It can be pressed now: a use left, cooled down, and you aren't stunned or knocked down. */
  ready: boolean;
}

/** An entry in the store's event feed. `id` is unique per battle, for React keys. */
export interface FeedItem {
  id: number;
  event: MatchEvent;
}

/* ----------------------------------------------------------- render frames */

export interface WorldVec3 {
  x: number;
  y: number;
  z: number;
}

/** World-space rectangle on the ground plane. */
export interface WorldRect {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/**
 * The body animation to play. Overlay states (stunned, knocked, recovering, protected)
 * are flags on the frame and take priority over this when set.
 */
export type ActorMotion = "idle" | "run" | "deposit" | "victory" | "defeat";

/**
 * One agent for one render frame, interpolated between the last two sim ticks.
 * The object is reused and mutated every frame: read it inside useFrame, never store it
 * in React state, and copy anything you need to keep.
 */
export interface ActorFrame {
  team: TeamId;
  slot: SlotIndex;
  /** Feet position in world metres. */
  position: WorldVec3;
  /** World yaw (radians) for rotation.y of a model that faces +Z. */
  facing: number;
  /** Ground speed in m/s over the last tick; 0 when standing. Use it for run-clip timeScale. */
  speed: number;
  motion: ActorMotion;
  carrying: number;
  /** Short pulse stun on the ground (0.4 s): play `hit`. */
  stunned: boolean;
  /** First KNOCKED_SECONDS after a knockdown: play the fall / `knockdown`. */
  knocked: boolean;
  /** Rest of the recovery after a knockdown: getting up, can't act. */
  recovering: boolean;
  /** Spawn protection: can't be pulsed. */
  protected: boolean;
  /** While `knocked`: the upper-deck point the actor fell from (the sim has already moved it to the landing node). */
  knockedFrom: WorldVec3 | null;
  /** The last node the agent reached. */
  node: NodeId;
  /** What one of its team's orders is doing to this agent now. */
  effect: OrderEffect | null;
  /** The player drives this actor. */
  controlled: boolean;
  /** World yaw it aims along (`facing`'s convention): a driven actor's aim, else `facing`. */
  aimYaw: number;
  /** Metres above the ground under it (a jump); 0 when grounded. `position.y` already includes it. */
  height: number;
  /** It fired an aimed pulse within the last FIRING_SECONDS (muzzle flash, recoil). */
  firing: boolean;
  /** Frozen by a rival's Freeze: draw it in ice. */
  frozen: boolean;
  /** Flying: jet flames and a trail. */
  flying: boolean;
  /** Its Magnet is pulling: a field around it. */
  magnet: boolean;
}

/** A loose fuel cell on the ground. Carried cells are drawn by the carrier (ActorFrame.carrying). */
export interface FuelFrame {
  id: number;
  node: NodeId;
  /** Already fanned out when several cells share a node. */
  position: WorldVec3;
}

/** Everything the 3D scene needs for one frame. Mutated in place by the match loop. */
export interface RenderFrame {
  /** Increments on every rebuild; compare to skip work when nothing changed. */
  frameId: number;
  status: LoopStatus;
  /** Loop clock in seconds since the battle mounted (intro and outro included, paused excluded). */
  time: number;
  phase: Phase;
  outcome: Outcome;
  deposited: [number, number];
  fuelToWin: number;
  /** The active command per team: the latest order still acting. */
  commands: [CommandKind | null, CommandKind | null];
  /** Six entries in team/slot order, or empty before a battle starts. */
  actors: ActorFrame[];
  /** Loose cells; the array and its objects are reused, so only read `fuel.length` entries. */
  fuel: FuelFrame[];
}

/* ----------------------------------------------------------------- events */

/** Presentation-only signals from the loop, alongside the sim-derived MatchEvents. */
export type LoopSignal =
  | { kind: "countdown"; value: number }
  | { kind: "go" }
  /** The outro is over and the result has been handed to the store. */
  | { kind: "results" };

/** What subscribers of the battle event bus receive (see useBattleEvents). */
export type BattleEvent = MatchEvent | LoopSignal;

/* ---------------------------------------------------------------- results */

export interface BattleResult {
  setupId: number;
  playerTeam: TeamId;
  playerWon: boolean;
  draw: boolean;
  score: [number, number];
  wentToOvertime: boolean;
  squads: [Squad, HouseCrew];
  /** Six entries, index = team * 3 + slot. */
  stats: AgentStats[];
  mvp: AgentRef | null;
  opponentMvp: AgentRef | null;
}

/* ------------------------------------------------------------------ audio */

/** One-shot sound effects (audio/cues.ts maps BattleEvents and UI actions to these). */
export type AudioCue =
  | "ui.tap"
  | "ui.confirm"
  | "ui.back"
  | "battle.countdown"
  | "battle.go"
  | "fuel.spawn"
  | "fuel.pickup"
  | "fuel.drop"
  | "fuel.deposit"
  | "agent.hit"
  | "agent.knockdown"
  | "command.rush"
  | "command.regroup"
  | "command.defend"
  | "battle.overtime"
  | "timer.warning"
  | "battle.win"
  | "battle.lose"
  | "battle.draw"
  | "rocket.launch";

export type MusicTrack = "menu" | "battle" | "overtime" | "results" | "campaign-explore" | "campaign-boss";

/* ------------------------------------------------------ coordinate helpers */

export type Orientation = "portrait" | "landscape";

export interface CameraPose {
  position: [number, number, number];
  target: [number, number, number];
  /** Vertical field of view in degrees. */
  fov: number;
}

/** Fractions of the viewport covered by HUD at each edge, kept free of the arena. */
export interface ViewInsets {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/* ------------------------------------------------- scene entry-point props */

/** arena/Arena.tsx: `export function Arena(props: ArenaProps)`. Static world, lights, backdrop. */
export interface ArenaProps {
  quality: QualityPreset;
}

/** actors/Actors.tsx: `export function Actors(props: ActorsProps)`. Agents and loose fuel. */
export interface ActorsProps {
  quality: QualityPreset;
  squads: [Squad, Squad];
}

/** vfx/Vfx.tsx: `export function Vfx(props: VfxProps)`. Event-driven effects. */
export interface VfxProps {
  quality: QualityPreset;
  reducedMotion: boolean;
}
