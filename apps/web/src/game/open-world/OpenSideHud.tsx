"use client";
/**
 * The side activities on the open world's HUD (OpenHud places them; side.module.css):
 *
 *   TrialHud      under the pill while a course runs (Juniper's driving trials, Nima's Nine
 *                 Lives): the course and who set it, the clock (written straight into its node),
 *                 the gate you're on ("Gate 3 of 10"), your best and the medal targets (the one the
 *                 clock can still make lit, the ones it has passed struck through). At the finish
 *                 the card: the time, the medal it earned (a new one says so, with its scrap), a
 *                 new best, the targets with yours lit; a few seconds, then it goes.
 *   FishingMeter  with a line out (Drift's fishing): the shoal, what to do now ("Wait for a
 *                 bite", "Bite! Hook it", "Hold to reel"), on a bite the hook window draining,
 *                 while reeling the tension meter (the safe band 120 to 900 in blue, its top amber:
 *                 about to snap; the needle; "Running" while the fish pulls) and how far it's in.
 *                 Desktop: bottom centre over the prompts; phones: between the stick and the
 *                 buttons.
 *   CatchCard     a fish landed: its colour, its name, "New species" for the first and its scrap,
 *                 how many caught; a few seconds under the pill.
 *   RevealDialog  a lore entry unlocked (Boulder at 8, 16 and 24 fragments; Pema's network) or a
 *                 skin given (the Signal skin at 24): the kit's centred dialog, the game waits
 *                 under it; it waits for a conversation to close first (useRevealCards).
 *
 * Each hook runs its own frame loop over the walker and re-renders only when what it shows
 * changes (the meter in whole steps); the trial's clock is written straight into its node.
 */
import { campaign } from "@lofi/game-core";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type CSSProperties, type RefObject } from "react";
import { isCharacterId } from "@/game/data/roster";
import { Dialog } from "@/game/ui/components/Dialog";
import { Action } from "@/game/ui/components/Kit";
import { PadGlyph, PadMenuHints, usePadHints } from "@/game/ui/components/PadGlyph";
import { Portrait } from "@/game/ui/components/Portrait";
import { sheetClasses } from "@/game/ui/components/SheetDialog";
import { SheetHeader } from "@/game/ui/components/SheetHeader";
import { cx } from "@/game/ui/cx";
import manual from "@/game/ui/hud/manual.module.css";
import { ResumeMark } from "@/game/ui/hud/PauseDialog";
import ui from "@/game/ui/ui.module.css";
import { follow } from "./hud-loop";
import { trialClock } from "./drive-view";
import type { PlayRuntime } from "./OpenPlay";
import { OPEN_INTERACT_KEYCAP } from "./OpenPlay";
import { STRAIN_SHARE, lostLine, medalTargets, meterKey, modalCard, reelMeter, sameTrialPanel, sideCards, trialPanel, trialResult, type Medal, type ReelMeter, type SideCard, type TrialPanelView, type TrialResult } from "./side-view";
import { staffSkin } from "./story-view";
import styles from "./side.module.css";

/** The finish card's and the catch card's time up (ms). */
const FINISH_MS = 6500;
const CATCH_MS = 5200;

/* ------------------------------------------------------------------ trials */

export interface TrialHudState {
  panel: TrialPanelView | null;
  result: (TrialResult & { key: number }) | null;
}

/** The trial under way and a finish just now, followed every frame (the clock straight into `clockRef`). */
export function useTrialHud(runtime: PlayRuntime, clockRef: RefObject<HTMLSpanElement | null>): TrialHudState {
  const [panel, setPanel] = useState<TrialPanelView | null>(null);
  const [result, setResult] = useState<TrialHudState["result"]>(null);
  useEffect(() => {
    const walker = runtime.walker;
    let seen = walker.seq;
    let shownAt = -1;
    return follow(() => {
      const now = performance.now();
      const state = walker.state;
      for (let i = 0; i < walker.log.length; i += 1) {
        const e = walker.log[i]!;
        if (e.seq <= seen) continue;
        if (e.kind === "trial-finish") {
          const same = walker.log.filter((x) => x.tick === e.tick);
          const before = campaign.trialBest(state, e.index);
          const r = trialResult(walker.chapter, e, same, before);
          if (r) {
            // The best kept now includes this run: newBest when this is it.
            r.newBest = r.best === r.ticks;
            setResult({ ...r, key: e.seq });
            shownAt = now;
          }
        }
        if (e.kind === "trial-medal") {
          const c = walker.chapter.trials[e.index];
          const medal = ["", "Bronze", "Silver", "Gold"][e.amount ?? 0];
          if (c && medal) runtime.toasts.push(`${medal} medal · ${c.name}`, now);
        }
        if (e.kind === "trial-start") {
          setResult(null);
          shownAt = -1;
        }
      }
      seen = walker.seq;
      if (shownAt >= 0 && now - shownAt > FINISH_MS) {
        shownAt = -1;
        setResult(null);
      }
      const next = trialPanel(walker.chapter, state);
      setPanel((old) => (sameTrialPanel(old, next) ? old : next));
      if (next && clockRef.current) clockRef.current.textContent = trialClock(state.tick - state.trial.startTick);
      return next !== null;
    });
  }, [runtime, clockRef]);
  return { panel, result };
}

export function MedalMark({ medal, size = "sm", className }: { medal: Medal; size?: "sm" | "lg"; className?: string }) {
  return <span aria-hidden="true" data-medal={medal} data-size={size} className={cx(styles.medal, className)} />;
}

/** The medal times, gold first: `reach` lit (the clock can still make it), the faster ones gone; at a finish, `earned` lit. */
function Targets({ course, reach, earned }: { course: campaign.TrialCourse; reach: Medal; earned: Medal | null }) {
  const targets = medalTargets(course);
  if (targets.length === 0) return null;
  return (
    <ul aria-label="Medals" className="m-0 flex list-none flex-wrap justify-center gap-x-3 gap-y-1 p-0">
      {targets.map((t) => {
        const state = earned !== null ? (t.medal === earned ? "earned" : "") : t.medal === reach ? "reach" : t.medal > reach ? "gone" : "";
        return (
          <li key={t.medal} data-state={state} className={styles.target}>
            <MedalMark medal={t.medal} />
            <span className="sr-only">{t.label}:</span>
            {trialClock(t.ticks)}
          </li>
        );
      })}
    </ul>
  );
}

/** Under the pill: the course running (its clock, gate, best and medals), or the finish card. */
export function TrialHud({ runtime, hud, clockRef }: { runtime: PlayRuntime; hud: TrialHudState; clockRef: RefObject<HTMLSpanElement | null> }) {
  const { panel, result } = hud;
  if (panel) {
    const course = runtime.walker.chapter.trials[panel.course];
    if (!course) return null;
    return (
      <section aria-label={`${panel.name}, ${panel.giver}’s ${panel.drive ? "trial" : "course"}`} className={cx(ui.panelOverlay, "grid min-w-60 justify-items-center gap-1.5 rounded-2xl px-4 pt-2 pb-2.5")}>
        <span className="flex items-baseline gap-2">
          <span className="lobby-label text-base leading-none whitespace-nowrap text-text-primary">{panel.name}</span>
          <span className="eyebrow whitespace-nowrap text-text-secondary">{panel.giver}’s {panel.drive ? "trial" : "course"}</span>
        </span>
        <span ref={clockRef} role="timer" className="text-3xl leading-none font-semibold text-text-primary tabular-nums">
          0:00.00
        </span>
        <span className="flex items-center gap-3 text-sm font-semibold text-text-secondary">
          <span className="tabular-nums whitespace-nowrap">{panel.progress}</span>
          {panel.best >= 0 ? (
            <span className="flex items-center gap-1.5 tabular-nums whitespace-nowrap">
              {panel.bestMedal > 0 ? <MedalMark medal={panel.bestMedal} /> : null}
              Best {trialClock(panel.best)}
            </span>
          ) : null}
        </span>
        <Targets course={course} reach={panel.reach} earned={null} />
      </section>
    );
  }
  if (!result) return null;
  const course = runtime.walker.chapter.trials[result.course];
  if (!course) return null;
  const medal = result.medal;
  const medalName = ["No medal", "Bronze", "Silver", "Gold"][medal];
  return (
    <section key={result.key} role="status" aria-label={`${result.name} finished`} className={cx(ui.panelOverlay, styles.card, "grid min-w-64 justify-items-center gap-2 rounded-2xl px-6 pt-3 pb-3.5 text-center")}>
      <span className="eyebrow text-text-secondary">{result.name}</span>
      <span className="flex items-center gap-3">
        {medal > 0 ? <MedalMark medal={medal} size="lg" /> : null}
        <span className="grid justify-items-start gap-1">
          <span className={cx("text-3xl leading-none font-semibold tabular-nums", result.newBest ? "text-story-trial-best" : "text-text-primary")}>{trialClock(result.ticks)}</span>
          <span className="lobby-label text-base leading-none text-text-primary">{medal > 0 ? `${medalName} medal` : medalName}</span>
        </span>
      </span>
      <span className="text-sm font-semibold text-pretty text-text-secondary">
        {result.newMedal && result.scrap > 0 ? `New medal · +${result.scrap} scrap` : result.newBest ? "New best" : `Best ${trialClock(result.best)}`}
      </span>
      <Targets course={course} reach={0} earned={medal} />
    </section>
  );
}

/* ------------------------------------------------------------------ fishing */

interface FishingHud {
  meter: ReelMeter;
  name: string;
  boat: boolean;
}

function useFishing(runtime: PlayRuntime): FishingHud | null {
  const [view, setView] = useState<FishingHud | null>(null);
  useEffect(() => {
    const walker = runtime.walker;
    const fishing = walker.chapter.fishing;
    if (!fishing) return undefined;
    let key = "";
    let seen = walker.seq;
    return follow(() => {
      const v = campaign.fishingView(fishing, walker.state);
      const meter = v ? reelMeter(v, fishing.rules.hookTicks) : null;
      const k = v ? `${v.shoal}:${meterKey(meter)}` : "";
      if (k !== key) {
        key = k;
        setView(v && meter ? { meter, name: v.name, boat: v.boat } : null);
      }
      // A fish lost says why (not a reel-in you chose).
      for (const e of walker.log) {
        if (e.seq <= seen) continue;
        if (e.kind === "fish-lost") {
          const line = lostLine(e.text);
          if (line) runtime.toasts.push(line, performance.now());
        }
      }
      seen = walker.seq;
      return v !== null;
    });
  }, [runtime]);
  return view;
}

/** A keycap (E) or the pad's button for Interact; nothing on touch (the button is under the thumb). */
function InteractHint({ touch }: { touch: boolean }) {
  const family = usePadHints();
  if (touch) return null;
  if (family) return <PadGlyph input="interact" family={family} aria-hidden className="size-6 text-text-primary" />;
  return (
    <kbd aria-hidden="true" className={cx(manual.keycap, "grid size-6 place-items-center rounded-[0.35rem] font-sans text-xs font-extrabold text-text-primary")}>
      {OPEN_INTERACT_KEYCAP}
    </kbd>
  );
}

/** With a line out: what to do now, the bite's window, the reel's tension and how far it's in. */
export function FishingMeter({ runtime, touch }: { runtime: PlayRuntime; touch: boolean }) {
  const hud = useFishing(runtime);
  if (!hud) return null;
  const m = hud.meter;
  const what =
    m.phase === "cast" || m.phase === "wait" ? "Wait for a bite" : m.phase === "bite" ? "Bite! Hook it" : m.zone === "strain" ? "Ease off: it’ll snap" : m.zone === "slack" ? "Reel: it’s slipping" : "Hold to reel";
  return (
    <section
      aria-label={`Fishing at ${hud.name}`}
      className={cx("flex w-full justify-center", touch && "absolute inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] px-4")}
    >
      <div className={cx(ui.panelOverlay, styles.card, "grid gap-2 rounded-2xl px-4 pt-2 pb-3", touch ? "w-[min(22rem,max(13rem,calc(100vw-36rem)))]" : "w-[min(26rem,calc(100%-2rem))]")}>
        <p className="m-0 flex items-center justify-between gap-3">
          <span className="eyebrow truncate text-text-secondary">{hud.boat ? "Fishing from the boat" : "Fishing"} · {hud.name}</span>
          <span data-on={m.running} className={styles.run}>
            Running
          </span>
        </p>
        <p role="status" key={m.phase} className={cx("m-0 flex items-center gap-2", m.phase === "bite" && styles.bite)}>
          {m.phase === "bite" || m.phase === "reel" ? <InteractHint touch={touch} /> : null}
          <span className={cx("lobby-label leading-none whitespace-nowrap", m.phase === "bite" ? "text-xl text-ice" : "text-lg text-text-primary")}>{what}</span>
        </p>
        {m.phase === "bite" ? (
          <span aria-hidden="true" className={styles.hook} style={{ "--h": m.hook.toFixed(2) } as CSSProperties}>
            <span />
          </span>
        ) : null}
        {m.phase === "reel" ? (
          <>
            <span
              role="meter"
              aria-label="Line tension"
              aria-valuemin={0}
              aria-valuemax={1000}
              aria-valuenow={Math.round(m.tension * 1000)}
              aria-valuetext={m.zone === "safe" ? "In the safe band" : m.zone === "strain" ? "Near snapping" : "Too slack"}
              data-zone={m.zone}
              className={styles.reel}
              style={{ "--min": m.min, "--max": m.max, "--strain": STRAIN_SHARE, "--t": m.tension.toFixed(3) } as CSSProperties}
            >
              <span className={styles.band} />
              <span className={styles.needle} />
            </span>
            <span className="flex items-center gap-2">
              <span className="eyebrow shrink-0 text-text-secondary">Reeled in</span>
              <span role="meter" aria-label="Reeled in" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(m.progress * 100)} className={cx(styles.progress, "flex-1")} style={{ "--p": m.progress.toFixed(3) } as CSSProperties}>
                <span />
              </span>
            </span>
          </>
        ) : null}
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ fish */

/** A fish's shape (the catch log's silhouettes, the catch card), coloured per species once caught. */
export function FishGlyph({ species, caught, className }: { species: string; caught: boolean; className?: string }) {
  const eel = species === "lighthouse-eel";
  return (
    <svg viewBox="0 0 48 24" aria-hidden="true" focusable="false" data-species={species} data-caught={caught} className={cx(styles.fish, className)}>
      {eel ? (
        <path d="M4 12c6-6 12-6 18 0s12 6 18 0l4-3v6l-4-3c-6 6-12 6-18 0S10 6 4 12Z" fill="currentColor" />
      ) : (
        <path d="M3 12c5-7 14-9 24-7 5 1 8 4 10 7-2 3-5 6-10 7-10 2-19 0-24-7Zm34 0 9-7v14Z" fill="currentColor" />
      )}
      <circle cx={eel ? 7 : 10} cy={eel ? 11 : 10.5} r="1.6" fill="var(--color-surface-scene)" />
    </svg>
  );
}

/* ------------------------------------------------------------------ the catch card */

/** A fish landed: up for a few seconds under the pill (role=status). */
export function CatchCard({ runtime }: { runtime: PlayRuntime }) {
  const [card, setCard] = useState<(Extract<SideCard, { kind: "catch" }> & { key: number }) | null>(null);
  useEffect(() => {
    const walker = runtime.walker;
    let seen = walker.seq;
    let at = -1;
    return follow(() => {
      const now = performance.now();
      const fresh = walker.seq === seen ? [] : walker.log.filter((e) => e.seq > seen);
      seen = walker.seq;
      for (const c of sideCards(walker.chapter, fresh)) {
        if (c.kind !== "catch") continue;
        setCard({ ...c, key: now });
        at = now;
      }
      if (at >= 0 && now - at > CATCH_MS) {
        at = -1;
        setCard(null);
      }
      return false;
    });
  }, [runtime]);
  if (!card) return null;
  return (
    <section key={card.key} role="status" aria-label={`Caught a ${card.name}`} className={cx(ui.panelOverlay, styles.card, "grid w-[min(20rem,calc(100vw-2rem))] grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 rounded-2xl px-4 pt-2.5 pb-3")}>
      <FishGlyph species={card.id} caught className="row-span-2 h-8 w-16" />
      <span className="flex items-baseline gap-2">
        <span className={cx("eyebrow", card.first ? "text-ice" : "text-text-secondary")}>{card.first ? "New species" : "Catch"}</span>
        <span className="text-xs font-semibold text-text-secondary tabular-nums">
          {card.caught} caught{card.scrap > 0 ? ` · +${card.scrap} scrap` : ""}
        </span>
      </span>
      <span className="lobby-label text-xl leading-tight text-text-primary">{card.name}</span>
      {card.first ? <span className="col-span-2 text-sm leading-snug text-pretty text-text-secondary">{card.blurb}</span> : null}
    </section>
  );
}

/* ------------------------------------------------------------------ lore and skins */

/**
 * The lore and skin cards waiting: from the log as they come, shown one at a time once nothing
 * else is up (`blocked`: a conversation, a menu, the workbench, the ending). `close` shows the next.
 */
export function useRevealCards(runtime: PlayRuntime, blocked: boolean): { card: SideCard | null; close: (card: SideCard | null) => void } {
  const [queue, setQueue] = useState<SideCard[]>([]);
  useEffect(() => {
    const walker = runtime.walker;
    let seen = walker.seq;
    const timer = window.setInterval(() => {
      if (walker.seq === seen) return;
      const fresh = walker.log.filter((e) => e.seq > seen);
      seen = walker.seq;
      if (fresh.length === 0) return;
      const cards = sideCards(walker.chapter, fresh).filter(modalCard);
      if (cards.length > 0) setQueue((q) => [...q, ...cards]);
    }, 120);
    return () => window.clearInterval(timer);
  }, [runtime]);
  // Not while a conversation is open (Boulder's turn-in: the card comes after his last line).
  const talking = useTalking(runtime);
  // Only the card shown goes (the dialog's own close event after the last one is a no-op).
  const close = useCallback((card: SideCard | null) => setQueue((q) => (card !== null && q[0] === card ? q.slice(1) : q)), []);
  return { card: blocked || talking ? null : (queue[0] ?? null), close };
}

function useTalking(runtime: PlayRuntime): boolean {
  const [talking, setTalking] = useState(false);
  useEffect(() => {
    const timer = window.setInterval(() => {
      const on = runtime.walker.state.dialogue !== null;
      setTalking((old) => (old === on ? old : on));
    }, 120);
    return () => window.clearInterval(timer);
  }, [runtime]);
  return talking;
}

/** A lore entry unlocked or a skin given: the kit's centred dialog (the game waits), one bright action. */
export function RevealDialog({ card, chapter, onClose }: { card: SideCard | null; chapter: campaign.ChapterWorld; onClose: (card: SideCard | null) => void }) {
  const titleId = useId();
  // The last card stays drawn while the dialog closes.
  const last = useRef<SideCard | null>(null);
  if (card) last.current = card;
  const shown = card ?? last.current;
  const from = useMemo(() => {
    if (!shown || shown.kind !== "lore" || !shown.from) return null;
    return chapter.story?.npcs.find((n) => n.id === shown.from) ?? null;
  }, [shown, chapter]);
  const open = card !== null && card.kind !== "catch";
  let body = null;
  if (shown?.kind === "lore") {
    const eyebrow = shown.fragments ? `${shown.fromName ?? "Boulder"} decoded ${shown.fragments} of 24 fragments` : shown.fromName ? `From ${shown.fromName}` : "Lore";
    body = (
      <>
        <SheetHeader titleId={titleId} title={shown.title} description={eyebrow} />
        <div className={cx(sheetClasses.card, "grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 p-3")}>
          {from?.characterId && isCharacterId(from.characterId) ? <Portrait id={from.characterId} sizes="48px" className="size-12 rounded-lg" /> : <span aria-hidden="true" className="size-12" />}
          <p className="m-0 text-base leading-relaxed text-pretty text-text-primary">{shown.text}</p>
        </div>
        <p className="m-0 text-sm text-pretty text-text-secondary">Kept in the journal, under Lore.</p>
      </>
    );
  } else if (shown?.kind === "skin") {
    const skin = staffSkin(shown.id);
    body = (
      <>
        <SheetHeader titleId={titleId} title={shown.name} description="New staff skin" />
        <div className={cx(sheetClasses.card, "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-3 p-3")}>
          <span aria-hidden="true" className="flex h-12 w-24 items-center">
            {/* The staff in its colours: the shaft, the caps and the lights. */}
            <span className="relative block h-2.5 w-full rounded-full" style={{ background: skin.shaft }}>
              <span className="absolute -start-1 top-1/2 size-4 -translate-y-1/2 rounded-full" style={{ background: skin.caps }} />
              <span className="absolute -end-1 top-1/2 size-4 -translate-y-1/2 rounded-full" style={{ background: skin.caps }} />
              <span className="absolute start-1/2 top-1/2 size-2.5 -translate-1/2 rounded-full" style={{ background: skin.lights }} />
            </span>
          </span>
          <p className="m-0 text-base leading-snug text-pretty text-text-primary">{shown.blurb} Equip it at the workbench in the safehouse.</p>
        </div>
      </>
    );
  }
  return (
    <Dialog open={open} onClose={() => onClose(card)} titleId={titleId}>
      <div className="grid gap-5 [@media(orientation:landscape)_and_(max-height:32rem)]:gap-3">
        {body}
        <Action tone="primary" icon={<ResumeMark />} onClick={() => onClose(card)} size="lg" block data-autofocus>
          Continue
        </Action>
        <PadMenuHints back="Continue" />
      </div>
    </Dialog>
  );
}
