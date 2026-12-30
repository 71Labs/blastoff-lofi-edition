"use client";
/**
 * The Royale's HUD. What you need and nothing else:
 *
 *   top       who's gone out (left), how many are left and when the blizzard moves (middle), the
 *             minimap and pause (right)
 *   middle    the aim, and one line at a time: what you can do here, or why you can't
 *   bottom    you (left), the abilities you hold (middle), your guns (right). On phones you're top
 *             left and the rest is under your thumbs (RoyaleTouchControls)
 *
 * Before the match it's the drop map; the pause menu and the whole island open over it. The root
 * lets every press through to the scene; only real controls take them. Values come from the loop's
 * snapshot, ten a second and at once on what matters.
 */
import { royale } from "@lofi/game-core";
import { useEffect, useId, useRef, useSyncExternalStore, type ReactNode } from "react";
import type { CharacterId } from "../../contracts";
import { glyphLabel, usePadGameplay, type ManualController, type PadAction } from "../../input";
import { Dialog } from "../../ui/components/Dialog";
import { Glyph } from "../../ui/components/Icon";
import { Action, RoundButton } from "../../ui/components/Kit";
import { PadGlyph, usePadHints } from "../../ui/components/PadGlyph";
import { QuietAction } from "../../ui/components/QuietAction";
import { SheetHeader } from "../../ui/components/SheetHeader";
import { cx } from "../../ui/cx";
import { AbilityGlyph } from "../../ui/hud/AbilityGlyph";
import { ResumeMark } from "../../ui/hud/PauseDialog";
import manual from "../../ui/hud/manual.module.css";
import type { InputMode } from "../../ui/hud/use-manual";
import ui from "../../ui/ui.module.css";
import type { GunInput } from "../session/gun-input";
import { FIRE_BLOCK_LABEL, ROYALE_USE_KEYCAP, formatClock, type RoyaleHudSnapshot } from "../session/royale-logic";
import type { RoyaleLoop } from "../session/royale-loop";
import { AbilityButton, heldAbilities } from "./Abilities";
import { DamageNumbers, EdgeGlow, HurtSplats, RoyaleReticle } from "./CombatFeedback";
import { DropMap } from "./DropMap";
import { FullMap } from "./FullMap";
import { GunPanel, ScopeOverlay, gunName } from "./GunHud";
import { Minimap } from "./Minimap";
import { RoyaleAudio } from "./RoyaleAudio";
import { BadgeStack, KnockoutFeed, useRoyaleCallouts } from "./RoyaleFeed";
import { RoyaleTouchControls } from "./RoyaleTouchControls";
import { SettingsPanel } from "./SettingsPanel";
import { Vitals } from "./Vitals";
import { ArrowGlyph } from "./glyphs";
import { formatMetres, hurtAngle, wayBack, type LandingPoint } from "./map-model";
import styles from "./royale-hud.module.css";

export function useRoyaleHud(loop: RoyaleLoop): RoyaleHudSnapshot {
  return useSyncExternalStore(loop.subscribe, loop.getHud, loop.getHud);
}

export interface RoyaleHudProps {
  loop: RoyaleLoop;
  controller: ManualController;
  gun: GunInput;
  mode: InputMode;
  motion: "full" | "reduce";
  /** The island is drawn: the drop can start. */
  sceneReady: boolean;
  pauseOpen: boolean;
  mapOpen: boolean;
  /** The results are up over the island: the HUD steps back. */
  resultsOpen: boolean;
  landing: LandingPoint | null;
  onPickLanding(point: LandingPoint | null): void;
  character: CharacterId;
  onCharacter(id: CharacterId): void;
  onStart(): void;
  onPause(): void;
  onResume(): void;
  onLeave(): void;
  onOpenMap(): void;
  onCloseMap(): void;
}

export function RoyaleHud({ loop, controller, gun, mode, motion, sceneReady, pauseOpen, mapOpen, resultsOpen, landing, onPickLanding, character, onCharacter, onStart, onPause, onResume, onLeave, onOpenMap, onCloseMap }: RoyaleHudProps) {
  const hud = useRoyaleHud(loop);
  const touch = mode === "touch";
  const playing = hud.status === "live" && hud.stage !== "out";
  // The pad plays the match; the menus get it for everything else.
  usePadGameplay(playing && !pauseOpen && !mapOpen && !resultsOpen);
  const { feed, badges } = useRoyaleCallouts(loop);
  const onFoot = playing && hud.stage === "ground" && hud.vehicle < 0;
  const scoped = hud.aiming && hud.gun === royale.SNIPER;

  return (
    <div data-motion={motion} data-paused={hud.paused} onContextMenu={(event) => event.preventDefault()} className={styles.hud}>
      <RoyaleAudio loop={loop} hud={hud} />
      {onFoot ? <ScopeOverlay loop={loop} hud={hud} motion={motion} /> : null}
      {scoped ? null : <EdgeGlow hud={hud} />}

      {playing ? (
        <>
          <HurtSplats loop={loop} controller={controller} />
          {onFoot && !scoped ? <RoyaleReticle loop={loop} hud={hud} /> : null}
          <DamageNumbers />
          <BadgeStack badges={badges} />
          {scoped ? null : <Prompt hud={hud} touch={touch} />}

          <header className={styles.top}>
            <div className={styles.topStart}>
              {touch ? <Vitals hud={hud} /> : null}
              <KnockoutFeed lines={feed} seconds={hud.seconds} />
            </div>
            <div className={styles.topMiddle}>
              <MatchPill hud={hud} />
              {hud.outside && hud.stage === "ground" ? <WayBack loop={loop} controller={controller} /> : null}
            </div>
            <div className={styles.topEnd}>
              <RoundButton label="Pause match" onClick={onPause} aria-keyshortcuts="Escape P" className={styles.pause}>
                <Glyph name="pause" />
              </RoundButton>
              <Minimap loop={loop} controller={controller} onOpen={onOpenMap} />
            </div>
          </header>

          {touch ? (
            pauseOpen || mapOpen ? null : <RoyaleTouchControls hud={hud} gun={gun} />
          ) : (
            <footer className={styles.bottom}>
              <Vitals hud={hud} className={styles.bottomStart} />
              {onFoot ? (
                <>
                  <div role="group" aria-label="Abilities" className={styles.abilities}>
                    {heldAbilities(hud).map((kind) => (
                      <AbilityButton key={kind} kind={kind} hud={hud} touch={false} />
                    ))}
                  </div>
                  <GunPanel hud={hud} />
                </>
              ) : null}
            </footer>
          )}
        </>
      ) : null}

      {hud.status === "ready" ? <DropMap mode={mode} ready={sceneReady} landing={landing} onPick={onPickLanding} character={character} onCharacter={onCharacter} onStart={onStart} /> : null}
      <FullMap open={mapOpen} onClose={onCloseMap} loop={loop} controller={controller} hud={hud} />
      <PauseMenu open={pauseOpen} touch={touch} onResume={onResume} onLeave={onLeave} />
    </div>
  );
}

/* ------------------------------------------------------------------- match */

const BLIZZARD: Record<royale.RoyaleStorm["stage"], string> = { wait: "Blizzard in", shrink: "Closing", closed: "Closed in" };

function MatchPill({ hud }: { hud: RoyaleHudSnapshot }) {
  const { stage, secondsLeft, label } = hud.storm;
  return (
    <div className={cx(ui.panelOverlay, styles.pill)}>
      <p className="sr-only">
        {hud.alive} of {hud.total} left. {label}
        {stage === "closed" ? "" : `, ${secondsLeft} seconds`}.
      </p>
      <span aria-hidden="true">
        <strong>{hud.alive}</strong> left
      </span>
      <span aria-hidden="true" data-stage={stage} className={styles.clock}>
        <AbilityGlyph kind="freeze" className="size-4 shrink-0" />
        {BLIZZARD[stage]}
        {stage === "closed" ? null : <strong>{formatClock(secondsLeft)}</strong>}
      </span>
    </div>
  );
}

/** Caught in the blizzard: which way is out of it (as you're looking), and how far. */
function WayBack({ loop, controller }: { loop: RoyaleLoop; controller: ManualController }) {
  const arrow = useRef<HTMLSpanElement>(null);
  const distance = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      const me = loop.player;
      const { x, z, radius } = loop.state.storm;
      if (arrow.current) arrow.current.style.rotate = `${hurtAngle(controller.yaw, x - me.x, z - me.z).toFixed(2)}rad`;
      const text = radius > 0 ? formatMetres(wayBack(me.x * 0.001, me.z * 0.001, { x: x * 0.001, z: z * 0.001, radius: radius * 0.001 }).distance) : "";
      if (distance.current && distance.current.textContent !== text) distance.current.textContent = text;
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [loop, controller]);
  return (
    <div className={cx(ui.panelOverlay, styles.wayBack)}>
      <span ref={arrow} aria-hidden="true" className="grid size-6">
        <ArrowGlyph />
      </span>
      <p role="status" className="m-0">
        Get out of the blizzard
      </p>
      <span ref={distance} aria-hidden="true" className={styles.distance} />
    </div>
  );
}

/* ------------------------------------------------------------------ prompts */

interface PromptLine {
  text: string;
  /** What to press for it. */
  press?: { key: string; pad: PadAction };
}

const USE = { key: ROYALE_USE_KEYCAP, pad: "use" } as const;

/** The one line to show now, most pressing first. On phones the buttons say what they do themselves. */
export function promptFor(hud: RoyaleHudSnapshot, touch: boolean): PromptLine | null {
  if (hud.stage === "glide") return { text: touch ? "Use the stick to steer" : "Steer to where you want to land" };
  if (hud.frozen) return { text: "Frozen!" };
  if (hud.fireBlocked) return { text: FIRE_BLOCK_LABEL[hud.fireBlocked] };
  if (hud.climbing) return { text: "Jump to let go" };
  if (touch) return null;
  if (hud.vehicle >= 0) return { text: "Get out", press: USE };
  if (hud.canEnter >= 0) return { text: "Get in", press: USE };
  if (hud.swap) return { text: `Take ${gunName(hud.swap.gun, hud.swap.tier)}`, press: USE };
  return null;
}

function Prompt({ hud, touch }: { hud: RoyaleHudSnapshot; touch: boolean }) {
  const family = usePadHints();
  const line = promptFor(hud, touch);
  let mark: ReactNode = null;
  if (line?.press)
    mark = family ? (
      <PadGlyph input={line.press.pad} family={family} aria-hidden className="h-6" />
    ) : (
      <kbd aria-hidden="true" className={cx(manual.keycap, styles.key)}>
        {line.press.key}
      </kbd>
    );
  return (
    <p role="status" data-low={hud.vehicle >= 0 || hud.stage === "glide" || undefined} className={styles.prompt}>
      {line ? (
        <span className={ui.panelOverlay}>
          {mark}
          {line.text}
          {line.press ? <span className="sr-only">: press {family ? glyphLabel(line.press.pad, family) : line.press.key}</span> : null}
        </span>
      ) : null}
    </p>
  );
}

/* ------------------------------------------------------------------- pause */

function PauseMenu({ open, touch, onResume, onLeave }: { open: boolean; touch: boolean; onResume(): void; onLeave(): void }) {
  const titleId = useId();
  return (
    <Dialog open={open} onClose={onResume} titleId={titleId} size="wide">
      <div className="grid gap-5">
        <SheetHeader titleId={titleId} title="Paused" />
        <Action size="lg" block icon={<ResumeMark />} onClick={onResume}>
          Resume match
        </Action>
        <SettingsPanel touch={touch} />
        <QuietAction label="Leave match" note="Ends this match and takes you back to the hub." onClick={onLeave} />
      </div>
    </Dialog>
  );
}
