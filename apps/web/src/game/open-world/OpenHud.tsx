"use client";
/**
 * The open world's HUD (the overlay pill and buttons, keycaps, the shared twin-stick pieces):
 *
 *   top left     Lofi's vitals: health; in a fight (and for 3 s
 *                after) stamina (it flashes when an action couldn't be paid for), pressure's
 *                pips and, on desktop, the Rally chip (F) with its cooldown ring; then flasks
 *                (desktop: the R chip with its count, a ring while you drink), scrap, signal
 *                fragments x/24 and Momo caches x/8
 *   lock-on      a reticle on the locked foe (a ring with a caret; OpenPlay moves it every
 *                frame after the camera)
 *   top centre   the pill: the chapter, and the district you're in ("Open country" between);
 *                under it the toasts ("+5 scrap", "Beacon lit", "Saved", "Motor Pool fuel yard
 *                cleared · +50 scrap"), a few seconds each
 *   top right    pause (Esc too)
 *   desktop      the key legend along the bottom for the first seconds (the driving keys for a
 *                few seconds each time you get in); over it, the prompt chips ("Grab ladder
 *                [E]", "Open gate [E]", "Drive [E]", "Let go [C]"...), from what's in reach
 *                (traversal-view.ts playPrompt: game-core's focusFor, then the traversal): a
 *                locked one says why ("Pressure lock: vent the pipeline") behind a lock, a held
 *                one ("Turn valve") rings its keycap as the hold fills; in a fight (or with a
 *                boss's bar up) the legend folds to a "Controls" chip bottom right (pressed: the
 *                legend again)
 *   phones       the shared floating stick bottom left (at the wheel: up and down the throttle,
 *                across the steer); Attack bottom right (held: a heavy; at the wheel Brake, held:
 *                the handbrake), with Dodge, Flask (its count), Heavy, Jump, Rally (its
 *                cooldown), Lock, Interact (when something is in reach, or you hold on, or
 *                drive; its hold's ring) and Drop (while you hang or climb, by an edge, in a
 *                trial) in rows round it (combat-view TOUCH_COMBAT_LAYOUT); a locked prompt's
 *                line over the stick
 *   bosses       OpenBossHud: the boss bar bottom centre (under the prompts; on phones between the
 *                stick and the buttons), the title card when one wakes, the victory card when it
 *                falls; a boss's fall replaces the camp's "cleared" toast
 *   driving      a speedometer (km/h) and the vehicle's health bottom right (top left on phones)
 *   trial        under the pill: the course, its clock, the ring you're on and your best; the
 *                time you finished in for a few seconds after
 *   ?debug=1     a readout top left: tier, fps, draw calls, triangles, where you are, speed
 *   slots        `tracker` (the quest tracker, top left under the vitals, 13.5rem wide, at least
 *                3rem tall; 2rem on the shortest screens: OpenStoryHud QuestTracker), `compass`
 *                (top centre under the pill: OpenStoryHud Compass), `layer` (over the view, under
 *                everything: the crew's tags and the world marker) and `minimap` (top right, left
 *                of pause, 6rem square; 5rem on short screens, 9rem on big ones: OpenMap
 *                Minimap); each renders what it's given, or
 *                holds its space empty
 *   talking      a conversation open (the dialogue sheet): the HUD dims and takes no touches
 *                (pause still works); the toasts say a quest begun, moved on or done
 *   phones       on short screens (under 26rem tall) the fight's vitals drop the count row (scrap,
 *                fragments, caches come back after the fight); at the wheel the speedometer sits
 *                bottom centre between the stick and the buttons; held upright, OpenRotate asks
 *                for landscape (the sim waits)
 *
 * The root is pointer-events-none; only the real controls opt back in. Nothing here renders
 * per frame: the district is polled four times a second and the prompt, the vehicle, the trial,
 * the vitals, the combat block and the toasts every frame, each a re-render only when it
 * changes (the combat block's numbers in whole points); the readout, the speed, the health bar,
 * the trial's clock and the reticle are written straight into their nodes.
 */
import { campaign } from "@lofi/game-core";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { glyphLabel, type LegendEntry } from "@/game/input";
import { IconButton } from "@/game/ui/components/Button";
import { Glyph, Icon } from "@/game/ui/components/Icon";
import { LegendItem, PadGlyph, usePadHints } from "@/game/ui/components/PadGlyph";
import { cx } from "@/game/ui/cx";
import { FIRE_SIZE } from "@/game/ui/hud/manual-model";
import manual from "@/game/ui/hud/manual.module.css";
import { RechargeRing } from "@/game/ui/hud/Reticle";
import { OverlayButton, Stick, useHoldButton } from "@/game/ui/hud/TouchControls";
import type { InputMode } from "@/game/ui/hud/use-manual";
import ui from "@/game/ui/ui.module.css";
import { follow } from "./hud-loop";
import styles from "./open-world.module.css";
import { DashGlyph } from "@/game/ui/hud/ManualPanel";
import { AbilityChip, BoltGlyph, CrosshairGlyph, Meter, Pressure } from "./hud-parts";
import { TOUCH_COMBAT_LAYOUT, combatHud, inFight, sameHud, type CombatHudView, type TouchSpot } from "./combat-view";
import { districtAt } from "./walker";
import {
  OPEN_ATTACK_KEYCAP,
  OPEN_DODGE_KEYCAP,
  OPEN_DROP_KEYCAP,
  OPEN_FLASK_KEYCAP,
  OPEN_HEAVY_KEYCAP,
  OPEN_HORN_KEYCAP,
  OPEN_INTERACT_KEYCAP,
  OPEN_LOCK_KEYCAP,
  OPEN_RALLY_KEYCAP,
  type PlayRuntime,
} from "./OpenPlay";
import { BossBar, BossCards, useBossHud } from "./OpenBossHud";
import { campTitles } from "./foes-view";
import { eventToast, hudCounts, logTitles, sameCounts, type HudCounts, type Toast } from "./objects-view";
import { HOLDING_MODES, playPrompt, samePrompt, type TraversalPrompt } from "./traversal-view";
import { RadioToast } from "@/game/open-world/audio/RadioToast";
import { questToast } from "./story-view";
import { OpenRotate } from "./OpenRotate";
import { CatchCard, FishingMeter, TrialHud, useTrialHud } from "./OpenSideHud";

const LEGEND_MS = 10000;
/**
 * Attack sits where the battles' Fire does (FIRE_SIZE); round it in rows (combat-view
 * TOUCH_COMBAT_LAYOUT): Dodge to its left; Flask, Heavy, Jump and Rally over that; Drop, Interact
 * and Lock on top. At the wheel the big button is the handbrake, with the horn (held) and, in a
 * car, the radio's next station in the cluster; Interact (Get out) and Drop stay.
 */
const AT = TOUCH_COMBAT_LAYOUT;
const NO_PROMPT: TraversalPrompt = { interact: null, drop: null };
/** Where a touch spot's button goes in the Attack-sized box (absolute, its top left). */
const placed = (spot: TouchSpot): CSSProperties => ({ position: "absolute", left: FIRE_SIZE / 2 + spot.x - spot.size / 2, top: FIRE_SIZE / 2 + spot.y - spot.size / 2 });

/** The on-foot legend; with a pad, its buttons (mapping.ts readPad; input/glyphs.ts PAD_ACTION_BUTTON). */
const OPEN_KEYS: readonly LegendEntry[] = [
  { keys: "WASD", action: "Move", pad: "move" },
  { keys: "Click", action: "Look with the mouse", pad: "look", padAction: "Look" },
  { keys: "Shift", action: "Sprint", pad: "sprint" },
  { keys: "Space", action: "Jump", pad: "jump" },
  { keys: OPEN_INTERACT_KEYCAP, action: "Use, grab, ride, drive", pad: "interact" },
  { keys: OPEN_DROP_KEYCAP, action: "Let go", pad: "drop", padAction: "Let go, dodge" },
  { keys: `Click / ${OPEN_ATTACK_KEYCAP}`, action: "Strike (hold: heavy)", pad: "attack" },
  { keys: `Right click / ${OPEN_HEAVY_KEYCAP}`, action: "Heavy strike", pad: "heavy" },
  { keys: OPEN_DODGE_KEYCAP, action: "Dodge", pad: null },
  { keys: `Middle click / ${OPEN_LOCK_KEYCAP}`, action: "Lock on (flick to switch)", pad: "lock" },
  { keys: OPEN_RALLY_KEYCAP, action: "Rally", pad: "rally" },
  { keys: OPEN_FLASK_KEYCAP, action: "Drink a flask", pad: "flask" },
  { keys: "1–8", action: "Travel to a district", pad: null },
  { keys: "Esc", action: "Pause", pad: "pause" },
];

/** At the wheel of a boat (shown for a few seconds each time you get in): no radio. */
const BOAT_KEYS: readonly LegendEntry[] = [
  { keys: "W / S", action: "Throttle, brake and reverse", pad: ["throttle", "brake"] },
  { keys: "A / D", action: "Steer", pad: "steer" },
  { keys: "Shift", action: "Boost", pad: "boost" },
  { keys: "Space", action: "Handbrake", pad: "handbrake" },
  { keys: OPEN_HORN_KEYCAP, action: "Horn", pad: "horn" },
  { keys: OPEN_INTERACT_KEYCAP, action: "Get out", pad: "get-out" },
];

/** At the wheel of a car: the boat's keys and the radio (R, the flask's key; a pad's d-pad sides). */
const DRIVE_KEYS: readonly LegendEntry[] = [...BOAT_KEYS.slice(0, -1), { keys: OPEN_FLASK_KEYCAP, action: "Radio station", pad: ["station-prev", "station-next"] }, BOAT_KEYS[BOAT_KEYS.length - 1]!];
const DRIVE_LEGEND_MS = 6000;
/** Under this share of its health a vehicle reads "Low". */
const LOW_VEHICLE = 0.3;

export function OpenHud({
  runtime,
  chapter,
  tier,
  mode,
  motion,
  live,
  debug,
  onPause,
  tracker,
  minimap,
  compass,
  layer,
  talking = false,
}: {
  runtime: PlayRuntime;
  chapter: Pick<campaign.ChapterWorld, "districts">;
  tier: string;
  mode: InputMode;
  motion: "full" | "reduce";
  /** Play is running (not paused or loading): the controls take input. */
  live: boolean;
  debug: boolean;
  onPause: () => void;
  /** The quest tracker (top left, under the vitals) and the minimap (top right): their space is kept either way. */
  tracker?: ReactNode;
  minimap?: ReactNode;
  /** The compass (under the pill) and the layer over the view (the crew's tags, the world marker). */
  compass?: ReactNode;
  layer?: ReactNode;
  /** A conversation is open: the HUD dims and the touch controls step aside. */
  talking?: boolean;
}) {
  const [place, setPlace] = useState<string | null>(() => districtAt(chapter, runtime.stats.x, runtime.stats.z));
  const readout = useRef<HTMLParagraphElement>(null);
  const [prompt, setPrompt] = useState<{ value: TraversalPrompt; holding: boolean }>({ value: NO_PROMPT, holding: false });
  /** The vehicle you drive (its kind; null on foot), and how many times you've got in (the legend restarts). */
  const [drive, setDrive] = useState<{ kind: string | null; entries: number }>({ kind: null, entries: 0 });
  const [counts, setCounts] = useState<HudCounts>(() => hudCounts(runtime.walker.chapter, runtime.walker.state));
  const [toasts, setToasts] = useState<readonly Toast[]>([]);
  const [fight, setFight] = useState<CombatHudView>(() => combatHud(runtime.walker.state, campaign.combatCtxOf(runtime.walker.chapter), Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY));
  const [locked, setLocked] = useState(false);
  const titles = useMemo(() => new Map([...logTitles(runtime.walker.chapter), ...campTitles(runtime.walker.chapter)]), [runtime]);
  const quests = useMemo(() => runtime.walker.chapter.story?.quests ?? [], [runtime]);
  const speedRef = useRef<HTMLSpanElement>(null);
  const meterRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const boss = useBossHud(runtime);
  const trial = useTrialHud(runtime, clockRef);

  // What E and C would do now, the vehicle and the trial (hud-loop.ts): a re-render only when
  // one changes; the speed, the health and the clock straight into their nodes.
  useEffect(() => {
    const walker = runtime.walker;
    let seenSeq = walker.seq;
    let toastVersion = -1;
    const cx = campaign.combatCtxOf(walker.chapter);
    let fightAt = Number.NEGATIVE_INFINITY;
    let lowAt = Number.NEGATIVE_INFINITY;
    return follow(() => {
      // The vitals, and a toast for what just happened.
      const now = performance.now();
      const c = hudCounts(walker.chapter, walker.state);
      setCounts((old) => (sameCounts(old, c) ? old : c));
      for (const e of walker.log) {
        if (e.seq <= seenSeq) continue;
        if (e.kind === "stamina-low") lowAt = now;
        // A boss's fall has its own card (OpenBossHud).
        if (e.kind === "encounter-cleared" && walker.chapter.encounters?.defs[e.index]?.kind === "boss") continue;
        const text = eventToast(e, c, titles) ?? questToast(e, quests);
        if (text) runtime.toasts.push(text, now);
      }
      // The combat block: in a fight, and for a few seconds after.
      if (inFight(walker.state, cx)) fightAt = now;
      const hudView = combatHud(walker.state, cx, (now - fightAt) / 1000, (now - lowAt) / 1000);
      setFight((old) => (sameHud(old, hudView) ? old : hudView));
      const lockedNow = walker.state.player.lock >= 0;
      setLocked((old) => (old === lockedNow ? old : lockedNow));
      seenSeq = walker.seq;
      runtime.toasts.prune(now);
      if (runtime.toasts.version !== toastVersion) {
        toastVersion = runtime.toasts.version;
        setToasts([...runtime.toasts.items]);
      }
      const value = live ? playPrompt(walker.chapter, walker.state) : NO_PROMPT;
      // Interact held toward getting out (a start ring, a shoal): its ring in steps.
      if (value.holdOut && runtime.outHold > 0) value.outHeld = Math.floor(runtime.outHold * 24) / 24;
      const holding = live && (HOLDING_MODES.has(walker.mode) || walker.mode === "drive");
      setPrompt((old) => (samePrompt(old.value, value) && old.holding === holding ? old : { value, holding }));
      const car = walker.driving;
      const vehicle = car >= 0 ? walker.state.vehicles[car] : undefined;
      const kind = vehicle ? vehicle.kind : null;
      setDrive((old) => (old.kind === kind ? old : { kind, entries: old.entries + (kind && !old.kind ? 1 : 0) }));
      if (vehicle) {
        const s = runtime.stats;
        if (speedRef.current) speedRef.current.textContent = String(Math.round(s.kmh));
        const meter = meterRef.current;
        if (meter) {
          const share = Math.max(0, Math.min(1, s.health));
          meter.setAttribute("aria-valuenow", String(Math.round(share * 100)));
          const bar = meter.querySelector<HTMLElement>("[data-tone]");
          if (bar) {
            bar.style.setProperty("--bar-value", share.toFixed(3));
            bar.toggleAttribute("data-low", share < LOW_VEHICLE);
          }
          const low = meter.querySelector<HTMLElement>("[data-low-label]");
          if (low) low.hidden = share >= LOW_VEHICLE;
        }
      }
      return runtime.outHold > 0;
    });
  }, [runtime, live, titles, quests]);

  useEffect(() => {
    let fps = 60;
    const timer = window.setInterval(() => {
      const s = runtime.stats;
      setPlace(districtAt(chapter, s.x, s.z));
      fps += (1000 / Math.max(1, s.frameMs) - fps) * 0.5;
      if (debug && readout.current) {
        readout.current.textContent = `${tier} · ${Math.round(fps)} fps · ${s.calls} calls (objects ${s.objectCalls}, foes ${s.foeCalls}, bosses ${s.bossCalls}) · ${Math.round(s.tris / 1000)}k tris · (${s.x.toFixed(1)}, ${s.y.toFixed(1)}, ${s.z.toFixed(1)}) · ${s.speed.toFixed(1)} m/s · ${s.mode}`;
      }
    }, 250);
    return () => window.clearInterval(timer);
  }, [runtime, chapter, debug, tier]);

  const touch = mode === "touch";
  // Talking: everything but pause dims (and the touch controls take no fingers: a tap on the view moves the conversation on).
  const dim = cx(talking && "opacity-25", motion === "full" && "transition-opacity duration-200 ease-out");
  return (
    <div data-motion={motion} data-talking={talking || undefined} className={cx("pointer-events-none absolute inset-0 isolate text-text-primary select-none [-webkit-touch-callout:none]")}>
      {layer}
      <Reticle reticleRef={runtime.reticle} />
      <BossCards hud={boss} />
      <p role="status" className="sr-only">
        {locked ? "Locked on" : ""}
      </p>
      <header
        className={cx(
          "absolute inset-x-0 top-0 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start gap-3",
          "ps-[max(0.75rem,env(safe-area-inset-left))] pe-[max(0.75rem,env(safe-area-inset-right))] pt-[max(0.75rem,env(safe-area-inset-top))]",
        )}
      >
        <div className={cx("grid min-w-0 justify-items-start gap-2", dim)}>
          <Vitals runtime={runtime} counts={counts} fight={fight} touch={touch} live={live} driving={drive.kind !== null} onFlask={() => runtime.walker.flask()} onRally={() => runtime.walker.rally()} />
          <div data-hud-zone="tracker" className="min-h-12 w-[13.5rem] max-w-full [@media(max-height:22rem)]:min-h-8">
            {tracker}
          </div>
          {debug ? (
            <p ref={readout} className={cx(ui.panelOverlay, "m-0 w-fit max-w-full rounded-lg px-3 py-1.5 text-xs leading-snug text-text-secondary tabular-nums [overflow-wrap:anywhere]")}>
              {tier}
            </p>
          ) : null}
        </div>
        <div className={cx("grid justify-items-center gap-2", dim)}>
          <div role="status" className={cx(ui.panelOverlay, "flex items-center rounded-full px-4 py-1.5 text-sm font-semibold whitespace-nowrap")}>
            <span className="text-text-primary">{place ?? "Open country"}</span>
          </div>
          {compass}
          <TrialHud runtime={runtime} hud={trial} clockRef={clockRef} />
          <CatchCard runtime={runtime} />
          <Toasts toasts={toasts} />
          {/* Phones: the station under the pill, clear of the buttons under the right thumb. */}
          {touch ? <RadioToast audio={runtime.audio} /> : null}
        </div>
        <div className="grid justify-items-end gap-2">
          <div className="flex items-start gap-2">
            <div data-hud-zone="minimap" className={cx("size-24 [@media(max-height:26rem)]:size-20 [@media(min-width:64rem)_and_(min-height:40rem)]:size-36", dim)}>
              {minimap}
            </div>
            <IconButton label="Pause" variant="overlay" onClick={onPause} aria-keyshortcuts="Escape" className="pointer-events-auto">
              <Glyph name="pause" />
            </IconButton>
          </div>
          {touch ? null : <RadioToast audio={runtime.audio} />}
        </div>
      </header>

      {drive.kind && !touch ? (
        <Speedometer speedRef={speedRef} meterRef={meterRef} boat={drive.kind === "boat"} className="absolute end-[max(1.25rem,env(safe-area-inset-right))] bottom-[max(1.25rem,env(safe-area-inset-bottom))]" />
      ) : null}

      {touch ? (
        <div className={cx("pointer-events-none absolute inset-0", dim)} inert={talking}>
          <Stick />
          <BossBar hud={boss} touch />
          <FishingMeter runtime={runtime} touch />
          {/* At the wheel: the speed between the stick and the buttons. */}
          {drive.kind ? (
            <Speedometer speedRef={speedRef} meterRef={meterRef} boat={drive.kind === "boat"} compact className="absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2" />
          ) : null}
          {prompt.value.locked && prompt.value.interact ? (
            <p role="status" className="absolute inset-x-0 bottom-[max(9.5rem,calc(env(safe-area-inset-bottom)+8.75rem))] m-0 flex justify-center px-4">
              <LockedNote text={prompt.value.interact} />
            </p>
          ) : null}
          <div className="absolute right-[max(1.5rem,env(safe-area-inset-right))] bottom-[max(1.25rem,env(safe-area-inset-bottom))]" style={{ width: FIRE_SIZE, height: FIRE_SIZE }}>
            {drive.kind ? <JumpButton x={0} y={0} size={FIRE_SIZE} brake /> : <AttackButton live={live} />}
            {drive.kind ? (
              <>
                {/* At the wheel: the horn (held) and, in a car, the radio's next station (the flask's button: no flask at the wheel). */}
                <TouchAction action="horn" label="Horn" spot={AT.heavy} live={live}>
                  <Icon name="sound" className="size-7" />
                </TouchAction>
                {drive.kind === "boat" ? null : (
                  <TouchAction action="flask" label="Next radio station" spot={AT.flask} live={live}>
                    <Icon name="music" className="size-6" />
                  </TouchAction>
                )}
              </>
            ) : null}
            {drive.kind ? null : (
              <>
                <TouchAction action="dodge" label="Dodge" spot={AT.dodge} live={live}>
                  <DashGlyph className="size-7" />
                </TouchAction>
                <TouchAction action="heavy" label="Heavy strike" spot={AT.heavy} live={live}>
                  <Icon name="boost-flame" className="size-7" />
                </TouchAction>
                <JumpButton {...AT.jump} brake={false} />
                <FlaskButton counts={counts} drinking={fight.drinking} live={live} size={AT.flask.size} desktop={false} onPress={() => runtime.walker.flask()} style={placed(AT.flask)} />
                <RallyButton fight={fight} live={live} size={AT.rally.size} desktop={false} onPress={() => runtime.walker.rally()} style={placed(AT.rally)} />
                <TouchAction action="lock" label={locked ? "Unlock target" : "Lock on"} pressedState={locked} spot={AT.lock} live={live}>
                  <CrosshairGlyph locked={locked} />
                </TouchAction>
              </>
            )}
            {prompt.value.interact || prompt.holding ? (
              <TraversalButton action="interact" label={prompt.value.locked ? null : prompt.value.interact} hold={prompt.value.holdOut ? (prompt.value.outHeld ?? 0) : (prompt.value.hold ?? null)} holdOut={prompt.value.holdOut ?? null} {...AT.interact} />
            ) : null}
            {prompt.value.drop ? <TraversalButton action="drop" label={prompt.value.drop} hold={null} {...AT.drop} /> : null}
          </div>
        </div>
      ) : (
        <footer inert={talking} className={cx(talking && "invisible", "absolute inset-x-0 bottom-0 grid justify-items-center gap-3 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pb-[max(1rem,env(safe-area-inset-bottom))]")}>
          <FishingMeter runtime={runtime} touch={false} />
          <PromptChips prompt={prompt.value} />
          {/* In a fight the legend folds to a "Controls" chip in the corner, so the boss bar keeps the bottom, clear of Lofi. */}
          <BossBar hud={boss} touch={false} />
          {/* At the wheel the driving keys take the on-foot legend's place (it keeps its own clock). */}
          <div hidden={drive.kind !== null}>
            <KeyLegend live={live} entries={OPEN_KEYS} collapsed={fight.shown || boss.bar !== null} />
          </div>
          {drive.kind ? <KeyLegend key={`drive-${drive.entries}`} live={live} entries={drive.kind === "boat" ? BOAT_KEYS : DRIVE_KEYS} ms={DRIVE_LEGEND_MS} /> : null}
        </footer>
      )}
      {/* A phone held upright (with a pad too): the sim waits behind it. */}
      <OpenRotate />
    </div>
  );
}

/** Jump on foot; at the wheel the handbrake, held ("Brake"). */
function JumpButton({ x, y, size, brake }: { x: number; y: number; size: number; brake: boolean }) {
  const { pressed, handlers } = useHoldButton("jump");
  return (
    <OverlayButton label={brake ? "Handbrake" : "Jump"} size={size} x={x} y={y} pressed={pressed} dim={false} handlers={handlers}>
      {brake ? (
        <span aria-hidden="true" className="lobby-label text-sm leading-none">
          Brake
        </span>
      ) : (
        <Icon name="jump" className="size-8" />
      )}
    </OverlayButton>
  );
}

/** At the wheel (or the helm): the speed in km/h and the vehicle's health, written by the HUD's frame loop. */
function Speedometer({ speedRef, meterRef, boat, compact = false, className }: { speedRef: RefObject<HTMLSpanElement | null>; meterRef: RefObject<HTMLDivElement | null>; boat: boolean; compact?: boolean; className: string }) {
  return (
    <section aria-label={boat ? "Boat" : "Car"} className={cx(ui.panelOverlay, "grid rounded-2xl px-4", compact ? "w-40 gap-1.5 pt-2 pb-2.5" : "w-44 gap-2 pt-2.5 pb-3", className)}>
      <p className="m-0 flex items-baseline gap-1.5">
        <span ref={speedRef} className={cx("leading-none font-semibold text-text-primary tabular-nums", compact ? "text-2xl" : "text-4xl")}>
          0
        </span>
        <span className="eyebrow text-text-secondary">km/h</span>
      </p>
      <div ref={meterRef} role="meter" aria-label={boat ? "Boat health" : "Car health"} aria-valuemin={0} aria-valuemax={100} aria-valuenow={100} className="grid gap-1">
        <span className="flex items-baseline gap-2">
          <span className="eyebrow text-text-secondary">{boat ? "Hull" : "Car"}</span>
          {/* Low says so in words, not only in the bar's colour. */}
          <span data-low-label hidden className="text-xs font-bold text-status-danger">
            Low
          </span>
        </span>
        <span className={styles.bar} data-tone="vehicle" style={{ "--bar-value": 1 } as CSSProperties}>
          <span className={styles.barFill} />
        </span>
      </div>
    </section>
  );
}

/**
 * Touch: Interact ("Grab", "Ride", "Call"...) or Drop ("Let go", "Hang"). A press latches one for
 * the next tick. On a ladder, a zipline or a ledge Interact stays, dimmed: there's nothing to use.
 */
function TraversalButton({ action, label, hold, holdOut = null, x, y, size }: { action: "interact" | "drop"; label: string | null; hold: number | null; holdOut?: string | null; x: number; y: number; size: number }) {
  const { pressed, handlers } = useHoldButton(action);
  const full = label ?? (action === "interact" ? "Use" : "Let go");
  const short = SHORT_LABELS[full] ?? (action === "interact" ? full.split(" ")[0]! : full);
  const name = holdOut ? `${full}; hold to ${holdOut.toLowerCase()}` : hold !== null ? `${full} (hold)` : full;
  return (
    <OverlayButton label={name} size={size} x={x} y={y} pressed={pressed} dim={label === null} primary={action === "interact" && label !== null} handlers={handlers}>
      {hold !== null && hold > 0 ? <RechargeRing progress={hold} size={size + 8} stroke={3} /> : null}
      <span aria-hidden="true" className="grid justify-items-center gap-0.5">
        <span className="lobby-label text-sm leading-none whitespace-nowrap">{short}</span>
        {/* Held: the other action ("Get out"), under the press's. */}
        {holdOut ? <span className="text-[0.625rem] leading-none font-bold whitespace-nowrap opacity-80">Hold: {SHORT_LABELS[holdOut] ?? holdOut}</span> : null}
      </span>
    </OverlayButton>
  );
}

/** Touch: Attack, the big button: a tap swings the staff (crates break, barrels light); held 0.38 s, the heavy. */
function AttackButton({ live }: { live: boolean }) {
  const { pressed, handlers } = useHoldButton("attack");
  return (
    <OverlayButton label="Attack; hold for a heavy strike" size={FIRE_SIZE} x={0} y={0} pressed={pressed} dim={!live} primary handlers={handlers}>
      <BoltGlyph />
    </OverlayButton>
  );
}

/** Touch: a combat press (Dodge, Heavy, Lock) on its spot round Attack; it acts as the finger lands. */
function TouchAction({ action, label, spot, live, pressedState, children }: { action: "dodge" | "heavy" | "lock" | "horn" | "flask"; label: string; spot: TouchSpot; live: boolean; pressedState?: boolean; children: ReactNode }) {
  const { pressed, handlers } = useHoldButton(action);
  return (
    <OverlayButton label={label} size={spot.size} x={spot.x} y={spot.y} pressed={pressed || pressedState === true} dim={!live} handlers={handlers}>
      {children}
    </OverlayButton>
  );
}

/** Rally (F): the battles' ability chip, its cooldown as a ring; it takes 70% off the damage for a moment. */
function RallyButton({ fight, live, size, desktop, onPress, style }: { fight: CombatHudView; live: boolean; size: number; desktop: boolean; onPress: () => void; style?: CSSProperties }) {
  const cooling = fight.rallyIn > 0;
  return (
    <AbilityChip
      label={cooling ? `Rally, ready in ${fight.rallyIn} seconds` : "Rally: take less damage for a moment"}
      keycap={OPEN_RALLY_KEYCAP}
      pad="rally"
      size={size}
      ready={live && !cooling}
      desktop={desktop}
      progress={cooling ? fight.rallyShare : undefined}
      onPress={onPress}
      style={style}
    >
      <Icon name="cmd-defend" className={desktop ? "size-5" : "size-7"} />
    </AbilityChip>
  );
}

/** A flask (R): the battles' ability chip with the flasks left as its badge (a ring while you drink); it heals when you're hurt and have one. */
function FlaskButton({ counts, drinking, live, size, desktop, onPress, style }: { counts: HudCounts; drinking: number; live: boolean; size: number; desktop: boolean; onPress: () => void; style?: CSSProperties }) {
  const ready = live && counts.flasks > 0 && counts.hp > 0 && counts.hp < counts.maxHp && drinking < 0;
  return (
    <AbilityChip
      label={drinking >= 0 ? "Drinking a flask" : `Drink a flask, ${counts.flasks} of ${counts.maxFlasks} left`}
      keycap={OPEN_FLASK_KEYCAP}
      pad="flask"
      size={size}
      ready={ready}
      desktop={desktop}
      uses={counts.flasks}
      progress={drinking >= 0 ? drinking : undefined}
      onPress={onPress}
      style={style}
    >
      <Icon name="flask" className={desktop ? "size-6" : "size-8"} />
    </AbilityChip>
  );
}

/** The lock-on reticle: a ring with a caret over the locked foe's centre (OpenPlay moves it; data-on shows it). */
function Reticle({ reticleRef }: { reticleRef: { current: HTMLElement | null } }) {
  return (
    <div
      ref={(node) => {
        reticleRef.current = node;
      }}
      aria-hidden="true"
      data-on="false"
      className={styles.lockReticle}
    >
      <span className={styles.lockRing} />
      <span className={styles.lockCaret} />
    </div>
  );
}

/** Stamina in whole points, followed (a re-render of the meter only when it changes). */
function useStamina(runtime: PlayRuntime, first: number): number {
  const [value, setValue] = useState(first);
  useEffect(() => {
    let last = -1;
    return follow(() => {
      // The workbench's stamina tiers raise the maximum (the kit's rules with the upgrades applied).
      const max = campaign.playerCombatCtxOf(runtime.walker.chapter, runtime.walker.state).rules.staminaMax;
      const now = Math.max(0, Math.min(100, Math.floor((runtime.walker.state.player.combat.stamina * 100) / max)));
      const moving = now !== last;
      last = now;
      if (moving) setValue(now);
      return moving;
    });
  }, [runtime]);
  return value;
}

/** In a fight (and for a few seconds after): stamina, pressure and (desktop) Rally. */
function CombatBlock({ runtime, fight, touch, live, onRally }: { runtime: PlayRuntime; fight: CombatHudView; touch: boolean; live: boolean; onRally: () => void }) {
  const stamina = useStamina(runtime, fight.stamina);
  return (
    <div className={cx(styles.combatBlock, "grid gap-2 border-t border-border-subtle pt-2")}>
      <div className={styles.staminaFlash} data-flash={fight.staminaLow || undefined}>
        <Meter label="Stamina" value={stamina} max={100} tone="stamina" />
      </div>
      <p role="status" className="sr-only">
        {fight.staminaLow ? "Not enough stamina" : ""}
      </p>
      <div className="flex items-end justify-between gap-3">
        <Pressure value={fight.pressure} />
        {touch ? null : <RallyButton fight={fight} live={live} size={36} desktop onPress={onRally} />}
      </div>
    </div>
  );
}

/** Lofi's vitals: health, the combat block in a fight, then flasks (desktop: the R chip), scrap, fragments and caches found. */
function Vitals({ runtime, counts, fight, touch, live, driving, onFlask, onRally }: { runtime: PlayRuntime; counts: HudCounts; fight: CombatHudView; touch: boolean; live: boolean; driving: boolean; onFlask: () => void; onRally: () => void }) {
  return (
    <section aria-label="Lofi" className={cx(ui.panelOverlay, "grid w-[15.5rem] max-w-full gap-2 rounded-2xl px-3 pt-2 pb-2.5")}>
      <Meter label="Health" value={counts.hp} max={counts.maxHp} tone="health" icon />
      {fight.shown ? <CombatBlock runtime={runtime} fight={fight} touch={touch} live={live} onRally={onRally} /> : null}
      {/* Phones count the flasks on the Flask button by the thumb. */}
      {/* Short phone screens: in a fight the count row steps aside for the stick (back after the fight). */}
      <ul className={cx("m-0 flex list-none items-center justify-between gap-x-2 border-t border-border-subtle p-0 pt-3", touch && fight.shown && "[@media(max-height:26rem)]:hidden")}>
        {touch ? null : (
          <li className="flex">
            {/* At the wheel R is the radio: the flask waits, dimmed. */}
            <FlaskButton counts={counts} drinking={fight.drinking} live={live && !driving} size={44} desktop onPress={onFlask} />
          </li>
        )}
        <Count icon={<Icon name="pickup" className="size-4" />} label="Scrap" value={String(counts.scrap)} />
        <Count icon={<Icon name="fuel-cell" className="size-4" />} label="Signal fragments" value={`${counts.fragments}/${counts.totalFragments}`} />
        <Count icon={<Icon name="deposit" className="size-4" />} label="Momo caches" value={`${counts.caches}/${counts.totalCaches}`} />
      </ul>
    </section>
  );
}

function Count({ icon, label, value }: { icon: ReactNode; label: string; value: string }) {
  return (
    <li className="flex items-center gap-1" title={label}>
      {icon}
      <span className="sr-only">{label}:</span>
      <span className="text-sm leading-none font-semibold text-text-primary tabular-nums">{value}</span>
    </li>
  );
}

/** The toasts under the pill, newest last (role=status: read out as they come). */
function Toasts({ toasts }: { toasts: readonly Toast[] }) {
  return (
    <ul role="status" className="m-0 grid list-none justify-items-center gap-1.5 p-0">
      {toasts.map((t) => (
        <li key={t.id} className={cx(ui.panelOverlay, "rounded-full px-3 py-1 text-sm font-bold whitespace-nowrap text-text-primary")}>
          {t.text}
        </li>
      ))}
    </ul>
  );
}

/** A locked prompt's line, behind a lock (words, not only a dimmed button). */
function LockedNote({ text }: { text: string }) {
  return (
    <span className={cx(ui.panelOverlay, "inline-flex items-center gap-2 rounded-full py-1.5 ps-2.5 pe-3.5 text-sm font-semibold text-text-secondary")}>
      <Glyph name="lock" className="size-4" />
      <span className="text-pretty">{text}</span>
    </span>
  );
}

/** The touch buttons' words where the first word alone won't do. */
const SHORT_LABELS: Readonly<Record<string, string>> = {
  "Hang from edge": "Hang",
  "Get out": "Get out",
  "Quit course": "Quit",
  "Quit trial": "Quit",
  "Restart course": "Restart",
  "Start trial": "Start",
  "Restart trial": "Restart",
  "Hook it": "Hook",
  "Reel in": "Reel in",
  "Let it go": "Let go",
};

/** Desktop: what E and C would do now, each a keycap and its words, over the key legend. */
function PromptChips({ prompt }: { prompt: TraversalPrompt }) {
  // With a pad, its buttons: Square uses, Circle lets go.
  const family = usePadHints();
  const chips = [
    prompt.interact ? { id: "interact", key: OPEN_INTERACT_KEYCAP, pad: "interact" as const, label: prompt.interact, locked: prompt.locked === true, hold: prompt.hold ?? null } : null,
    // The same key held: get out (in a start ring, over a shoal).
    prompt.holdOut ? { id: "out", key: OPEN_INTERACT_KEYCAP, pad: "interact" as const, label: prompt.holdOut, locked: false, hold: prompt.outHeld ?? 0 } : null,
    prompt.drop ? { id: "drop", key: OPEN_DROP_KEYCAP, pad: "drop" as const, label: prompt.drop, locked: false, hold: null } : null,
  ].filter((chip) => chip !== null);
  return (
    <p role="status" className="m-0 flex min-h-10 flex-wrap justify-center gap-2">
      {chips.map((chip) =>
        chip.locked ? (
          <LockedNote key={chip.id} text={chip.label} />
        ) : (
          <span key={chip.id} className={cx(ui.panelOverlay, "flex items-center gap-2.5 rounded-full py-1.5 ps-1.5 pe-3.5")}>
            <span className="relative grid place-items-center">
              {chip.hold !== null && chip.hold > 0 ? <RechargeRing progress={chip.hold} size={38} stroke={3} /> : null}
              {family ? (
                <PadGlyph input={chip.pad} family={family} aria-hidden className="size-7 text-text-primary" />
              ) : (
                <kbd aria-hidden="true" className={cx(manual.keycap, "grid size-7 place-items-center rounded-[0.35rem] font-sans text-sm font-extrabold text-text-primary")}>
                  {chip.key}
                </kbd>
              )}
            </span>
            <span className="lobby-label text-base leading-none whitespace-nowrap text-text-primary">{chip.label}</span>
            {chip.hold !== null ? <span className="eyebrow text-text-secondary">Hold</span> : null}
            <span className="sr-only">
              : {chip.hold !== null ? "hold" : "press"} {family ? glyphLabel(chip.pad, family) : chip.key}
            </span>
          </span>
        ),
      )}
    </p>
  );
}

/**
 * The keys (or the pad's buttons) along the bottom for the first seconds. `collapsed` (a fight or a
 * boss is on): a small "Controls" chip in the corner instead, which opens the full legend again when pressed.
 */
function KeyLegend({ live, entries, ms = LEGEND_MS, collapsed = false }: { live: boolean; entries: readonly LegendEntry[]; ms?: number; collapsed?: boolean }) {
  const family = usePadHints();
  const [phase, setPhase] = useState<"waiting" | "shown" | "fading" | "gone">("waiting");
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (live && phase === "waiting") setPhase("shown");
  }, [live, phase]);
  useEffect(() => {
    if (phase === "shown") {
      const timer = window.setTimeout(() => setPhase("fading"), ms);
      return () => window.clearTimeout(timer);
    }
    if (phase === "fading") {
      const timer = window.setTimeout(() => setPhase("gone"), 650);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [phase, ms]);
  useEffect(() => {
    if (!collapsed) setOpened(false);
  }, [collapsed]);
  if (phase !== "shown" && phase !== "fading") return null;
  if (collapsed && !opened) {
    return (
      <button
        type="button"
        aria-expanded={false}
        onClick={() => setOpened(true)}
        className={cx(
          ui.panelOverlay,
          phase === "fading" && manual.legendFading,
          "pointer-events-auto absolute end-[max(1rem,env(safe-area-inset-right))] bottom-[max(1rem,env(safe-area-inset-bottom))] flex min-h-10 items-center gap-2 rounded-full py-1.5 ps-2 pe-3.5",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring",
        )}
      >
        <span aria-hidden="true" className={cx(manual.keycap, "grid size-6 place-items-center rounded-md text-text-primary")}>
          <Glyph name="plus" className="size-3.5" />
        </span>
        <span className="lobby-label text-sm leading-none whitespace-nowrap text-text-primary">Controls</span>
      </button>
    );
  }
  return (
    <div aria-hidden="true" className={cx(ui.panelOverlay, phase === "fading" && manual.legendFading, "rounded-full px-4 py-2")}>
      <span className="flex max-w-[min(56rem,90vw)] flex-wrap justify-center gap-x-3 gap-y-1.5 text-sm font-semibold text-text-secondary">
        {entries.map((entry) => (
          <LegendItem key={entry.action} entry={entry} family={family} keyClassName={cx(manual.keycap, "rounded-md px-1.5 py-px font-sans text-xs leading-4 font-bold text-text-primary")} glyphClassName="h-5 text-text-primary" />
        ))}
      </span>
    </div>
  );
}
