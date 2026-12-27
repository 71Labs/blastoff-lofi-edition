/**
 * Campaign: the chapter's simulation. A CampaignWorldState (the tick, the player, every lift) is
 * stepped one 60 Hz tick at a time by stepWorld(chapter, state, input): pure and deterministic,
 * integer millimetres, mutating the state it is given (like openWorld.moveBody).
 *
 * The player is an open-world Body plus a traversal mode:
 *
 *   ground / air / swim   openWorld.moveBody (walking, sprinting, wading, jumping, falling,
 *                         swimming), except a launch (a pad, a zipline let go) flies with its
 *                         own momentum, the stick steering a little (airControlPermille).
 *   lift                  on its feet on a lift car: carried by it, walks by moveBody.
 *   ladder                walk into the face at
 *                         the foot (or Interact) to take hold, stick toward the face climbs, away
 *                         climbs down, past the top it steps on, jump (or drop) lets go. A
 *                         ladder whose foot is in the water (its bottom a swimmer's feet) is
 *                         taken swimming into its face.
 *   ledge                 hanging from a yellow edge: grabbed jumping (or falling) at it, walking
 *                         into it, Interact in front of it, or drop on its top; the stick along it
 *                         shimmies, toward it (or jump) climbs up, away (or drop) lets go.
 *   mantle                climbing up onto something (from a ledge, or a sprint-jump into a low
 *                         wall): rises at the face, then steps in, over mantleMillis.
 *   zipline               Interact (or jump) at a line's start attaches; it slides, speeding up to
 *                         zipMaxMilliPerSecond and braking to zipEndMilliPerSecond for the end,
 *                         where it puts you down; jump (or drop) lets go with its momentum.
 *   drive                 in a vehicle (open-world/vehicles.ts, CAMPAIGN_VEHICLE_RULES): Interact
 *                         on your feet with a vehicle's side within enterReachMilli gets in
 *                         (vehicleInReach; a boat also from the water); Interact again gets out
 *                         to a clear spot beside it. While driving the stick is the controls, not
 *                         a direction: moveZ the throttle (+ forward, - brake then reverse), moveX
 *                         the steer (+ right), sprint a boost, jump or `handbrake` (held) the
 *                         handbrake. The body sits at the vehicle's centre (vehicleSeat for
 *                         drawing the driver).
 *
 * Trials (trials.ts: chapter.trials, state.trial): Interact on your feet at a course's start
 * marker starts its clock; its checkpoint rings count in order as your body goes through them,
 * the last stops the clock (lastTicks, bestTicks); more than offCourseMilli off the course's line,
 * or a drop press that does nothing else, resets it. Tracked after everything else each tick.
 *
 * Systems, in order each tick: the lifts (they move, carry riders, never crush: a car that would
 * come down on a body, or lift its rider into a solid, waits), then the player (and the vehicle it
 * drives), then the vehicles nobody drives that are still rolling (they brake to a stop). Jump
 * pads launch a body that stands on one. The lift cars are platforms in the world's dynamic
 * slots: stepWorld sets them from the state (syncWorld) before it queries, so any number of
 * states can share the chapter's world.
 *
 * Vehicles are solid to a body on foot (it can't walk into one; it slides round it) and a rolling
 * vehicle stops at the body rather than run it over. Crashing into a solid or another vehicle
 * fast enough damages both (a wreck stays where it is and throws its driver out); hitting a
 * solid emits a "ram" event with the structure it hit.
 *
 * World objects (objects.ts, interactables.ts: chapter.objects): doors, levers and valves, Momo
 * caches, audio logs and the beacons are interactables; an Interact press on your feet uses the
 * one in focus (state.focus: in reach, faced, by priority then distance) after a vehicle and a
 * trial's marker and before the traversal; `attack` strikes the crates and barrels in front of
 * you; doors, crates and barrels are solids on dynamic slots (syncWorld sets them with the lifts);
 * a car ramming a crate or barrel breaks through it. Their state is state.props, state.inventory,
 * state.flags, state.respawn, state.hold and the player's hp, stepped after the trial each tick.
 * focusFor says what the HUD's Interact prompt is; fastTravel moves you to a lit beacon.
 *
 * Combat (combat.ts, foes.ts, encounters.ts: chapter.encounters): before the player moves, the
 * combat presses (attack, heavy or a held attack, dodge, flask, skill, lock) start an action
 * (beginActions): while it strikes, drinks, rallies or reels the stick does nothing; a dodge rolls
 * the body by itself. After the objects, stepCombat runs the action's clock (strikes land on foes,
 * crates and barrels at their hit frame; the flask heals) and then the encounters and their foes
 * (state.foes, state.encounters, state.cleared). The player on foot never walks into a foe. At 0 hp
 * the player is dead (state.player.dead: it stands still, nothing it presses acts) until
 * respawnAtBeacon. A state made with { encounters: false } has no foes (the traversal's, the
 * vehicles' and the trials' pinned runs use it).
 *
 * Elites and bosses (bosses.ts: chapter.bosses, state.bosses): the Bulwark in the camps, the
 * Frosttusk and the Frostwarden in their arenas, each a foe with a record (its phase, its move, its
 * lane or circles, its containers, its guard, its armour); a sealed arena's seals and the dropped
 * containers are solids on dynamic slots (syncWorld sets them with the rest) and a sealed arena's
 * jump pads are dead while its fight is on. stepBosses runs after the encounters each tick.
 *
 * The story (story.ts: chapter.story; npcs.ts, dialogue.ts, quests.ts, upgrades.ts): the crew and
 * the other talk points stand at the spots their quest stages give (a crew member is a kinematic
 * body: the player slides round it and a car stops at it); an Interact press with a talk point in
 * focus (state.story.talk, ranked against the object in focus by priority, then distance) opens
 * its conversation (state.dialogue). While a conversation is open the world is frozen: stepWorld
 * only steps the conversation (state.tick doesn't move, so foes, vehicles, fuses and the trial's
 * clock wait) and the story. The quests settle at the end of every tick (stepStory). The
 * workbench's upgrades (state.story.upgrades) change the rules the player's kit runs by (a
 * combat context per set of levels).
 *
 * Side activities (side.ts, fishing.ts, trials.ts: state.side): a driving trial starts with
 * Interact at the wheel, nearly stopped in its start ring (focusFor's "Start trial"; elsewhere
 * Interact gets out), and getting out resets it; a finish keeps the course's best (state.side.bests)
 * and pays a medal first reached. Fishing (chapter.fishing): Interact where a cast reaches a shoal
 * (on foot by a "pier" shoal, in front of you; at the wheel of a boat nearly stopped in any
 * shoal's radius) casts; while the line is out the player stands still (a boat drifts to a stop)
 * and the presses only fish (stepFishing, before anything else moves). Lore entries unlock at the
 * end of each tick (and of a conversation's) once their conditions hold.
 *
 * More systems are more fields on the state and more steps in stepWorld; each step reads
 * the input and the state and writes only its own fields (and the player's, through its mode).
 * `events` says what happened this tick, for sound and animation.
 */
import { FLAG, blocked, blockerAt, platformAt, platformTop, setSlot, solidTop } from "../open-world/colliders";
import { heightAt, inside } from "../open-world/field";
import { FOOTING, type SurfaceProbe, footingFor, groundUnder, standY } from "../open-world/footing";
import { aimToward, isqrt, roundDiv, stickVelocity } from "../open-world/imath";
import { type Body, type BodyMode, moveBody, spawnBody } from "../open-world/move";
import { type OpenWorldRules, type TickRules, tickRules } from "../open-world/rules";
import {
  OPEN_WORLD_VEHICLE_RULES_V1,
  VEHICLE_KIND_NAMES,
  type VehicleBody,
  type VehicleContext,
  type VehicleHit,
  type VehicleRules,
  type VehicleShape,
  crashDamage,
  headingAimStep,
  levelWith,
  rimDistance,
  spineDistance2,
  spineNearest,
  stepVehicle,
  vehicleExitSpot,
  vehicleGround,
  vehicleShape,
  vehicleSpec,
} from "../open-world/vehicles";
import type { OpenWorld } from "../open-world/world";
import { FACE_DIRS } from "./buildings";
import {
  COMBAT_RULES_V1,
  type CombatCtx,
  type CombatMove,
  FOE_RULES_V1,
  type FoeKind,
  type FoeState,
  type FoeTicks,
  type PlayerCombat,
  beginActions,
  combatTicks,
  foeLive,
  foeTicks,
  freshPlayerCombat,
  playerCombatFresh,
  playerCombatInts,
  releaseLock,
  stepPlayerCombat,
} from "./combat";
import { type BossState, type BossView, type BossesCtx, activeBoss, bossInts, bossView, bossesCtx, bossesUntouched, freshBosses, sealedAt, stepBosses, syncBosses } from "./bosses";
import { type EncounterState, type EncountersCtx, encounterInts, encountersCtx, encountersUntouched, freshEncounters, freshFoes, markCleared, resetFights, restEncounters, stepEncounters } from "./encounters";
import { FNV_SEED, fnvInts, hex8 } from "./imath";
import { FACING_CONE, type InteractableKind, type Inventory, aimGap, checkCondition } from "./interactables";
import {
  type ChapterObjects,
  type HoldState,
  OBJECT_RULES_V1,
  type ObjectTicks,
  type ObjectsCtx,
  type PropsState,
  breakableSolid,
  freeOnFeet,
  freshInventory,
  freshProps,
  liftPowered,
  objectFocus,
  objectInts,
  objectLocked,
  objectPrompt,
  objectTicks,
  objectsUntouched,
  placePlayer,
  pressObject,
  ramObject,
  stepObjects,
  syncObjects,
} from "./objects";
import { type DialogueState, stepDialogue } from "./dialogue";
import { NPC_RULES_V1, npcPrompt, npcWalkedInto, talkDistance2, talkFocus } from "./npcs";
import { clearSpot } from "./route";
import { type StoryCtx, type StoryState, closeDialogue, emptyStory, freshStory, pressTalk, stepStory, storyCtx, storyInts, storyUntouched } from "./story";
import { upgradeKey, upgradedCombatRules } from "./upgrades";
import { GROUND } from "./terrain-gen";
import { type Traversal, type TraversalRules, type TraversalTicks, areaCentre, inArea, ledgeLocal, ledgePoint, traversalTicks, zipFeetY, zipPoint } from "./traversal";
import { type TrialState, driveTrialStartAt, idleTrial, offCourse, throughCheckpoint, trialInts, trialStartAt } from "./trials";
import { type ChapterFishing, loseFish, startCast, stepFishing } from "./fishing";
import { type SideState, freshSide, recordTrial, sideInts, sideUntouched, stepLore, trialBest } from "./side";
import type { ChapterWorld } from "./world";

/** Goes up with any change to what a run does or to its hash. */
export const CAMPAIGN_SIM_VERSION = "campaign-sim-v9";

/* ------------------------------------------------------------------ vehicle rules */

const KINDS = OPEN_WORLD_VEHICLE_RULES_V1.kinds;

/**
 * The campaign's vehicles: the base cars (their sizes, turning, health and mass) at a pace for a
 * 1 km island, losing grip off the paved roads (asphalt and concrete) and pace up a grade, with
 * steering that eases in (full lock in 0.2 s) and widens at speed; a boat. Per second:
 *
 * |        | top (m/s) | boost | reverse | 0 to top | brakes | off paved | per 10% up | turn radius (slow / top) | health | mass |
 * | sports | 30        | 34.5  | 8.0     | 3.0 s    | 1.3 s  | 45%       | -6%        | 2.3 / 25 m               | 180    | 10   |
 * | muscle | 28        | 32.2  | 7.5     | 3.1 s    | 1.3 s  | 60%       | -5%        | 3.1 / 28 m               | 240    | 13   |
 * | suv    | 24        | 27.6  | 7.0     | 3.2 s    | 1.3 s  | 90%       | -4%        | 2.8 / 24 m               | 300    | 16   |
 * | pickup | 23        | 26.5  | 7.0     | 3.3 s    | 1.2 s  | 95%       | -4%        | 3.3 / 25 m               | 320    | 17   |
 * | truck  | 17        | 19.6  | 5.0     | 4.7 s    | 1.4 s  | 85%       | -8%        | 7.1 / 26 m               | 900    | 32   |
 * | boat   | 16        | 18.4  | 4.0     | 3.6 s    | 2.7 s  | (water)   |            | 4.1 / 30 m               | 250    | 14   |
 *
 * The turn radius is turnSpeed / (turnSteps × 2π / 4096) at turnSpeed and below (the steering
 * scaled by speed), top / (turnSteps × topTurnPermille × 2π / 4096) at top speed, within the
 * rounding of a whole heading step a tick; the handbrake turns 1.6 times as tight. A boat needs
 * 0.5 m of water (boatDepthMilli: Meltwater Cove's lagoon is 0.6 m deep).
 */
export const CAMPAIGN_VEHICLE_RULES: Readonly<VehicleRules> = Object.freeze({
  ...OPEN_WORLD_VEHICLE_RULES_V1,
  kinds: Object.freeze({
    sports: { ...KINDS.sports, topMilliPerSecond: 30_000, reverseMilliPerSecond: 8000, accelMilliPerSecond2: 10_000, brakeMilliPerSecond2: 24_000, roughPermille: 450, climbPermille: 60 },
    muscle: { ...KINDS.muscle, topMilliPerSecond: 28_000, reverseMilliPerSecond: 7500, accelMilliPerSecond2: 9000, brakeMilliPerSecond2: 21_000, roughPermille: 600, climbPermille: 50 },
    suv: { ...KINDS.suv, topMilliPerSecond: 24_000, reverseMilliPerSecond: 7000, accelMilliPerSecond2: 7500, brakeMilliPerSecond2: 19_000, roughPermille: 900, climbPermille: 40 },
    pickup: { ...KINDS.pickup, topMilliPerSecond: 23_000, reverseMilliPerSecond: 7000, accelMilliPerSecond2: 7000, brakeMilliPerSecond2: 19_000, roughPermille: 950, climbPermille: 40 },
    truck: { ...KINDS.truck, topMilliPerSecond: 17_000, reverseMilliPerSecond: 5000, accelMilliPerSecond2: 3600, brakeMilliPerSecond2: 12_000, roughPermille: 850, climbPermille: 80 },
    boat: { ...KINDS.boat, topMilliPerSecond: 16_000, accelMilliPerSecond2: 4500 },
  }),
  dragMilliPerSecond2: 4000,
  pavedGround: [GROUND.concrete, GROUND.asphalt],
  boostTopPermille: 1150,
  boostAccelPermille: 1300,
  steerRatePermille: 5000,
  topTurnPermille: 550,
  enterReachMilli: 1500,
  crashMinMilliPerSecond: 6000,
});

/** A "ram" event fires when a vehicle hits a solid at least this fast (mm/s); a boat's "beach" at this speed. */
export const RAM_EVENT_MILLI_PER_SECOND = 3000;
export const BEACH_EVENT_MILLI_PER_SECOND = 1000;

/* ------------------------------------------------------------------ state */

export type PlayerMode = "ground" | "air" | "swim" | "lift" | "ladder" | "ledge" | "mantle" | "zipline" | "drive";
export const PLAYER_MODES: readonly PlayerMode[] = ["ground", "air", "swim", "lift", "ladder", "ledge", "mantle", "zipline", "drive"];

/** What the player's mode needs: which ladder, ledge (and where along it), line or lift; a mantle's path. */
export type ModeData =
  | { kind: "none" }
  | { kind: "lift"; lift: number }
  | { kind: "ladder"; ladder: number }
  /** `t` mm along the ledge; `settle` ticks before the stick and buttons act. */
  | { kind: "ledge"; ledge: number; t: number; settle: number }
  | { kind: "mantle"; fromX: number; fromY: number; fromZ: number; toX: number; toY: number; toZ: number; tick: number; ticks: number }
  /** `s` mm along the line (horizontally), `speed` mm/s. */
  | { kind: "zipline"; line: number; s: number; speed: number }
  /** The vehicle driven (an index into state.vehicles). */
  | { kind: "drive"; vehicle: number };

/** What a let go was off (it can't be taken again for a moment). */
export type RegrabSystem = "none" | "ladder" | "ledge" | "zipline";
const REGRAB_SYSTEMS: readonly RegrabSystem[] = ["none", "ladder", "ledge", "zipline"];

export interface PlayerState {
  body: Body;
  mode: PlayerMode;
  modeData: ModeData;
  /** A launch's momentum (a pad, a zipline let go), mm per tick; 0, 0 when there is none. */
  vx: number;
  vz: number;
  /** Ticks a jump press still waits for the body to be on its feet. */
  jumpBuffer: number;
  regrab: { system: RegrabSystem; index: number; ticks: number };
  /** Hit points, 0..OBJECT_RULES_V1.playerMaxHp: at 0 the player is dead ("player-down", "player-dead"). */
  hp: number;
  /** Ticks left of the strike under way (combat.ts: a light's or a heavy's; 0 when none). */
  attackTicks: number;
  /** The fighting state (combat.ts). */
  combat: PlayerCombat;
  /** The foe locked on to (an index into state.foes), -1 none. */
  lock: number;
  /** Dead (hp 0): nothing it presses acts until respawnAtBeacon. */
  dead: boolean;
}

export interface LiftState {
  /** The car's floor over its bottom (mm, 0..travel), and where it is going. */
  pos: number;
  goal: number;
  /** An automatic lift: ticks its rider has stood on it, and whether it may go (a rider stepped on since it last went). */
  wait: number;
  armed: boolean;
  /** It would crush someone, so it waits. */
  blocked: boolean;
}

/**
 * A vehicle: its kind, pose (x, y, z: its centre, y the ground under it or a boat's water;
 * heading: open-world/vehicles.ts, 4096 a turn, 0 faces +z, 1024 +x), speed (mm/s along the
 * heading, + forward) and wheels' steer (-stickMax..stickMax, + right), plus its health.
 */
export interface VehicleState extends VehicleBody {
  /** Its spot (chapter.spawns.vehicles, in the same order). */
  id: string;
  health: number;
  /** The player is driving it. */
  driven: boolean;
  /** A wreck stays where it is, an obstacle nobody can drive. */
  wrecked: boolean;
}

export type WorldEventKind =
  | "land"
  | "ladder-grab"
  | "ladder-top"
  | "ladder-bottom"
  | "ladder-let-go"
  | "ledge-grab"
  | "ledge-drop"
  | "mantle"
  | "mantle-done"
  | "zip-attach"
  | "zip-end"
  | "zip-let-go"
  | "pad-launch"
  | "lift-call"
  | "lift-depart"
  | "lift-arrive"
  | "lift-blocked"
  | "vehicle-enter"
  | "vehicle-exit"
  | "ram"
  | "crash"
  | "beach"
  | "wreck"
  | "trial-start"
  | "trial-checkpoint"
  | "trial-finish"
  | "trial-reset"
  | "trial-quit"
  | "lift-no-power"
  | "interact"
  | "locked"
  | "hold-start"
  | "hold-cancel"
  | "door-open"
  | "door-close"
  | "door-blocked"
  | "flag"
  | "item"
  | "rule"
  | "message"
  | "audio-log"
  | "cache"
  | "beacon-lit"
  | "rest"
  | "teleport"
  | "fast-travel"
  | "strike"
  | "crate-break"
  | "barrel-ignite"
  | "explode"
  | "player-hurt"
  | "player-down"
  | "flask"
  | "pickup"
  | "fragment"
  | "attack"
  | "dodge"
  | "perfect-dodge"
  | "rally"
  | "flask-start"
  | "flask-interrupt"
  | "stamina-low"
  | "lock"
  | "lock-none"
  | "unlock"
  | "foe-hit"
  | "foe-stagger"
  | "foe-down"
  | "foe-tell"
  | "foe-swing"
  | "foe-dip"
  | "bolt"
  | "reflect"
  | "encounter-alert"
  | "encounter-engaged"
  | "encounter-reset"
  | "encounter-cleared"
  | "player-dead"
  | "respawn"
  | "block"
  | "guard-break"
  | "weak-spot"
  | "boss-start"
  | "boss-move"
  | "boss-phase"
  | "boss-immune"
  | "boss-defeated"
  | "armour-chip"
  | "armour-regen"
  | "overheat"
  | "container-land"
  | "container-gone"
  | "seal-close"
  | "seal-open"
  | "dialogue-start"
  | "dialogue-line"
  | "dialogue-choice"
  | "dialogue-end"
  | "quest-start"
  | "quest-stage"
  | "quest-complete"
  | "objective-update"
  | "npc-move"
  | "workbench-open"
  | "upgrade"
  | "upgrade-unlock"
  | "cosmetic"
  | "cosmetic-equip"
  | "chapter-complete"
  | "trial-medal"
  | "lore"
  | "fish-cast"
  | "fish-land"
  | "fish-bite"
  | "fish-hook"
  | "fish-run"
  | "fish-tension"
  | "fish-catch"
  | "fish-lost"
  | "outpost"
  | "tin"
  | "discovery";

export interface WorldEvent {
  kind: WorldEventKind;
  /** The ladder, ledge, line, pad, lift or vehicle (-1 for a landing). */
  index: number;
  /** ram: the structure hit (an index into chapter.structures, the solid's tag; -1 none); crash: the other vehicle; trial-checkpoint: the course. */
  target?: number;
  /** ram, crash, beach: how fast it hit (mm/s, the speed it lost into what it hit). */
  speed?: number;
  /** ram, crash: the damage the vehicle took. */
  damage?: number;
  /** trial-finish: the time (ticks; index is the course; a trial-checkpoint's index is the checkpoint). */
  ticks?: number;
  /** Objects: the content id (an interactable, crate, barrel, fragment, beacon, rule), a flag's or an item's name. */
  id?: string;
  /** item: how many (+ given, - taken); flag: 1 set, 0 cleared; pickup: the scrap; player-hurt: the damage; fragment, cache: the count now. */
  amount?: number;
  /** message, locked: the line for the HUD. */
  text?: string;
}

export interface CampaignWorldState {
  version: string;
  tick: number;
  player: PlayerState;
  lifts: LiftState[];
  /** The chapter's vehicles (chapter.spawns.vehicles, in order). */
  vehicles: VehicleState[];
  /** The player's trial (trials.ts): idle (id -1) until one is started. */
  trial: TrialState;
  /** The world objects' state (objects.ts: per interactable, crate, barrel, fragment and rule; scrap lying about). */
  props: PropsState;
  inventory: Inventory;
  /** Flags set (sorted). */
  flags: string[];
  /** The beacon rested at last (an index into chapter.spawns.beacons), -1: the chapter's start. */
  respawn: number;
  /** The interactable an Interact press would use now (chapter.objects.interactables), -1 none: found at the end of each tick. */
  focus: number;
  /** A held interaction (a valve, a cache), target -1 none. */
  hold: HoldState;
  /** Every encounter's foes (chapter.encounters.spawns, in order; [] in a state made without encounters). */
  foes: FoeState[];
  /** Per encounter (chapter.encounters.defs): its phase ([] without encounters). */
  encounters: EncounterState[];
  /** Encounters cleared (their ids, sorted): saved. */
  cleared: string[];
  /** The elites' and bosses' records (bosses.ts: one per such foe, in state.foes order; [] without encounters). */
  bosses: BossState[];
  /** The story (story.ts): quests, the tracked quest, lines seen, the talk points, the talk focus, upgrades, cosmetics. */
  story: StoryState;
  /** The open conversation (dialogue.ts), null none: while open the world is frozen. */
  dialogue: DialogueState | null;
  /** The side activities (side.ts): per-course trial bests, the catch log, lore unlocked, the line out. */
  side: SideState;
  /** What happened on the last tick. */
  events: WorldEvent[];
}

/** One tick's input: the stick in world axes (camera-relative already, -stickMax..stickMax), held sprint, and presses this tick. */
export interface WorldInput {
  moveX: number;
  moveZ: number;
  sprint: boolean;
  /** Pressed this tick (a press waits jumpBufferMillis for the feet). */
  jump: boolean;
  /** Pressed this tick: ladders, ziplines, lifts, a ledge in front of you. */
  interact: boolean;
  /** Pressed this tick: let go, or lower yourself to hang from the edge you stand by. */
  drop: boolean;
  /** Held: the handbrake while driving (send the jump key's held state; a jump press counts for its tick too). */
  handbrake?: boolean;
  /** Pressed this tick: a strike at the crates and barrels in front of you (on your feet). */
  attack?: boolean;
  /** Held: Interact's held state, for a held interaction (a valve, a cache); not sent, a hold goes on while its target stays in focus. */
  interactHeld?: boolean;
  /** Pressed this tick: drink a flask (combat.ts: a 0.9 s drink, interrupted by a hit). */
  flask?: boolean;
  /** Held: the attack button's held state; when sent, a tap is a light and a 380 ms hold a heavy (not sent: a press is a light at once). */
  attackHeld?: boolean;
  /** Pressed this tick: the heavy strike. */
  heavy?: boolean;
  /** Pressed this tick: dodge (along the stick; back without it). */
  dodge?: boolean;
  /** Pressed this tick: Rally. */
  skill?: boolean;
  /** Pressed this tick: lock on (or off). */
  lock?: boolean;
  /** In a conversation, pressed this tick: pick the offered choice at this place (0-based) at once. */
  choose?: number;
  /** In a conversation, pressed this tick: move the highlighted choice (-1 up, +1 down). */
  choiceStep?: number;
}

export const NO_INPUT: Readonly<WorldInput> = Object.freeze({
  moveX: 0,
  moveZ: 0,
  sprint: false,
  jump: false,
  interact: false,
  drop: false,
  handbrake: false,
  attack: false,
  flask: false,
  heavy: false,
  dodge: false,
  skill: false,
  lock: false,
});

/* ------------------------------------------------------------------ context */

interface Sim {
  chapter: ChapterWorld;
  world: OpenWorld;
  tr: Traversal;
  rules: Readonly<TraversalRules>;
  t: TickRules;
  tt: TraversalTicks;
  radius: number;
  height: number;
  stepUp: number;
  stickMax: number;
  vr: Readonly<VehicleRules>;
  /** The chapter's objects and what they need from the sim (null for a chapter without). */
  objects: ChapterObjects | undefined;
  ot: ObjectTicks;
  octx: ObjectsCtx | null;
  /** Combat and the encounters (null for a chapter without encounters: no foes). */
  cx: CombatCtx;
  ec: EncountersCtx | null;
  /** The elites and bosses (null without encounters). */
  bc: BossesCtx | null;
  /** The body rules a dodge rolls by (the pace the dodge's speed). */
  dodgeRules: Readonly<OpenWorldRules>;
  /** The story (null for a chapter without one). */
  st: StoryCtx | null;
  /** The player's combat context per set of upgrade levels (upgradeKey; "0,0,0,0" is cx itself). */
  upgraded: Map<string, CombatCtx>;
  /** Fishing (null for a chapter without). */
  fish: ChapterFishing | null;
}

const sims = new WeakMap<ChapterWorld, Sim>();

function simOf(chapter: ChapterWorld): Sim {
  let s = sims.get(chapter);
  if (!s) {
    const world = chapter.world;
    s = {
      chapter,
      world,
      tr: chapter.traversal,
      rules: chapter.traversal.rules,
      t: tickRules(world.rules),
      tt: traversalTicks(chapter.traversal.rules, world.rules.tickHz),
      radius: world.rules.bodyRadiusMilli,
      height: world.rules.bodyHeightMilli,
      stepUp: world.rules.stepUpMilli,
      stickMax: world.rules.stickMax,
      vr: CAMPAIGN_VEHICLE_RULES,
      objects: chapter.objects,
      ot: objectTicks(chapter.objects?.rules ?? OBJECT_RULES_V1, world.rules.tickHz),
      octx: null,
      cx: null as unknown as CombatCtx,
      ec: null,
      bc: null,
      dodgeRules: Object.freeze({ ...world.rules, runMilliPerSecond: COMBAT_RULES_V1.dodgeSpeedMilliPerSecond }),
      st: null,
      upgraded: new Map(),
      fish: chapter.fishing ?? null,
    };
    const sim = s;
    if (chapter.objects) {
      s.octx = { objects: chapter.objects, world, vr: s.vr, ticks: s.ot, damageVehicle: (state, i, loss) => damageVehicle(sim, state, i, loss) };
    }
    const hz = world.rules.tickHz;
    const ft = {} as Record<FoeKind, FoeTicks>;
    for (const k of Object.keys(FOE_RULES_V1) as FoeKind[]) ft[k] = foeTicks(FOE_RULES_V1[k], hz);
    s.cx = {
      world,
      rules: COMBAT_RULES_V1,
      ticks: combatTicks(COMBAT_RULES_V1, hz),
      foeRules: FOE_RULES_V1,
      foeTicks: ft,
      objects: s.octx,
      provoke: () => {},
      felled: () => {},
      present: () => true,
      adjustHit: (_state, _i, damage) => damage,
      bossVolume: () => null,
    };
    if (chapter.encounters) {
      const ec = encountersCtx(chapter.encounters, s.cx, world, chapter.nav);
      s.ec = ec;
      if (s.octx) s.octx.onRest = (state) => restEncounters(ec, state);
      s.bc = bossesCtx(ec, chapter.bosses, s.octx);
    }
    if (chapter.story) s.st = storyCtx(chapter.story, world, s.octx, chapter.encounters ?? null, chapter.trials ?? []);
    sims.set(chapter, s);
  }
  return s;
}

const probe: SurfaceProbe = { y: 0 };

/** The combat context the player's kit runs in for a state: the chapter's, with the state's upgrades applied (the same object without any). */
function playerCombatCtx(sim: Sim, state: CampaignWorldState): CombatCtx {
  const st = sim.st;
  const u = state.story?.upgrades;
  if (!st || !u || u.levels.every((l) => l === 0)) return sim.cx;
  const key = upgradeKey(u);
  let cx = sim.upgraded.get(key);
  if (!cx) {
    const rules = upgradedCombatRules(sim.cx.rules, st.story.upgrades, u);
    cx = { ...sim.cx, rules, ticks: combatTicks(rules, sim.world.rules.tickHz) };
    sim.upgraded.set(key, cx);
  }
  return cx;
}

/* ------------------------------------------------------------------ creating, syncing, hashing */

/** The chapter's vehicles where they wait (chapter.spawns.vehicles): parked, full health. */
export function spawnVehicles(chapter: ChapterWorld): VehicleState[] {
  const world = chapter.world;
  const vr = simOf(chapter).vr;
  return chapter.spawns.vehicles.map((spot) => {
    const spec = vehicleSpec(vr, spot.kind);
    const ground = spec.medium === "water" ? world.waterMilli : heightAt(world.field, spot.x, spot.z);
    const y = vehicleGround(world, vr, spot.kind, spot.x, spot.z, spot.heading, ground, 0) ?? ground;
    return { id: spot.id, kind: spot.kind, x: spot.x, y, z: spot.z, heading: spot.heading, speed: 0, steer: 0, health: spec.health, driven: false, wrecked: false };
  });
}

export interface WorldStateOptions {
  /** The chapter's encounters and their foes (default true); false: a state with none (no foes at all). */
  encounters?: boolean;
}

/** A fresh state: the player standing at `at` (default the chapter's start, facing its aim), every lift at its bottom, every vehicle at its spot, every foe at its post. */
export function createWorldState(chapter: ChapterWorld, at?: { x: number; z: number; yaw?: number }, opts: WorldStateOptions = {}): CampaignWorldState {
  const start = chapter.spawns.start;
  const x = at?.x ?? start.x;
  const z = at?.z ?? start.z;
  const body = spawnBody(chapter.world, x, z, at?.yaw ?? (at ? 0 : start.aim));
  const state: CampaignWorldState = {
    version: CAMPAIGN_SIM_VERSION,
    tick: 0,
    player: {
      body,
      mode: "ground",
      modeData: { kind: "none" },
      vx: 0,
      vz: 0,
      jumpBuffer: 0,
      regrab: { system: "none", index: -1, ticks: 0 },
      hp: OBJECT_RULES_V1.playerMaxHp,
      attackTicks: 0,
      combat: freshPlayerCombat(),
      lock: -1,
      dead: false,
    },
    lifts: chapter.traversal.lifts.map(() => ({ pos: 0, goal: 0, wait: 0, armed: true, blocked: false })),
    vehicles: spawnVehicles(chapter),
    trial: idleTrial(),
    props: freshProps(chapter.objects),
    inventory: freshInventory(chapter.objects?.rules),
    flags: [],
    respawn: -1,
    focus: -1,
    hold: { target: -1, ticks: 0 },
    foes: opts.encounters === false ? [] : freshFoes(chapter.encounters),
    encounters: opts.encounters === false ? [] : freshEncounters(chapter.encounters),
    cleared: [],
    bosses: opts.encounters === false ? [] : freshBosses(chapter.encounters, chapter.bosses),
    story: emptyStory(),
    dialogue: null,
    side: freshSide(chapter.trials?.length ?? 0, chapter.fishing?.species.length ?? 0),
    events: [],
  };
  syncWorld(chapter, state);
  const sim = simOf(chapter);
  state.player.mode = groundMode(sim, state);
  if (sim.octx) state.focus = objectFocus(sim.octx, state);
  if (sim.st) {
    freshStory(sim.st, state);
    stepStoryFocus(sim, state);
  }
  return state;
}

/** The talk focus (state.story.talk) for where the player stands now. */
function stepStoryFocus(sim: Sim, state: CampaignWorldState): void {
  if (sim.st) state.story.talk = talkFocus(sim.st.story.npcs, state);
}

/** Sets the world's dynamic slots from a state (the lift cars; the doors, crates and barrels; the seals and containers): before querying the world for it. */
export function syncWorld(chapter: ChapterWorld, state: CampaignWorldState): void {
  const cs = chapter.world.colliders;
  chapter.traversal.lifts.forEach((lift, i) => setSlot(cs, lift.slot, true, state.lifts[i]!.pos));
  syncObjects(chapter.objects, chapter.world, state);
  syncBosses(chapter.bosses, chapter.encounters, chapter.world, state);
}

const BODY_MODES: readonly BodyMode[] = ["land", "wade", "swim", "air"];

function modeDataInts(d: ModeData): number[] {
  switch (d.kind) {
    case "none":
      return [0];
    case "lift":
      return [1, d.lift];
    case "ladder":
      return [2, d.ladder];
    case "ledge":
      return [3, d.ledge, d.t, d.settle];
    case "mantle":
      return [4, d.fromX, d.fromY, d.fromZ, d.toX, d.toY, d.toZ, d.tick, d.ticks];
    case "zipline":
      return [5, d.line, d.s, d.speed];
    case "drive":
      return [6, d.vehicle];
  }
}

/** FNV-1a of everything in the state (not its events). */
export function stateHash(state: CampaignWorldState): string {
  const p = state.player;
  const b = p.body;
  const ints = [
    state.tick,
    b.x,
    b.y,
    b.z,
    b.vy,
    b.yaw,
    BODY_MODES.indexOf(b.mode),
    PLAYER_MODES.indexOf(p.mode),
    ...modeDataInts(p.modeData),
    p.vx,
    p.vz,
    p.jumpBuffer,
    REGRAB_SYSTEMS.indexOf(p.regrab.system),
    p.regrab.index,
    p.regrab.ticks,
  ];
  for (const l of state.lifts) ints.push(l.pos, l.goal, l.wait, l.armed ? 1 : 0, l.blocked ? 1 : 0);
  for (const v of state.vehicles) ints.push(VEHICLE_KIND_NAMES.indexOf(v.kind), v.x, v.y, v.z, v.heading, v.speed, v.steer, v.health, v.driven ? 1 : 0, v.wrecked ? 1 : 0);
  // The trial once one has been started (an idle tracker isn't hashed).
  if (state.trial && state.trial.id >= 0) ints.push(...trialInts(state.trial));
  // The objects once anything about them has changed (a fresh state's aren't hashed).
  if (state.props && !objectsUntouched(state)) ints.push(...objectInts(state));
  // Combat and the encounters once anything about them has changed.
  if (state.foes && !combatUntouched(state)) ints.push(1, ...playerCombatInts(p.combat), p.lock, p.dead ? 1 : 0, ...encounterInts(state));
  // The elites' and bosses' records once one has changed.
  if (state.bosses && !bossesUntouched(state)) ints.push(2, ...bossInts(state));
  // The story once it differs from a new game's.
  if (state.story && !storyUntouched(state)) ints.push(3, ...storyInts(state.story, state.dialogue));
  // The side activities once they differ from a new game's.
  if (state.side && !sideUntouched(state.side)) ints.push(4, ...sideInts(state.side));
  return hex8(fnvInts(FNV_SEED, ints));
}

/** Whether the combat state is a fresh one's: the player's kit untouched, no lock, alive, every foe at its post as spawned, every encounter dormant, none cleared. */
export function combatUntouched(state: CampaignWorldState): boolean {
  const p = state.player;
  return playerCombatFresh(p.combat) && p.lock === -1 && !p.dead && encountersUntouched(state);
}

/* ------------------------------------------------------------------ the step */

/** One tick (mutates `state`); `input` null stands still. */
export function stepWorld(chapter: ChapterWorld, state: CampaignWorldState, input: WorldInput | null): void {
  const sim = simOf(chapter);
  const max = sim.stickMax;
  const raw = input ?? NO_INPUT;
  let inp: WorldInput = {
    moveX: Math.max(-max, Math.min(max, Math.round(raw.moveX))) + 0,
    moveZ: Math.max(-max, Math.min(max, Math.round(raw.moveZ))) + 0,
    sprint: raw.sprint === true,
    jump: raw.jump === true,
    interact: raw.interact === true,
    drop: raw.drop === true,
    handbrake: raw.handbrake === true,
    attack: raw.attack === true,
    flask: raw.flask === true,
    heavy: raw.heavy === true,
    dodge: raw.dodge === true,
    skill: raw.skill === true,
    lock: raw.lock === true,
  };
  if (raw.interactHeld !== undefined) inp.interactHeld = raw.interactHeld === true;
  if (raw.attackHeld !== undefined) inp.attackHeld = raw.attackHeld === true;
  // A conversation open: the world is frozen (the tick doesn't move); only it and the story step.
  if (state.dialogue && sim.st) {
    state.events = [];
    const dinp: { advance: boolean; choose?: number; choiceStep?: number } = { advance: inp.interact || inp.attack === true || inp.jump };
    if (typeof raw.choose === "number") dinp.choose = raw.choose;
    if (typeof raw.choiceStep === "number") dinp.choiceStep = raw.choiceStep;
    stepDialogue(sim.st, state, dinp);
    stepStory(sim.st, state);
    stepLore(sim.st.story.lore, state);
    return;
  }
  state.tick += 1;
  state.events = [];
  const p = state.player;
  // Dead until something gives the player health back (respawnAtBeacon, or a client's own respawn).
  if (p.dead && p.hp > 0) p.dead = false;
  // The line out: the presses fish (fishing.ts), and nothing else moves the player this tick.
  if (state.side.fishing && sim.fish) {
    stepFishing(sim.fish, state, { press: inp.interact, held: inp.interactHeld === true, cancel: inp.jump || inp.drop || inp.dodge === true });
    inp = { ...NO_INPUT };
  }
  const modeBefore = p.mode;
  if (p.regrab.ticks > 0) p.regrab.ticks -= 1;
  if (inp.jump) p.jumpBuffer = sim.tt.jumpBuffer;
  syncWorld(chapter, state);
  stepLifts(sim, state);
  syncWorld(chapter, state);
  // Combat's presses first: an action under way holds the stick (a dodge rolls by itself); dead, nothing acts.
  const pcx = playerCombatCtx(sim, state);
  const move: CombatMove = beginActions(pcx, state, {
    moveX: inp.moveX,
    moveZ: inp.moveZ,
    attack: inp.attack === true,
    attackHeld: inp.attackHeld,
    heavy: inp.heavy === true,
    dodge: inp.dodge === true,
    flask: inp.flask === true,
    skill: inp.skill === true,
    lock: inp.lock === true,
  });
  if (move !== "free") {
    p.jumpBuffer = 0;
    if (p.dead && (p.mode === "ladder" || p.mode === "ledge" || p.mode === "zipline" || p.mode === "mantle")) toAir(p);
  }
  const free = p.mode === "ground" || p.mode === "lift" || p.mode === "air" || p.mode === "swim";
  if (move === "dodge" && (p.mode === "ground" || p.mode === "lift")) stepDodge(sim, state);
  else if (move !== "free" && free) stepFree(sim, state, STILL);
  else switch (p.mode) {
    case "ladder":
      stepLadder(sim, state, inp);
      break;
    case "ledge":
      stepLedge(sim, state, inp);
      break;
    case "mantle":
      stepMantle(sim, state);
      break;
    case "zipline":
      stepZipline(sim, state, inp);
      break;
    case "drive":
      stepDrive(sim, state, inp);
      break;
    default:
      stepFree(sim, state, inp);
  }
  stepRollingVehicles(sim, state);
  stepTrial(sim, state, inp, modeBefore);
  if (sim.octx) stepObjects(sim.octx, state, { interactHeld: inp.interactHeld });
  stepCombat(sim, state, pcx);
  if (sim.st) {
    stepStory(sim.st, state);
    stepLore(sim.st.story.lore, state);
  }
  if (p.jumpBuffer > 0) p.jumpBuffer -= 1;
}

/* ------------------------------------------------------------------ combat */

/** The input a body standing through an action (or dead) moves by. */
const STILL: Readonly<WorldInput> = NO_INPUT;

/** After everything else: the player's action (strikes land, the flask heals), then the encounters and their foes; a death ends a trial. */
function stepCombat(sim: Sim, state: CampaignWorldState, pcx: CombatCtx = sim.cx): void {
  const p = state.player;
  const wasDead = p.dead;
  stepPlayerCombat(pcx, state);
  if (sim.ec && state.foes.length > 0) stepEncounters(sim.ec, state);
  if (sim.bc && state.bosses.length > 0) stepBosses(sim.bc, state);
  if (p.dead && !wasDead && state.trial.active) endTrial(state, "trial-reset");
}

/** A dodge's roll: moveBody at the dodge's pace along its direction (round vehicles and foes); a roll along the stick turns the body, a backstep doesn't. */
function stepDodge(sim: Sim, state: CampaignWorldState): void {
  const p = state.player;
  const c = p.combat;
  const yaw = p.body.yaw;
  // A backstep (no stick: straight back from the facing) keeps the facing.
  const back = aimToward(c.dodgeX, c.dodgeZ) === (yaw + 128) % 256;
  moveAmongVehicles(sim, state, { ...NO_INPUT, moveX: c.dodgeX, moveZ: c.dodgeZ }, false, sim.dodgeRules);
  if (back) p.body.yaw = yaw;
  p.vx = 0;
  p.vz = 0;
  p.mode = groundMode(sim, state);
}

/**
 * Back at the beacon rested at last (respawnSpot) after a death (or whenever the client asks): out
 * of any vehicle, on your feet with full health and a full set of flasks, the combat kit fresh,
 * and every encounter in a fight (alert, engaged, walking home) back as it was. Cleared camps stay
 * cleared; the foes' other camps are as they were. A "respawn" event.
 */
export function respawnAtBeacon(chapter: ChapterWorld, state: CampaignWorldState): void {
  const sim = simOf(chapter);
  const p = state.player;
  if (state.dialogue && sim.st) closeDialogue(sim.st, state);
  if (state.side.fishing && sim.fish) loseFish(sim.fish, state, "respawn");
  if (p.mode === "drive") leaveVehicle(sim, state, true);
  if (state.trial.active) endTrial(state, "trial-reset");
  releaseLock(state);
  const at = respawnSpot(chapter, state);
  syncWorld(chapter, state);
  placePlayer(sim.world, state, at.x, at.z, at.yaw);
  p.mode = groundMode(sim, state);
  p.hp = sim.objects?.rules.playerMaxHp ?? OBJECT_RULES_V1.playerMaxHp;
  p.dead = false;
  p.attackTicks = 0;
  p.combat = freshPlayerCombat(playerCombatCtx(sim, state).rules);
  p.lock = -1;
  state.inventory.flasks = state.inventory.maxFlasks;
  if (sim.ec && state.foes.length > 0) resetFights(sim.ec, state);
  emit(state, "respawn", state.respawn);
  if (sim.octx) state.focus = objectFocus(sim.octx, state);
  stepStoryFocus(sim, state);
}

/** The encounters' context for a chapter (what encounters.ts's functions take), null for a chapter without encounters. */
export function encountersCtxOf(chapter: ChapterWorld): EncountersCtx | null {
  return simOf(chapter).ec;
}

/** The combat context for a chapter (what combat.ts's functions take). */
export function combatCtxOf(chapter: ChapterWorld): CombatCtx {
  return simOf(chapter).cx;
}

/** The bosses' context for a chapter (what bosses.ts's functions take), null for a chapter without encounters. */
export function bossesCtxOf(chapter: ChapterWorld): BossesCtx | null {
  return simOf(chapter).bc;
}

/** Every elite's and boss's record as the HUD and the client read it (bosses.ts BossView), in state.bosses order. */
export function bossViews(chapter: ChapterWorld, state: CampaignWorldState): BossView[] {
  const bc = simOf(chapter).bc;
  if (!bc || !state.bosses) return [];
  return state.bosses.map((_, k) => bossView(bc, state, k)!);
}

/** The boss bar: the boss (not an elite) in a fight now, nearest the player, or null. */
export function bossBar(chapter: ChapterWorld, state: CampaignWorldState): BossView | null {
  const bc = simOf(chapter).bc;
  if (!bc || !state.bosses) return null;
  const k = activeBoss(bc, state);
  return k >= 0 ? bossView(bc, state, k) : null;
}

/** Marks the encounters whose ids are given cleared (their foes down, no reward): a save restored. */
export function restoreCleared(chapter: ChapterWorld, state: CampaignWorldState, ids: readonly string[]): void {
  const ec = simOf(chapter).ec;
  if (!ec || state.foes.length === 0) return;
  ec.ce.defs.forEach((d, e) => {
    if (ids.includes(d.id)) markCleared(ec, state, e);
  });
}

/* ------------------------------------------------------------------ helpers */

/** Whether a stick (mx, mz) points along (nx, nz) within 45°. */
function stickAlong(mx: number, mz: number, nx: number, nz: number): boolean {
  const dot = mx * nx + mz * nz;
  return dot > 0 && dot * dot * 1_000_000 >= (mx * mx + mz * mz) * 500_000;
}

function emit(state: CampaignWorldState, kind: WorldEventKind, index: number): void {
  state.events.push({ kind, index });
}

function onFeet(b: Body): boolean {
  return b.mode === "land" || b.mode === "wade";
}

/** In the air (or perched), a body can be at (x, z) at height y: on the field, ground no more than a step over it, no movement solid in its height (move.ts airFree). */
function airFree(sim: Sim, x: number, z: number, y: number): boolean {
  const w = sim.world;
  return inside(w.field, x, z) && standY(w, x, z) <= y + sim.stepUp && !blocked(w.colliders, x, z, sim.radius, y, y + sim.height, FLAG.move);
}

/** Whether a body with its feet at y over (x, z) would be inside a movement solid. */
function inSolid(sim: Sim, x: number, z: number, y: number): boolean {
  return blocked(sim.world.colliders, x, z, sim.radius - 1, y, y + sim.height, FLAG.move);
}

/** What a body coming down to about y over (x, z) would stand on: a platform's top, else the ground, water or a solid's top. */
function surfaceNear(sim: Sim, x: number, z: number, y: number): number {
  const cs = sim.world.colliders;
  const p = platformAt(cs, x, z, y, sim.world.rules.topSnapMilli);
  if (p >= 0) return platformTop(cs, p);
  return groundUnder(sim.world, x, z, y + sim.stepUp);
}

function letGo(state: CampaignWorldState, system: RegrabSystem, index: number, ticks: number): void {
  state.player.regrab = { system, index, ticks };
}

function canTake(state: CampaignWorldState, system: RegrabSystem, index: number): boolean {
  const r = state.player.regrab;
  return !(r.ticks > 0 && r.system === system && r.index === index);
}

/** Puts the player in the air (from a let go) with a body mode moveBody understands. */
function toAir(p: PlayerState): void {
  p.mode = "air";
  p.modeData = { kind: "none" };
  p.body.mode = "air";
}

/** Puts the player on its feet at the body's position (moveBody settles its footing on the next tick). */
function toFeet(sim: Sim, state: CampaignWorldState): void {
  const p = state.player;
  p.body.mode = "land";
  p.body.vy = 0;
  p.vx = 0;
  p.vz = 0;
  p.modeData = { kind: "none" };
  p.mode = groundMode(sim, state);
}

/** The lift whose car the body stands on (its feet on the car's floor), or -1. */
function liftUnder(sim: Sim, state: CampaignWorldState): number {
  const b = state.player.body;
  if (!onFeet(b)) return -1;
  for (let i = 0; i < sim.tr.lifts.length; i += 1) {
    const l = sim.tr.lifts[i]!;
    if (b.y === l.bottom + state.lifts[i]!.pos && inArea(l.area, b.x, b.z)) return i;
  }
  return -1;
}

/** ground, lift, swim or air from the body (and the lift under it). */
function groundMode(sim: Sim, state: CampaignWorldState): PlayerMode {
  const p = state.player;
  const b = p.body;
  if (b.mode === "air") {
    p.modeData = { kind: "none" };
    return "air";
  }
  if (b.mode === "swim") {
    p.modeData = { kind: "none" };
    return "swim";
  }
  const lift = liftUnder(sim, state);
  p.modeData = lift >= 0 ? { kind: "lift", lift } : { kind: "none" };
  return lift >= 0 ? "lift" : "ground";
}

/* ------------------------------------------------------------------ on foot, in the air, swimming, on a lift */

function stepFree(sim: Sim, state: CampaignWorldState, inp: WorldInput): void {
  const p = state.player;
  const b = p.body;
  unstick(sim, b);
  const stick = inp.moveX !== 0 || inp.moveZ !== 0;
  const feet = onFeet(b);

  if (inp.interact) {
    const v = vehicleInReach(sim.chapter, state);
    if (v >= 0) {
      enterVehicle(sim, state, v);
      return;
    }
    const t = trialInReach(sim.chapter, state);
    if (t >= 0) {
      startTrial(state, t);
      return;
    }
    const o = sim.octx ? objectFocus(sim.octx, state) : -1;
    const n = talkInReach(sim, state, o);
    if (n >= 0 && pressTalk(sim.st!, state, n)) return;
    if (o >= 0) {
      pressObject(sim.octx!, state, o);
      return;
    }
    const k = castInReach(sim.chapter, state);
    if (k >= 0) {
      startCast(sim.fish!, state, k, -1);
      return;
    }
  }
  if (feet && inp.interact && (liftInteract(sim, state) || zipAttach(sim, state, true) || ladderGrab(sim, state, inp, true) || ledgeGrab(sim, state, inp, "interact"))) {
    if (p.mode !== "ground" && p.mode !== "lift") return;
  }
  if (feet && inp.drop && dropToHang(sim, state)) return;
  if ((feet || b.mode === "swim") && stick && ladderGrab(sim, state, inp, false)) return;
  if (inp.sprint && stick && (b.mode === "air" || (feet && p.jumpBuffer > 0)) && lowMantle(sim, state, inp)) return;

  const wasAir = b.mode === "air";
  if (b.mode === "air" && (p.vx !== 0 || p.vz !== 0)) {
    fly(sim, state, inp);
  } else {
    const jump = feet && p.jumpBuffer > 0;
    moveAmongVehicles(sim, state, inp, jump);
    if (jump) p.jumpBuffer = 0;
  }
  if (b.mode !== "air") {
    p.vx = 0;
    p.vz = 0;
    if (wasAir) emit(state, "land", -1);
  }

  if (b.mode !== "swim" && ledgeGrab(sim, state, inp, b.mode === "air" ? "air" : "ground")) return;
  if (b.mode === "air" && zipAttach(sim, state, false)) return;
  if (onFeet(b) && padLaunch(sim, state)) return;
  p.mode = groundMode(sim, state);
}

/**
 * The talk point an Interact press talks to (an index into story.npcs), or -1: the one in reach
 * (npcs.ts talkFocus) when it outranks object `o` in focus (by priority, then distance; the
 * object on a tie).
 */
function talkInReach(sim: Sim, state: CampaignWorldState, o: number): number {
  if (!sim.st) return -1;
  const n = talkFocus(sim.st.story.npcs, state);
  if (n < 0 || o < 0 || !sim.objects) return n;
  const it = sim.objects.interactables[o]!;
  if (NPC_RULES_V1.priority !== it.priority) return NPC_RULES_V1.priority > it.priority ? n : -1;
  const b = state.player.body;
  const od = (it.pos.x - b.x) * (it.pos.x - b.x) + (it.pos.z - b.z) * (it.pos.z - b.z);
  return talkDistance2(state, n) < od ? n : -1;
}

/**
 * A body that walked off a top's edge drops past the face with its radius still over the top's
 * footprint (moveBody falls straight down, and then refuses every step that leaves it inside the
 * solid, a step shorter than the overlap): it's pushed out to the nearest side of what it's in
 * (the box's nearest face, or a cylinder's rim), at most twice a tick. Nothing else ever starts
 * a tick inside a movement solid, so this changes nothing but that.
 */
function unstick(sim: Sim, b: Body): void {
  const cs = sim.world.colliders;
  const r = sim.radius;
  for (let round = 0; round < 2; round += 1) {
    const i = blockerAt(cs, b.x, b.z, r - 1, b.y, b.y + sim.height, FLAG.move);
    if (i < 0) return;
    const s = cs.solids[i]!;
    let x = b.x;
    let z = b.z;
    if (s.round === 1) {
      const dx = b.x - s.x;
      const dz = b.z - s.z;
      const d = isqrt(dx * dx + dz * dz);
      const out = s.radius + r + 1;
      if (d === 0) x = s.x + out;
      else {
        x = s.x + roundDiv(dx * out, d);
        z = s.z + roundDiv(dz * out, d);
      }
    } else {
      const west = b.x - (s.minX - r - 1);
      const east = s.maxX + r + 1 - b.x;
      const north = b.z - (s.minZ - r - 1);
      const south = s.maxZ + r + 1 - b.z;
      const least = Math.min(west, east, north, south);
      if (least === west) x = s.minX - r - 1;
      else if (least === east) x = s.maxX + r + 1;
      else if (least === north) z = s.minZ - r - 1;
      else z = s.maxZ + r + 1;
    }
    if (!inside(sim.world.field, x, z)) return;
    b.x = x;
    b.z = z;
  }
}

/** A launch in the air: its momentum plus a little steering, then moveBody's fall and landing. */
function fly(sim: Sim, state: CampaignWorldState, inp: WorldInput): void {
  const p = state.player;
  const b = p.body;
  let sx = 0;
  let sz = 0;
  if (inp.moveX !== 0 || inp.moveZ !== 0) {
    [sx, sz] = stickVelocity(inp.moveX, inp.moveZ, roundDiv(sim.t.run * sim.rules.airControlPermille, 1000), sim.stickMax);
    b.yaw = aimToward(inp.moveX, inp.moveZ);
  } else {
    b.yaw = aimToward(p.vx, p.vz);
  }
  const vx = p.vx + sx;
  const vz = p.vz + sz;
  if (vx !== 0 || vz !== 0) {
    if (airFree(sim, b.x + vx, b.z + vz, b.y)) {
      b.x += vx;
      b.z += vz;
    } else if (vx !== 0 && airFree(sim, b.x + vx, b.z, b.y)) {
      b.x += vx;
      p.vz = 0;
    } else if (vz !== 0 && airFree(sim, b.x, b.z + vz, b.y)) {
      b.z += vz;
      p.vx = 0;
    } else {
      p.vx = 0;
      p.vz = 0;
    }
  }
  moveBody(sim.world, b, null, sim.world.rules);
}

/* ------------------------------------------------------------------ jump pads */

function padLaunch(sim: Sim, state: CampaignWorldState): boolean {
  const p = state.player;
  const b = p.body;
  for (let i = 0; i < sim.tr.pads.length; i += 1) {
    const pad = sim.tr.pads[i]!;
    const dx = b.x - pad.x;
    const dz = b.z - pad.z;
    if (dx * dx + dz * dz > pad.radius * pad.radius || Math.abs(b.y - pad.y) > 300) continue;
    // A sealed arena's pads are dead while its fight is on.
    if (sim.bc && state.bosses.length > 0 && sealedAt(sim.bc, state, pad.x, pad.z)) continue;
    // Aimed from where you stand on the disc, so you land on its target wherever you stepped on.
    b.vy = pad.vy;
    b.mode = "air";
    p.vx = roundDiv(pad.to.x - b.x, pad.flightTicks);
    p.vz = roundDiv(pad.to.z - b.z, pad.flightTicks);
    p.jumpBuffer = 0;
    p.mode = "air";
    p.modeData = { kind: "none" };
    b.yaw = aimToward(pad.vx, pad.vz);
    emit(state, "pad-launch", i);
    return true;
  }
  return false;
}

/* ------------------------------------------------------------------ lifts */

function stepLifts(sim: Sim, state: CampaignWorldState): void {
  const b = state.player.body;
  for (let i = 0; i < sim.tr.lifts.length; i += 1) {
    const lift = sim.tr.lifts[i]!;
    const st = state.lifts[i]!;
    const rider = liftUnder(sim, state) === i && (state.player.mode === "ground" || state.player.mode === "lift");
    if (!liftPowered(sim.objects, state, i)) {
      // No power: it stays where it is (an automatic one waits to be stepped on again).
      st.blocked = false;
      st.wait = 0;
      continue;
    }
    if (st.pos === st.goal) {
      st.blocked = false;
      if (!lift.auto) continue;
      if (!rider) {
        st.armed = true;
        st.wait = 0;
      } else if (st.armed) {
        st.wait += 1;
        if (st.wait >= sim.tt.liftAuto) {
          st.goal = st.pos === 0 ? lift.travel : 0;
          st.armed = false;
          st.wait = 0;
          emit(state, "lift-depart", i);
        }
      }
      continue;
    }
    const dy = Math.max(-lift.step, Math.min(lift.step, st.goal - st.pos));
    const floor = lift.bottom + st.pos + dy;
    let crush = false;
    if (rider) {
      crush = dy > 0 && inSolid(sim, b.x, b.z, floor);
    } else if (dy < 0 && state.player.mode !== "zipline") {
      // A body under the car (within its radius of the floor's area) that the car's underside would come down on.
      crush = inArea(lift.area, b.x, b.z, sim.radius - 1) && b.y < floor && b.y + sim.height > floor - sim.rules.liftCarDepthMilli;
    }
    if (crush) {
      if (!st.blocked) emit(state, "lift-blocked", i);
      st.blocked = true;
      continue;
    }
    st.blocked = false;
    st.pos += dy;
    if (rider) b.y += dy;
    if (st.pos === st.goal) emit(state, "lift-arrive", i);
  }
}

/** Interact by a lift: ride a stopped car to its other end, or call the car to the end you stand at. */
function liftInteract(sim: Sim, state: CampaignWorldState): boolean {
  const b = state.player.body;
  const on = liftUnder(sim, state);
  if (on >= 0) {
    const st = state.lifts[on]!;
    if (!liftPowered(sim.objects, state, on)) {
      emit(state, "lift-no-power", on);
      return true;
    }
    if (st.pos !== st.goal) return false;
    st.goal = st.pos === 0 ? sim.tr.lifts[on]!.travel : 0;
    st.armed = false;
    emit(state, "lift-depart", on);
    return true;
  }
  const call = sim.rules.liftCallMilli;
  for (let i = 0; i < sim.tr.lifts.length; i += 1) {
    const lift = sim.tr.lifts[i]!;
    const c = areaCentre(lift.area);
    const dx = b.x - c.x;
    const dz = b.z - c.z;
    if (dx * dx + dz * dz > call * call) continue;
    for (const end of [0, lift.travel]) {
      if (Math.abs(b.y - (lift.bottom + end)) > 1000) continue;
      const st = state.lifts[i]!;
      if (!liftPowered(sim.objects, state, i)) {
        emit(state, "lift-no-power", i);
        return true;
      }
      if (st.goal === end) return false;
      st.goal = end;
      emit(state, "lift-call", i);
      return true;
    }
  }
  return false;
}

/* ------------------------------------------------------------------ ladders */

/**
 * The ladder a body on its feet takes hold of, or -1: walking into its face within reach of its
 * foot (level with it), or on the top walking back out over its head; with Interact, standing there is enough.
 */
function ladderGrab(sim: Sim, state: CampaignWorldState, inp: WorldInput, interact: boolean): boolean {
  const p = state.player;
  const b = p.body;
  const reach2 = sim.rules.ladderReachMilli * sim.rules.ladderReachMilli;
  for (let i = 0; i < sim.tr.ladders.length; i += 1) {
    const l = sim.tr.ladders[i]!;
    if (!canTake(state, "ladder", i)) continue;
    const [nx, nz] = FACE_DIRS[l.facing]!;
    const fx = b.x - l.x;
    const fz = b.z - l.z;
    const foot = fx * fx + fz * fz <= reach2 && Math.abs(b.y - l.bottom) <= sim.stepUp && (interact || stickAlong(inp.moveX, inp.moveZ, -nx, -nz));
    const tx = b.x - l.topX;
    const tz = b.z - l.topZ;
    const head = !foot && tx * tx + tz * tz <= reach2 && b.y === l.top && (interact || stickAlong(inp.moveX, inp.moveZ, nx, nz));
    if (!foot && !head) continue;
    p.mode = "ladder";
    p.modeData = { kind: "ladder", ladder: i };
    b.x = l.x;
    b.z = l.z;
    if (foot) b.y = Math.max(b.y, l.bottom);
    b.vy = 0;
    b.mode = "air";
    p.vx = 0;
    p.vz = 0;
    b.yaw = aimToward(-nx, -nz);
    emit(state, "ladder-grab", i);
    return true;
  }
  return false;
}

/** One tick on a ladder: sprint climbs faster, drop lets go. */
function stepLadder(sim: Sim, state: CampaignWorldState, inp: WorldInput): void {
  const p = state.player;
  const b = p.body;
  const i = (p.modeData as Extract<ModeData, { kind: "ladder" }>).ladder;
  const l = sim.tr.ladders[i]!;
  const [nx, nz] = FACE_DIRS[l.facing]!;
  b.vy = 0;
  if (inp.jump || inp.drop) {
    // Clear the rails when letting go (island: falling against the face looked like a stuck climb).
    const push = sim.radius + 80;
    if (airFree(sim, b.x + nx * push, b.z + nz * push, b.y)) {
      b.x += nx * push;
      b.z += nz * push;
    }
    p.jumpBuffer = 0;
    toAir(p);
    letGo(state, "ladder", i, sim.tt.regrab);
    emit(state, "ladder-let-go", i);
    return;
  }
  const step = inp.sprint ? sim.tt.climbSprint : sim.tt.climb;
  if (stickAlong(inp.moveX, inp.moveZ, -nx, -nz)) b.y += step;
  else if (stickAlong(inp.moveX, inp.moveZ, nx, nz)) b.y -= step;
  else return;
  if (b.y >= l.top) {
    b.x = l.topX;
    b.z = l.topZ;
    b.y = l.top;
    toFeet(sim, state);
    emit(state, "ladder-top", i);
  } else if (b.y <= l.bottom) {
    const footing = footingFor(sim.world, b.x, b.z, l.bottom, probe);
    b.y = footing === FOOTING.none ? l.bottom : probe.y;
    toFeet(sim, state);
    emit(state, "ladder-bottom", i);
  }
}

/* ------------------------------------------------------------------ ledges */

/** Hangs the player from ledge i at t (when the hang is clear), true if it did. */
function hang(sim: Sim, state: CampaignWorldState, i: number, t: number): boolean {
  const l = sim.tr.ledges[i]!;
  const h = ledgePoint(l, t, sim.rules.hangOutMilli);
  const y = l.y - sim.rules.hangDropMilli;
  if (standY(sim.world, h.x, h.z) > y || inSolid(sim, h.x, h.z, y)) return false;
  const p = state.player;
  const b = p.body;
  b.x = h.x;
  b.z = h.z;
  b.y = y;
  b.vy = 0;
  b.mode = "air";
  b.yaw = aimToward(-l.nx, -l.nz);
  p.vx = 0;
  p.vz = 0;
  p.jumpBuffer = 0;
  p.mode = "ledge";
  p.modeData = { kind: "ledge", ledge: i, t, settle: sim.tt.hangSettle };
  emit(state, "ledge-grab", i);
  return true;
}

/**
 * A ledge in front of the body within reach of its hands: in the air (not pushing away from it),
 * walking into it, or Interact. It must be grabLow..grabHigh over the feet, the body in front of
 * it within grabReach and away from its ends.
 */
function ledgeGrab(sim: Sim, state: CampaignWorldState, inp: WorldInput, how: "air" | "ground" | "interact"): boolean {
  const b = state.player.body;
  const r = sim.rules;
  for (let i = 0; i < sim.tr.ledges.length; i += 1) {
    const l = sim.tr.ledges[i]!;
    if (!canTake(state, "ledge", i)) continue;
    const { t, d } = ledgeLocal(l, b.x, b.z);
    if (t < r.ledgeEndMilli || t > l.length - r.ledgeEndMilli || d < 0 || d > r.grabReachMilli) continue;
    const over = l.y - b.y;
    if (over < r.grabLowMilli || over > r.grabHighMilli) continue;
    const into = inp.moveX * -l.nx + inp.moveZ * -l.nz;
    if (how === "air" && into < 0) continue;
    if (how === "ground" && !stickAlong(inp.moveX, inp.moveZ, -l.nx, -l.nz)) continue;
    if (hang(sim, state, i, t)) return true;
  }
  return false;
}

/** Standing on a top by its edge, drop lowers you to hang from it. */
function dropToHang(sim: Sim, state: CampaignWorldState): boolean {
  const b = state.player.body;
  const r = sim.rules;
  for (let i = 0; i < sim.tr.ledges.length; i += 1) {
    const l = sim.tr.ledges[i]!;
    const { t, d } = ledgeLocal(l, b.x, b.z);
    if (t < r.ledgeEndMilli || t > l.length - r.ledgeEndMilli || d > 0 || d < -r.dropHangMilli || Math.abs(b.y - l.y) > 300) continue;
    if (hang(sim, state, i, t)) return true;
  }
  return false;
}

function stepLedge(sim: Sim, state: CampaignWorldState, inp: WorldInput): void {
  const p = state.player;
  const b = p.body;
  const data = p.modeData as Extract<ModeData, { kind: "ledge" }>;
  const l = sim.tr.ledges[data.ledge]!;
  const r = sim.rules;
  b.vy = 0;
  if (data.settle > 0) {
    data.settle -= 1;
    return;
  }
  if (inp.drop || stickAlong(inp.moveX, inp.moveZ, l.nx, l.nz)) {
    toAir(p);
    letGo(state, "ledge", data.ledge, sim.tt.regrab);
    emit(state, "ledge-drop", data.ledge);
    return;
  }
  if (inp.jump || stickAlong(inp.moveX, inp.moveZ, -l.nx, -l.nz)) {
    const top = ledgePoint(l, data.t, -r.mantleInMilli);
    const y = surfaceNear(sim, top.x, top.z, l.y);
    if (Math.abs(y - l.y) <= sim.stepUp && !inSolid(sim, top.x, top.z, y)) {
      p.jumpBuffer = 0;
      startMantle(sim, state, top.x, y, top.z, sim.tt.mantle);
      emit(state, "mantle", data.ledge);
    }
    return;
  }
  const along = inp.moveX * l.tx + inp.moveZ * l.tz;
  const min = (sim.stickMax * 3) / 10;
  if (along > -min && along < min) return;
  const t = Math.max(r.ledgeEndMilli, Math.min(l.length - r.ledgeEndMilli, data.t + (along > 0 ? sim.tt.shimmy : -sim.tt.shimmy)));
  const h = ledgePoint(l, t, r.hangOutMilli);
  if (t === data.t || inSolid(sim, h.x, h.z, b.y) || standY(sim.world, h.x, h.z) > b.y) return;
  data.t = t;
  b.x = h.x;
  b.z = h.z;
}

/* ------------------------------------------------------------------ mantling */

function startMantle(sim: Sim, state: CampaignWorldState, x: number, y: number, z: number, ticks: number): void {
  const p = state.player;
  const b = p.body;
  p.mode = "mantle";
  p.modeData = { kind: "mantle", fromX: b.x, fromY: b.y, fromZ: b.z, toX: x, toY: y, toZ: z, tick: 0, ticks };
  b.vy = 0;
  b.mode = "air";
  p.vx = 0;
  p.vz = 0;
  if (x !== b.x || z !== b.z) b.yaw = aimToward(x - b.x, z - b.z);
}

/** Rises at the face for the first 60% of the mantle, then steps in over the top. */
function stepMantle(sim: Sim, state: CampaignWorldState): void {
  const p = state.player;
  const b = p.body;
  const d = p.modeData as Extract<ModeData, { kind: "mantle" }>;
  d.tick += 1;
  const rise = Math.max(1, Math.ceil((d.ticks * 6) / 10));
  if (d.tick <= rise) {
    b.x = d.fromX;
    b.z = d.fromZ;
    b.y = d.fromY + Math.trunc(((d.toY - d.fromY) * d.tick) / rise);
  } else {
    const k = d.tick - rise;
    const n = Math.max(1, d.ticks - rise);
    b.y = d.toY;
    b.x = d.fromX + Math.trunc(((d.toX - d.fromX) * k) / n);
    b.z = d.fromZ + Math.trunc(((d.toZ - d.fromZ) * k) / n);
  }
  if (d.tick >= d.ticks) {
    b.x = d.toX;
    b.y = d.toY;
    b.z = d.toZ;
    toFeet(sim, state);
    emit(state, "mantle-done", -1);
  }
}

/**
 * A sprint-jump into something low (no more than lowWallMilli over the ground under you, and
 * over a step above your feet) climbs onto it, if there is room on its top.
 */
function lowMantle(sim: Sim, state: CampaignWorldState, inp: WorldInput): boolean {
  const b = state.player.body;
  const cs = sim.world.colliders;
  const [ux, uz] = stickVelocity(inp.moveX, inp.moveZ, 1000, sim.stickMax);
  const reach = sim.radius + 200;
  const i = blockerAt(cs, b.x + roundDiv(ux * reach, 1000), b.z + roundDiv(uz * reach, 1000), 0, b.y + sim.stepUp, b.y + sim.height, FLAG.move);
  if (i < 0) return false;
  const top = solidTop(cs, i);
  // The floor you're on (a deck counts), or in the air the one under you.
  const ground = onFeet(b) ? b.y : footingFor(sim.world, b.x, b.z, b.y, probe) !== FOOTING.none ? probe.y : groundUnder(sim.world, b.x, b.z, b.y);
  if (top - ground > sim.rules.lowWallMilli || top - b.y > sim.rules.lowWallMilli || top <= b.y + sim.stepUp) return false;
  const tx = b.x + roundDiv(ux * (reach + 300), 1000);
  const tz = b.z + roundDiv(uz * (reach + 300), 1000);
  if (groundUnder(sim.world, tx, tz, top) !== top || inSolid(sim, tx, tz, top)) return false;
  state.player.jumpBuffer = 0;
  startMantle(sim, state, tx, top, tz, sim.tt.lowMantle);
  emit(state, "mantle", -1);
  return true;
}

/* ------------------------------------------------------------------ ziplines */

/** Attaches at a line's start: on your feet with Interact (level with its floor), or in the air by it (a jump into it). */
function zipAttach(sim: Sim, state: CampaignWorldState, interact: boolean): boolean {
  const p = state.player;
  const b = p.body;
  const reach = sim.rules.zipAttachMilli;
  for (let i = 0; i < sim.tr.ziplines.length; i += 1) {
    const z = sim.tr.ziplines[i]!;
    if (!canTake(state, "zipline", i)) continue;
    const dx = b.x - z.a.x;
    const dz = b.z - z.a.z;
    if (dx * dx + dz * dz > reach * reach) continue;
    if (interact ? Math.abs(b.y - z.a.y) > 1000 : b.y < z.a.y - 300 || b.y > z.a.y + 2500) continue;
    const at = zipPoint(z, 0);
    b.x = at.x;
    b.z = at.z;
    b.y = zipFeetY(z, 0, sim.rules.zipLiftMilli);
    b.vy = 0;
    b.mode = "air";
    b.yaw = aimToward(z.b.x - z.a.x, z.b.z - z.a.z);
    p.vx = 0;
    p.vz = 0;
    p.jumpBuffer = 0;
    p.mode = "zipline";
    p.modeData = { kind: "zipline", line: i, s: 0, speed: sim.rules.zipEntryMilliPerSecond };
    emit(state, "zip-attach", i);
    return true;
  }
  return false;
}

function stepZipline(sim: Sim, state: CampaignWorldState, inp: WorldInput): void {
  const p = state.player;
  const b = p.body;
  const d = p.modeData as Extract<ModeData, { kind: "zipline" }>;
  const z = sim.tr.ziplines[d.line]!;
  const r = sim.rules;
  const hz = sim.world.rules.tickHz;
  const L = z.length;
  if (inp.jump || inp.drop) {
    // Let go with the line's momentum: along it at its speed, and down its slope here.
    const a = z.a.y + r.zipLiftMilli;
    const slopePermille = roundDiv(((z.b.y - a) * L - 4 * z.sag * L + 8 * z.sag * d.s) * 1000, L * L);
    p.vx = roundDiv(d.speed * (z.b.x - z.a.x), hz * L);
    p.vz = roundDiv(d.speed * (z.b.z - z.a.z), hz * L);
    b.vy = roundDiv(d.speed * slopePermille, 1000 * hz);
    p.jumpBuffer = 0;
    toAir(p);
    letGo(state, "zipline", d.line, sim.tt.regrab);
    emit(state, "zip-let-go", d.line);
    return;
  }
  // Speed up toward the top speed, but never faster than lets it brake to the end speed by the end.
  const remaining = L - d.s;
  const brake = isqrt(r.zipEndMilliPerSecond * r.zipEndMilliPerSecond + 2 * r.zipBrakeMilliPerSecond2 * remaining);
  d.speed = Math.min(r.zipMaxMilliPerSecond, d.speed + roundDiv(r.zipAccelMilliPerSecond2, hz), brake);
  d.s += Math.max(1, roundDiv(d.speed, hz));
  if (d.s >= L) {
    b.x = z.b.x;
    b.z = z.b.z;
    b.y = z.b.y;
    toFeet(sim, state);
    emit(state, "zip-end", d.line);
    return;
  }
  const at = zipPoint(z, d.s);
  b.x = at.x;
  b.z = at.z;
  b.y = zipFeetY(z, d.s, r.zipLiftMilli);
  b.vy = 0;
}

/* ------------------------------------------------------------------ vehicles */

/** Every vehicle's shape where it is now, by index. */
function vehicleShapes(sim: Sim, state: CampaignWorldState): VehicleShape[] {
  return state.vehicles.map((v) => vehicleShape(sim.vr, v));
}

/**
 * The vehicle (an index into state.vehicles) an Interact press would get the player into, or -1:
 * the player on its feet on the ground (not in the air, on a ladder, a ledge, a lift or a line)
 * or, for a boat, swimming; the nearest vehicle nobody drives and nobody has wrecked whose side
 * (its capsule's rim) is within enterReachMilli of the body's centre, its y within
 * enterRiseMilli of the body's feet (a boat: boatEnterRiseMilli), the lowest index on a tie.
 * The HUD's "Drive [E]" prompt shows from this.
 */
export function vehicleInReach(chapter: ChapterWorld, state: CampaignWorldState): number {
  const vr = simOf(chapter).vr;
  const p = state.player;
  const b = p.body;
  const swimming = p.mode === "swim" && b.mode === "swim";
  if (!swimming && !(p.mode === "ground" && onFeet(b))) return -1;
  let best = -1;
  let bestD = 0;
  for (let i = 0; i < state.vehicles.length; i += 1) {
    const v = state.vehicles[i]!;
    if (v.driven || v.wrecked) continue;
    const spec = vehicleSpec(vr, v.kind);
    const boat = spec.medium === "water";
    if (swimming && !boat) continue;
    if (Math.abs(v.y - b.y) > (boat ? vr.boatEnterRiseMilli : vr.enterRiseMilli)) continue;
    const bound = spec.spineMilli + spec.radiusMilli + vr.enterReachMilli;
    if (Math.abs(b.x - v.x) > bound || Math.abs(b.z - v.z) > bound) continue;
    const d = rimDistance(vehicleShape(vr, v), b.x, b.z);
    if (d > vr.enterReachMilli || (best >= 0 && d >= bestD)) continue;
    best = i;
    bestD = d;
  }
  return best;
}

/** The driver sits at the vehicle's centre, looking along it. */
function seat(p: PlayerState, v: VehicleState): void {
  const b = p.body;
  b.x = v.x;
  b.y = v.y;
  b.z = v.z;
  b.vy = 0;
  b.mode = "land";
  b.yaw = headingAimStep(v.heading);
}

function enterVehicle(sim: Sim, state: CampaignWorldState, i: number): void {
  const p = state.player;
  const v = state.vehicles[i]!;
  v.driven = true;
  p.mode = "drive";
  p.modeData = { kind: "drive", vehicle: i };
  p.vx = 0;
  p.vz = 0;
  p.jumpBuffer = 0;
  seat(p, v);
  emit(state, "vehicle-enter", i);
}

/**
 * Gets the driver out to the vehicle's exit spot (open-world vehicleExitSpot: its left, its
 * right, behind, ahead, the corners; a boat further out, then into the water). Thrown out of a
 * wreck it always lands somewhere: further out, else the nearest clear spot. False (it stays
 * in) when there's no room to get out.
 */
function leaveVehicle(sim: Sim, state: CampaignWorldState, thrown: boolean): boolean {
  const p = state.player;
  const b = p.body;
  const i = (p.modeData as Extract<ModeData, { kind: "drive" }>).vehicle;
  const v = state.vehicles[i]!;
  const ctx: VehicleContext = { shapes: vehicleShapes(sim, state), self: i };
  let spot = vehicleExitSpot(sim.world, sim.vr, v, ctx, thrown);
  if (!spot && thrown) {
    const c = clearSpot(sim.world, v.x, v.z);
    if (c) spot = { x: c.x, y: standY(sim.world, c.x, c.z), z: c.z, footing: "land" };
  }
  if (!spot) return false;
  v.driven = false;
  v.steer = 0;
  b.x = spot.x;
  b.y = spot.y;
  b.z = spot.z;
  b.vy = 0;
  b.mode = spot.footing === "swim" ? "swim" : spot.footing === "wade" ? "wade" : "land";
  p.vx = 0;
  p.vz = 0;
  p.mode = groundMode(sim, state);
  emit(state, "vehicle-exit", i);
  // Out of the car: a driving trial resets.
  if (state.trial.active && sim.chapter.trials[state.trial.id]?.drive) endTrial(state, "trial-reset");
  return true;
}

/** One tick in the driver's seat: Interact gets out; otherwise the stick drives (see the file comment). */
function stepDrive(sim: Sim, state: CampaignWorldState, inp: WorldInput): void {
  const p = state.player;
  const i = (p.modeData as Extract<ModeData, { kind: "drive" }>).vehicle;
  const v = state.vehicles[i]!;
  p.jumpBuffer = 0;
  if (inp.interact) {
    // In a driving trial's start ring: start it; in a shoal in a boat: cast; else get out.
    const t = driveTrialInReach(sim.chapter, state);
    const k = t >= 0 ? -1 : castInReach(sim.chapter, state);
    if (t >= 0) startTrial(state, t);
    else if (k >= 0) startCast(sim.fish!, state, k, i);
    else if (leaveVehicle(sim, state, false)) return;
  }
  const still = state.side.fishing !== null;
  const controls = still ? { throttle: 0, steer: 0, boost: false, handbrake: false } : { throttle: inp.moveZ, steer: inp.moveX, boost: inp.sprint, handbrake: inp.handbrake === true || inp.jump };
  const before = v.speed;
  const ctx: VehicleContext = { shapes: vehicleShapes(sim, state), self: i };
  if (sim.st && state.story.npcs.length > 0) ctx.blocks = (next, prev) => crewInWay(sim, state, next, prev);
  const hit = stepVehicle(sim.world, sim.vr, v, controls, ctx);
  afterHit(sim, state, i, hit, before);
  if (p.mode === "drive") seat(p, v);
}

/** Vehicles nobody drives that are still rolling brake to a stop (stopping at the player rather than run it over). */
function stepRollingVehicles(sim: Sim, state: CampaignWorldState): void {
  for (let i = 0; i < state.vehicles.length; i += 1) {
    const v = state.vehicles[i]!;
    if (v.driven || v.wrecked || v.speed === 0) continue;
    const ctx: VehicleContext = { shapes: vehicleShapes(sim, state), self: i, blocks: (next, prev) => bodyInWay(sim, state, next, prev) || crewInWay(sim, state, next, prev) };
    const before = v.speed;
    afterHit(sim, state, i, stepVehicle(sim.world, sim.vr, v, null, ctx), before);
  }
}

/** Whether the player on foot is in the way of a vehicle moving from `prev` to `next`: inside its capsule (grown by the body's radius) there, and nearer than before. */
function bodyInWay(sim: Sim, state: CampaignWorldState, next: VehicleShape, prev: VehicleShape): boolean {
  const p = state.player;
  if (p.mode === "drive") return false;
  const b = p.body;
  if (!levelWith(next, b.y, sim.height)) return false;
  const reach = next.radius + sim.radius;
  const d2 = spineDistance2(next, b.x, b.z);
  return d2 < reach * reach && d2 < spineDistance2(prev, b.x, b.z);
}

/**
 * What a vehicle's hit did: crash damage (a solid counts as wallRamMass; another vehicle stops too),
 * and the events. A crate or a barrel rammed at RAM_EVENT_MILLI_PER_SECOND or more gives way (it
 * breaks, or is knocked over and lit): the vehicle takes no damage and keeps ramKeepPermille of the
 * speed it had (`before`: its speed when the tick began, for the way it was going).
 */
function afterHit(sim: Sim, state: CampaignWorldState, i: number, hit: VehicleHit, before: number): void {
  if (hit.impact <= 0) return;
  const vr = sim.vr;
  const v = state.vehicles[i]!;
  if (hit.solid >= 0 && sim.octx && hit.impact >= RAM_EVENT_MILLI_PER_SECOND && breakableSolid(sim.objects, hit.solid)) {
    state.events.push({ kind: "ram", index: i, target: sim.world.colliders.solids[hit.solid]!.tag, speed: hit.impact, damage: 0 });
    ramObject(sim.octx, state, hit.solid);
    const had = isqrt(v.speed * v.speed + hit.impact * hit.impact);
    v.speed = (before < 0 ? -1 : 1) * roundDiv(had * sim.octx.objects.rules.ramKeepPermille, 1000) + 0;
    return;
  }
  if (hit.solid >= 0) {
    const damage = crashDamage(vr, hit.impact, vr.wallRamMass);
    if (hit.impact >= RAM_EVENT_MILLI_PER_SECOND) state.events.push({ kind: "ram", index: i, target: sim.world.colliders.solids[hit.solid]!.tag, speed: hit.impact, damage });
    damageVehicle(sim, state, i, damage);
  } else if (hit.vehicle >= 0) {
    const o = state.vehicles[hit.vehicle]!;
    o.speed = 0;
    const toSelf = crashDamage(vr, hit.impact, vehicleSpec(vr, o.kind).ramMass);
    const toOther = o.wrecked ? 0 : crashDamage(vr, hit.impact, vehicleSpec(vr, v.kind).ramMass);
    if (hit.impact >= RAM_EVENT_MILLI_PER_SECOND) state.events.push({ kind: "crash", index: i, target: hit.vehicle, speed: hit.impact, damage: toSelf });
    damageVehicle(sim, state, hit.vehicle, toOther);
    damageVehicle(sim, state, i, toSelf);
  } else if (hit.terrain && vehicleSpec(vr, v.kind).medium === "water" && hit.impact >= BEACH_EVENT_MILLI_PER_SECOND) {
    state.events.push({ kind: "beach", index: i, speed: hit.impact });
  }
}

function damageVehicle(sim: Sim, state: CampaignWorldState, i: number, loss: number): void {
  const v = state.vehicles[i]!;
  if (loss <= 0 || v.wrecked) return;
  v.health = Math.max(0, v.health - loss);
  if (v.health > 0) return;
  v.wrecked = true;
  v.speed = 0;
  v.steer = 0;
  emit(state, "wreck", i);
  if (v.driven) leaveVehicle(sim, state, true);
}

/**
 * moveBody, but a body on foot never walks into a vehicle: a step
 * that ends inside one's capsule (grown by the body's radius, at its level) and nearer its spine
 * is undone and taken again with the stick along the vehicle's side (it slides round it), or not
 * at all. A body already inside one (it landed there) can always walk out.
 */
function moveAmongVehicles(sim: Sim, state: CampaignWorldState, inp: WorldInput, jump: boolean, rules: Readonly<OpenWorldRules> = sim.world.rules): void {
  const b = state.player.body;
  const before: Body = { ...b };
  moveBody(sim.world, b, { dx: inp.moveX, dz: inp.moveZ, sprint: inp.sprint, jump }, rules);
  const hit = vehicleWalkedInto(sim, state, before);
  if (!hit) {
    moveAmongFoes(sim, state, inp, jump, rules, before);
    moveAmongCrew(sim, state, inp, jump, rules, before);
    return;
  }
  Object.assign(b, before);
  // The stick along the vehicle's side: its part toward the vehicle (from the nearest point of the spine) taken off.
  const [px, pz] = spineNearest(hit, before.x, before.z);
  const nx = before.x - px;
  const nz = before.z - pz;
  const n2 = nx * nx + nz * nz;
  const into = inp.moveX * nx + inp.moveZ * nz;
  let dx = 0;
  let dz = 0;
  if (n2 > 0 && into < 0) {
    dx = inp.moveX - roundDiv(into * nx, n2);
    dz = inp.moveZ - roundDiv(into * nz, n2);
  }
  moveBody(sim.world, b, { dx, dz, sprint: inp.sprint, jump }, rules);
  if (vehicleWalkedInto(sim, state, before)) {
    Object.assign(b, before);
    moveBody(sim.world, b, { dx: 0, dz: 0, sprint: false, jump }, rules);
  }
}

/**
 * The same for foes (circles of their radius): a step that ends in a live foe's room and nearer
 * it is taken again along its side, or not at all.
 */
function moveAmongFoes(sim: Sim, state: CampaignWorldState, inp: WorldInput, jump: boolean, rules: Readonly<OpenWorldRules>, before: Body): void {
  const i = foeWalkedInto(sim, state, before);
  if (i < 0) return;
  const b = state.player.body;
  const f = state.foes[i]!;
  Object.assign(b, before);
  const nx = before.x - f.x;
  const nz = before.z - f.z;
  const n2 = nx * nx + nz * nz;
  const into = inp.moveX * nx + inp.moveZ * nz;
  let dx = 0;
  let dz = 0;
  if (n2 > 0 && into < 0) {
    dx = inp.moveX - roundDiv(into * nx, n2);
    dz = inp.moveZ - roundDiv(into * nz, n2);
  }
  moveBody(sim.world, b, { dx, dz, sprint: inp.sprint, jump }, rules);
  if (foeWalkedInto(sim, state, before) >= 0 || vehicleWalkedInto(sim, state, before)) {
    Object.assign(b, before);
    moveBody(sim.world, b, { dx: 0, dz: 0, sprint: false, jump }, rules);
  }
}

/**
 * The same for the crew (story.ts talk points with a body: npcs.ts npcWalkedInto): a step that
 * ends in a crew member's room and nearer them is taken again along their side, or not at all.
 */
function moveAmongCrew(sim: Sim, state: CampaignWorldState, inp: WorldInput, jump: boolean, rules: Readonly<OpenWorldRules>, before: Body): void {
  if (!sim.st || state.story.npcs.length === 0) return;
  const npcs = sim.st.story.npcs;
  const b = state.player.body;
  const i = npcWalkedInto(npcs, state, b.x, b.y, b.z, before.x, before.z, sim.radius, sim.height);
  if (i < 0) return;
  const n = state.story.npcs[i]!;
  Object.assign(b, before);
  const nx = before.x - n.x;
  const nz = before.z - n.z;
  const n2 = nx * nx + nz * nz;
  const into = inp.moveX * nx + inp.moveZ * nz;
  let dx = 0;
  let dz = 0;
  if (n2 > 0 && into < 0) {
    dx = inp.moveX - roundDiv(into * nx, n2);
    dz = inp.moveZ - roundDiv(into * nz, n2);
  }
  moveBody(sim.world, b, { dx, dz, sprint: inp.sprint, jump }, rules);
  if (npcWalkedInto(npcs, state, b.x, b.y, b.z, before.x, before.z, sim.radius, sim.height) >= 0 || foeWalkedInto(sim, state, before) >= 0 || vehicleWalkedInto(sim, state, before)) {
    Object.assign(b, before);
    moveBody(sim.world, b, { dx: 0, dz: 0, sprint: false, jump }, rules);
  }
}

/** Whether a crew member stands in the way of a vehicle moving from `prev` to `next` (inside its capsule grown by their radius, at their level, and nearer than before). */
function crewInWay(sim: Sim, state: CampaignWorldState, next: VehicleShape, prev: VehicleShape): boolean {
  if (!sim.st) return false;
  const npcs = sim.st.story.npcs;
  const r = NPC_RULES_V1.bodyRadiusMilli;
  for (let i = 0; i < npcs.length; i += 1) {
    const n = state.story.npcs[i]!;
    if (!npcs[i]!.body || n.spot < 0 || !levelWith(next, n.y, NPC_RULES_V1.bodyHeightMilli)) continue;
    const reach = next.radius + r;
    const d2 = spineDistance2(next, n.x, n.z);
    if (d2 < reach * reach && d2 < spineDistance2(prev, n.x, n.z)) return true;
  }
  return false;
}

/** The live foe whose room (its radius plus the body's) the body moved into from `before` and nearer it, or -1. */
function foeWalkedInto(sim: Sim, state: CampaignWorldState, before: Body): number {
  const b = state.player.body;
  if (state.foes.length === 0 || (b.x === before.x && b.z === before.z)) return -1;
  const fr = sim.cx.foeRules;
  for (let i = 0; i < state.foes.length; i += 1) {
    const f = state.foes[i]!;
    if (!foeLive(f) || !sim.cx.present(state, i)) continue;
    const room = fr[f.kind].radiusMilli + sim.radius;
    const dx = b.x - f.x;
    const dz = b.z - f.z;
    if (Math.abs(dx) >= room || Math.abs(dz) >= room) continue;
    const fc = f.y + fr[f.kind].centreMilli;
    if (Math.abs(fc - (b.y + 900)) >= sim.height) continue;
    const now = dx * dx + dz * dz;
    const was = (before.x - f.x) * (before.x - f.x) + (before.z - f.z) * (before.z - f.z);
    if (now < room * room && now < was) return i;
  }
  return -1;
}

/** The shape of the vehicle the body moved into from `before` (inside its capsule grown by the body's radius, at its level, and nearer its spine), or null. */
function vehicleWalkedInto(sim: Sim, state: CampaignWorldState, before: Body): VehicleShape | null {
  const b = state.player.body;
  if (b.x === before.x && b.z === before.z) return null;
  for (const v of state.vehicles) {
    const spec = vehicleSpec(sim.vr, v.kind);
    const reach = spec.radiusMilli + sim.radius;
    const bound = spec.spineMilli + reach;
    if (Math.abs(b.x - v.x) >= bound || Math.abs(b.z - v.z) >= bound) continue;
    const s = vehicleShape(sim.vr, v);
    if (!levelWith(s, b.y, sim.height)) continue;
    const d2 = spineDistance2(s, b.x, b.z);
    if (d2 < reach * reach && d2 < spineDistance2(s, before.x, before.z)) return s;
  }
  return null;
}

/* ------------------------------------------------------------------ trials */

/**
 * The trial (an index into chapter.trials) whose start marker an Interact press would start, or
 * -1: the player on its feet on the ground with the marker within startReachMilli (and no vehicle
 * in reach: getting in comes first). The HUD's "Start course [E]" prompt shows from this.
 */
export function trialInReach(chapter: ChapterWorld, state: CampaignWorldState): number {
  const p = state.player;
  const b = p.body;
  if (p.mode !== "ground" || !onFeet(b) || !chapter.trials || chapter.trials.length === 0) return -1;
  return trialStartAt(chapter.trials, b.x, b.y, b.z);
}

/**
 * The driving trial (an index into chapter.trials) whose start ring an Interact press at the wheel
 * would start, or -1: a course that allows the vehicle, the vehicle nearly stopped in its ring.
 * The HUD's "Start trial [E]" prompt shows from this (focusFor).
 */
export function driveTrialInReach(chapter: ChapterWorld, state: CampaignWorldState): number {
  const p = state.player;
  if (p.mode !== "drive" || p.modeData.kind !== "drive" || !chapter.trials || chapter.trials.length === 0 || state.side?.fishing) return -1;
  const v = state.vehicles[p.modeData.vehicle];
  if (!v || v.wrecked) return -1;
  return driveTrialStartAt(chapter.trials, v.kind, v.x, v.y, v.z, v.speed);
}

function startTrial(state: CampaignWorldState, i: number): void {
  const t = state.trial;
  const best = trialBest(state, i);
  const last = t.id === i ? t.lastTicks : -1;
  state.trial = { id: i, active: true, next: 0, startTick: state.tick, bestTicks: best, lastTicks: last };
  emit(state, "trial-start", i);
}

function endTrial(state: CampaignWorldState, kind: "trial-reset" | "trial-quit"): void {
  const t = state.trial;
  t.active = false;
  t.next = 0;
  emit(state, kind, t.id);
}

/** The modes a drop press does something in (lets go of a hold); anywhere else an unused drop quits a trial. */
const DROP_LETS_GO: ReadonlySet<PlayerMode> = new Set(["ladder", "ledge", "zipline"]);

/** After everything else this tick: the next checkpoint, the finish, off course, a quit. */
function stepTrial(sim: Sim, state: CampaignWorldState, inp: WorldInput, modeBefore: PlayerMode): void {
  const t = state.trial;
  if (!t.active) return;
  const course = sim.chapter.trials[t.id];
  if (!course) {
    t.active = false;
    return;
  }
  const p = state.player;
  // A driving course is driven: out of the car (a respawn, a teleport), it resets.
  if (course.drive && p.mode !== "drive") {
    endTrial(state, "trial-reset");
    return;
  }
  // A drop that let go of nothing and hung from nothing (on your feet with no edge, swimming, in the air, at the wheel).
  if (inp.drop && !DROP_LETS_GO.has(modeBefore) && p.mode !== "ledge") {
    endTrial(state, "trial-quit");
    return;
  }
  const b = p.body;
  const cp = course.checkpoints[t.next];
  if (cp && throughCheckpoint(cp, b.x, b.y, b.z)) {
    state.events.push({ kind: "trial-checkpoint", index: t.next, target: t.id });
    t.next += 1;
    if (t.next >= course.checkpoints.length) {
      const ticks = state.tick - t.startTick;
      const before = trialBest(state, t.id);
      t.lastTicks = ticks;
      t.bestTicks = t.bestTicks < 0 ? ticks : Math.min(t.bestTicks, ticks);
      t.active = false;
      state.events.push({ kind: "trial-finish", index: t.id, ticks });
      recordTrial(sim.chapter.trials, state, t.id, ticks, before);
    }
    return;
  }
  if (offCourse(course, t.next, b.x, b.y, b.z)) endTrial(state, "trial-reset");
}

/* ------------------------------------------------------------------ world objects: the HUD's focus, fast travel, respawn */

/** What an Interact press would do now (focusFor). */
export type Focus =
  | { kind: "vehicle"; index: number; prompt: "Drive" | "Sail" }
  | { kind: "trial"; index: number; prompt: "Start course" | "Restart course" | "Start trial" | "Restart trial" }
  | {
      kind: "fish";
      /** An index into chapter.fishing.shoals. */
      index: number;
      id: string;
      /** The shoal's name ("Pier shallows"). */
      name: string;
      prompt: "Cast";
    }
  | {
      kind: "talk";
      /** An index into chapter.story.npcs. */
      index: number;
      id: string;
      /** Its name ("Pema") and its prompt ("Talk", "Use workbench"). */
      name: string;
      prompt: string;
    }
  | {
      kind: "object";
      /** An index into chapter.objects.interactables. */
      index: number;
      id: string;
      object: InteractableKind;
      prompt: string;
      /** Pressing only says `prompt` (its lockedPrompt). */
      locked: boolean;
      /** A hold's progress (ticks held of holdTicks; 0 of 0 for a press). */
      held: number;
      holdTicks: number;
    };

/**
 * What an Interact press would do now, in the sim's order (stepFree): get into the vehicle in
 * reach ("Drive", "Sail"), start the trial whose marker is in reach, use the interactable in
 * focus (its prompt: "Open gate", "Pull lever", "Turn valve", "Search cache", "Play audio log",
 * "Light beacon", "Rest at beacon", or a locked one's line), or talk to the talk point in reach
 * when it outranks that object ("Talk", "Use workbench", "Restore the beacon"), or cast to the
 * shoal in reach ("Cast"). At the wheel: start the driving trial whose ring the vehicle is
 * stopped in ("Start trial", "Restart trial"), or (a boat) cast. Null in a conversation, with a
 * line out, or when none of those: the HUD falls back to the traversal's prompts (ladders,
 * ziplines, lifts, ledges: the client's traversal-view.ts) and, at the wheel, "Get out".
 */
export function focusFor(chapter: ChapterWorld, state: CampaignWorldState): Focus | null {
  const sim = simOf(chapter);
  if (state.dialogue || state.side?.fishing) return null;
  if (state.player.mode === "drive") {
    const dt = driveTrialInReach(chapter, state);
    if (dt >= 0) return { kind: "trial", index: dt, prompt: state.trial.active && state.trial.id === dt ? "Restart trial" : "Start trial" };
    const k = castInReach(chapter, state);
    return k >= 0 ? fishFocus(sim, k) : null;
  }
  const v = vehicleInReach(chapter, state);
  if (v >= 0) return { kind: "vehicle", index: v, prompt: state.vehicles[v]!.kind === "boat" ? "Sail" : "Drive" };
  const t = trialInReach(chapter, state);
  if (t >= 0) return { kind: "trial", index: t, prompt: state.trial.active && state.trial.id === t ? "Restart course" : "Start course" };
  const f = sim.octx ? objectFocus(sim.octx, state) : -1;
  const n = talkInReach(sim, state, f);
  if (n >= 0) {
    const npc = sim.st!.story.npcs[n]!;
    return { kind: "talk", index: n, id: npc.id, name: npc.name, prompt: npcPrompt(npc, state) };
  }
  if (f < 0 || !sim.octx || !sim.objects) {
    const k = castInReach(chapter, state);
    return k >= 0 ? fishFocus(sim, k) : null;
  }
  const it = sim.objects.interactables[f]!;
  const holding = state.hold.target === f;
  return {
    kind: "object",
    index: f,
    id: it.id,
    object: it.kind,
    prompt: objectPrompt(sim.objects, state, f),
    locked: objectLocked(sim.objects, state, f),
    held: holding ? state.hold.ticks : 0,
    holdTicks: it.holdTicks ?? 0,
  };
}

function fishFocus(sim: Sim, k: number): Focus {
  const s = sim.fish!.shoals[k]!;
  return { kind: "fish", index: k, id: s.id, name: s.name, prompt: "Cast" };
}

/**
 * The shoal (an index into chapter.fishing.shoals) an Interact press would cast to now, or -1:
 * fishing allowed (its `requires`), no line out, no trial or conversation, alive; on your feet on
 * the ground or a deck above the water with a "pier" shoal's centre within castReachMilli and in
 * front of you (FACING_CONE); or at the wheel of a boat going no faster than
 * castSpeedMilliPerSecond with its centre within a shoal's radius. The nearest on a tie.
 */
export function castInReach(chapter: ChapterWorld, state: CampaignWorldState): number {
  const fish = chapter.fishing;
  const p = state.player;
  if (!fish || state.side?.fishing || state.trial.active || state.dialogue || p.dead) return -1;
  if (fish.requires && !checkCondition(fish.requires, state)) return -1;
  const r = fish.rules;
  let best = -1;
  let bestD = 0;
  if (p.mode === "drive") {
    if (p.modeData.kind !== "drive") return -1;
    const v = state.vehicles[p.modeData.vehicle];
    if (!v || v.kind !== "boat" || Math.abs(v.speed) > r.castSpeedMilliPerSecond) return -1;
    fish.shoals.forEach((s, k) => {
      const d = (s.x - v.x) * (s.x - v.x) + (s.z - v.z) * (s.z - v.z);
      if (d > s.radius * s.radius || (best >= 0 && d >= bestD)) return;
      best = k;
      bestD = d;
    });
    return best;
  }
  if (!freeOnFeet(state)) return -1;
  const b = p.body;
  if (b.y < chapter.world.waterMilli) return -1;
  const reach2 = r.castReachMilli * r.castReachMilli;
  fish.shoals.forEach((s, k) => {
    if (s.from !== "pier") return;
    const dx = s.x - b.x;
    const dz = s.z - b.z;
    const d = dx * dx + dz * dz;
    if (d > reach2 || (best >= 0 && d >= bestD)) return;
    if (d > 300 * 300 && aimGap(aimToward(dx, dz), b.yaw) > FACING_CONE) return;
    best = k;
    bestD = d;
  });
  return best;
}

/** Whether beacon k (chapter.spawns.beacons, or its id) is lit: fast travel goes there. */
export function beaconLit(chapter: ChapterWorld, state: CampaignWorldState, beacon: number | string): boolean {
  const o = chapter.objects;
  if (!o) return false;
  const k = typeof beacon === "number" ? beacon : o.beacons.findIndex((b) => b.id === beacon);
  const b = o.beacons[k];
  return b !== undefined && state.props.used[b.interactable] === 1;
}

/**
 * Fast travel to a lit beacon (an index into chapter.spawns.beacons, or its id): the player is put
 * on its feet at the beacon's spot. Not at the wheel, in a trial, holding on (a ladder, a ledge,
 * a line, a mantle, in the air) or in a sealed boss fight. True when it went.
 */
export function fastTravel(chapter: ChapterWorld, state: CampaignWorldState, beacon: number | string): boolean {
  const sim = simOf(chapter);
  const o = sim.objects;
  if (!o || !sim.octx) return false;
  const k = typeof beacon === "number" ? beacon : o.beacons.findIndex((b) => b.id === beacon);
  const b = o.beacons[k];
  const p = state.player;
  if (!b || !beaconLit(chapter, state, k) || state.trial.active || state.dialogue || state.side?.fishing) return false;
  if (p.mode !== "ground" && p.mode !== "lift" && p.mode !== "swim") return false;
  if (state.bosses?.some((r) => r.sealed)) return false;
  placePlayer(sim.world, state, b.spot.x, b.spot.z, aimToward(b.at.x - b.spot.x, b.at.z - b.spot.z));
  p.mode = groundMode(sim, state);
  emit(state, "fast-travel", k);
  state.events[state.events.length - 1]!.id = b.id;
  state.focus = objectFocus(sim.octx, state);
  return true;
}

/** Where the player comes back: the beacon rested at last (its spot), else the chapter's start. */
export function respawnSpot(chapter: ChapterWorld, state: Pick<CampaignWorldState, "respawn">): { x: number; z: number; yaw: number } {
  const b = chapter.objects?.beacons[state.respawn];
  if (b) return { x: b.spot.x, z: b.spot.z, yaw: aimToward(b.at.x - b.spot.x, b.at.z - b.spot.z) };
  const s = chapter.spawns.start;
  return { x: s.x, z: s.z, yaw: s.aim };
}

/** The world objects' context for a chapter (what objects.ts's functions take), null for a chapter without objects. */
export function objectsCtxOf(chapter: ChapterWorld): ObjectsCtx | null {
  return simOf(chapter).octx;
}

/** The story's context for a chapter (what story.ts, quests.ts, dialogue.ts take), null for a chapter without a story. */
export function storyCtxOf(chapter: ChapterWorld): StoryCtx | null {
  return simOf(chapter).st;
}

/** The combat context the player's kit runs in for a state (its upgrades applied): the HUD reads its rules (stamina's maximum, Rally's cooldown). */
export function playerCombatCtxOf(chapter: ChapterWorld, state: CampaignWorldState): CombatCtx {
  return playerCombatCtx(simOf(chapter), state);
}
