"use client";
/**
 * The open world's boss HUD:
 *
 *   bar        bottom centre, Wukong's place: the boss's name, its phases' pips, an hp bar with a
 *              damage trail (a hit's chunk lingers pale, then drains), an armour sliver over it
 *              while the relay feed holds the Frostwarden's pips, and a tag for what opens it up
 *              ("Overheated", "Guard broken", "Venting"). It comes up with "boss-start" (game-core
 *              bossBar: the boss in a fight nearest you) and goes when it falls (after the bar
 *              drains) or the fight resets. Locked on to a Bulwark (or one in your face), its own
 *              smaller bar.
 *   title      "boss-start": the name and its epithet, a moment high in the view (under the pill,
 *              clear of Lofi and the boss).
 *   victory    "boss-defeated": "<name> defeated" and what it gave (the scrap, the lift's power,
 *              a title) flying in one by one.
 *
 * Its own frame loop reads the walker; it re-renders only when the bar's numbers, the title or
 * the victory change; the damage trail is written straight into its node.
 */
import { campaign } from "@lofi/game-core";
import { useEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { cx } from "@/game/ui/cx";
import ui from "@/game/ui/ui.module.css";
import { follow } from "./hud-loop";
import styles from "./open-world.module.css";
import { bossBarModel, bossEpithet, sameBar, stepTrail, victoryLines, type BossBarModel } from "./boss-view";
import type { PlayRuntime } from "./OpenPlay";

/** The title card's and the victory card's time up (ms); a fallen boss's bar lingers this long (ms). */
const TITLE_MS = 3200;
const VICTORY_MS = 5600;
const DOWN_MS = 1400;
/** A Bulwark's bar shows when it's this near and fighting (m), or locked on. */
const CRUSHER_NEAR = 9;

export interface Title {
  key: number;
  kind: campaign.FoeKind;
  name: string;
  epithet: string;
}

export interface Victory {
  key: number;
  name: string;
  lines: string[];
}

/** The bar now: the boss in a fight (bossBar), else the Bulwark you're on or right by. */
function currentBar(chapter: campaign.ChapterWorld, state: campaign.CampaignWorldState, armourMax: number): BossBarModel | null {
  const boss = campaign.bossBar(chapter, state);
  if (boss) return boss.mode === "alert" ? null : bossBarModel(boss, armourMax);
  const views = campaign.bossViews(chapter, state);
  const lock = state.player.lock;
  const b = state.player.body;
  let best: campaign.BossView | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  for (const v of views) {
    if (v.kind !== "crusher" || v.hp <= 0 || v.mode === "dead") continue;
    const f = state.foes[v.foe];
    if (!f || !campaign.foeEngaged(f)) continue;
    const d = Math.hypot(f.x - b.x, f.z - b.z) / 1000;
    if (v.foe === lock) return bossBarModel(v, armourMax);
    if (d <= CRUSHER_NEAR && d < bestD) {
      best = v;
      bestD = d;
    }
  }
  return best ? bossBarModel(best, armourMax) : null;
}

export interface BossHud {
  bar: BossBarModel | null;
  title: Title | null;
  victory: Victory | null;
  trailRef: RefObject<HTMLSpanElement | null>;
}

/** The boss HUD's state, followed every frame (a re-render only when the bar, the title or the victory changes). */
export function useBossHud(runtime: PlayRuntime): BossHud {
  const [bar, setBar] = useState<BossBarModel | null>(null);
  const [title, setTitle] = useState<Title | null>(null);
  const [victory, setVictory] = useState<Victory | null>(null);
  const trailRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const walker = runtime.walker;
    const chapter = walker.chapter;
    const armourMax = chapter.bosses?.rules.armourPips ?? 3;
    let seenSeq = walker.seq;
    let last: BossBarModel | null = null;
    let downAt = -1;
    let trail = 1;
    let hitAt = Number.NEGATIVE_INFINITY;
    let lastShare = 1;
    let lastFoe = -1;
    let then = performance.now();
    let titleAt = -1;
    let victoryAt = -1;
    let key = 0;
    return follow(() => {
      const now = performance.now();
      const dt = Math.min(0.1, (now - then) / 1000);
      then = now;
      const state = walker.state;
      // The events: a boss waking (its title), a boss falling (its victory, with what the same tick gave).
      const flags: string[] = [];
      let scrap = 0;
      let fell: campaign.WorldEvent | null = null;
      for (const e of walker.log) {
        if (e.seq <= seenSeq) continue;
        if (e.kind === "boss-start") {
          const f = state.foes[e.index];
          if (f && f.kind !== "crusher") {
            const v = campaign.bossViews(chapter, state).find((x) => x.foe === e.index);
            key += 1;
            titleAt = now;
            setTitle({ key, kind: f.kind, name: v?.name ?? f.id, epithet: bossEpithet(f.kind) });
          }
        }
        if (e.kind === "flag" && e.id && e.amount === 1) flags.push(e.id);
        if (e.kind === "encounter-cleared" && chapter.encounters?.defs[e.index]?.kind === "boss") scrap += e.amount ?? 0;
        if (e.kind === "boss-defeated") fell = e;
      }
      seenSeq = walker.seq;
      if (fell) {
        const v = campaign.bossViews(chapter, state).find((x) => x.foe === fell!.index);
        key += 1;
        victoryAt = now;
        titleAt = -1;
        setTitle(null);
        setVictory({ key, name: v?.name ?? "Boss", lines: victoryLines(flags, scrap) });
      }
      if (titleAt >= 0 && now - titleAt > TITLE_MS) {
        titleAt = -1;
        setTitle(null);
      }
      if (victoryAt >= 0 && now - victoryAt > VICTORY_MS) {
        victoryAt = -1;
        setVictory(null);
      }
      // The bar: up while the fight's on; a fallen boss's drains and lingers a moment.
      let next = currentBar(chapter, state, armourMax);
      if (!next && last && !last.down) {
        const f = state.foes[last.foe];
        if (f && (f.mode === "dead" || f.hp <= 0)) {
          next = { ...last, hp: 0, down: true, tag: null, armour: 0, armourMax: 0 };
          downAt = now;
        }
      } else if (!next && last?.down && now - downAt < DOWN_MS) next = last;
      if (next && next.foe !== lastFoe) {
        lastFoe = next.foe;
        trail = next.hp / next.maxHp;
        lastShare = trail;
      }
      if (!next) lastFoe = -1;
      if (!sameBar(last, next)) {
        last = next;
        setBar(next);
      }
      // The damage trail: it holds a moment after a hit, then drains to the bar.
      if (next) {
        const share = next.hp / next.maxHp;
        if (share < lastShare - 1e-6) hitAt = now;
        lastShare = share;
        trail = stepTrail(trail, share, (now - hitAt) / 1000, dt);
        trailRef.current?.style.setProperty("--trail", trail.toFixed(4));
      }
      return next !== null;
    });
  }, [runtime]);

  return { bar, title, victory, trailRef };
}

/** The title and victory cards (over the view). */
export function BossCards({ hud }: { hud: BossHud }) {
  return (
    <>
      {hud.title ? <TitleCard key={hud.title.key} title={hud.title} /> : null}
      {hud.victory ? <VictoryCard key={hud.victory.key} victory={hud.victory} /> : null}
    </>
  );
}

/** The bar, bottom centre (desktop: under the prompts, the legend folded to a corner chip; phones: between the stick and the buttons). */
export function BossBar({ hud, touch }: { hud: BossHud; touch: boolean }) {
  const bar = hud.bar;
  if (!bar) return null;
  const share = Math.max(0, Math.min(1, bar.hp / bar.maxHp));
  const elite = bar.kind === "crusher";
  return (
    <section
      aria-label={bar.phases > 1 ? `${bar.name}, phase ${bar.phase} of ${bar.phases}` : bar.name}
      data-down={bar.down || undefined}
      className={cx(styles.bossBar, "flex w-full justify-center", touch && "absolute inset-x-0 bottom-[max(0.75rem,env(safe-area-inset-bottom))] px-4")}
    >
      <div className={cx(ui.panelOverlay, "grid gap-1.5 rounded-2xl px-4 pt-2 pb-2.5", elite ? "w-[min(22rem,100%)]" : touch ? "w-[min(30rem,max(15rem,calc(100vw-34rem)))]" : "w-[min(44rem,calc(100%-15rem))]")}>
        <div className="flex items-center justify-between gap-3">
          <span className="flex min-w-0 items-baseline gap-2.5">
            <span className={cx("lobby-label leading-none whitespace-nowrap text-text-primary", elite ? "text-base" : "text-lg")}>{bar.name}</span>
            {bar.phases > 1 ? <PhasePips phase={bar.phase} phases={bar.phases} /> : null}
          </span>
          {bar.tag ? <Tag text={bar.tag} /> : null}
        </div>
        {bar.armourMax > 0 ? <ArmourSliver armour={bar.armour} max={bar.armourMax} /> : null}
        <span role="meter" aria-label={`${bar.name}’s health`} aria-valuemin={0} aria-valuemax={bar.maxHp} aria-valuenow={Math.ceil(bar.hp)} className={cx(styles.bar, styles.bossTrack)} data-tone="guardian">
          <span ref={hud.trailRef} className={styles.bossTrail} />
          <span className={styles.barFill} style={{ "--bar-value": share } as CSSProperties} />
        </span>
      </div>
    </section>
  );
}

/** The phases as pips (the one it's in and those past lit). */
function PhasePips({ phase, phases }: { phase: number; phases: number }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className="eyebrow text-text-secondary">Phase {phase === 1 ? "I" : "II"}</span>
      <span aria-hidden="true" className="flex gap-1">
        {Array.from({ length: phases }, (_, k) => (
          <span key={k} className={styles.phasePip} data-on={k < phase || undefined} />
        ))}
      </span>
    </span>
  );
}

/** The relay feed's armour: a sliver of pips over the hp bar. */
function ArmourSliver({ armour, max }: { armour: number; max: number }) {
  return (
    <span role="meter" aria-label="Relay armour" aria-valuemin={0} aria-valuemax={max} aria-valuenow={armour} className="flex items-center gap-2">
      <span className="eyebrow text-text-secondary">Relay armour</span>
      <span className="flex flex-1 gap-1">
        {Array.from({ length: max }, (_, k) => (
          <span key={k} className={styles.armourPip} data-on={k < armour || undefined} />
        ))}
      </span>
    </span>
  );
}

/** What opens it up now, in words and a dot of its colour. */
function Tag({ text }: { text: string }) {
  const tone = text === "Overheated" ? "heat" : text === "Guard broken" ? "broken" : "venting";
  return (
    <span role="status" className={cx(styles.bossTag, "flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-sm font-bold whitespace-nowrap")} data-tone={tone}>
      <span aria-hidden="true" className={styles.bossTagDot} />
      {text}
    </span>
  );
}

/** "boss-start": the name and its epithet in the upper middle. */
function TitleCard({ title }: { title: Title }) {
  const eyebrow = title.kind === "dockwarden" ? "Guardian" : "Boss";
  return (
    <div role="status" className="pointer-events-none absolute inset-x-0 top-[max(6.5rem,13%)] flex justify-center px-4">
      <div className={cx(ui.panelOverlay, styles.bossTitle, "grid justify-items-center gap-1.5 rounded-2xl px-8 pt-3 pb-4 text-center")}>
        <span className="eyebrow text-ice">{eyebrow}</span>
        <span className="lobby-label text-4xl leading-none text-text-primary text-balance max-[47.99rem]:text-3xl">{title.name}</span>
        <span className="text-base font-semibold text-text-secondary text-pretty">{title.epithet}</span>
      </div>
    </div>
  );
}

/** "boss-defeated": the name and what it gave, flying in one by one. */
function VictoryCard({ victory }: { victory: Victory }) {
  return (
    <div role="status" className="pointer-events-none absolute inset-x-0 top-[max(6.5rem,13%)] flex justify-center px-4">
      <div className={cx(ui.panelOverlay, styles.bossVictory, "grid min-w-64 justify-items-center gap-2 rounded-2xl px-8 pt-3 pb-4 text-center")}>
        <span className="eyebrow text-story-trial-best">Victory</span>
        <span className="lobby-label text-3xl leading-none text-text-primary text-balance">{victory.name} defeated</span>
        {victory.lines.length > 0 ? (
          <ul className="m-0 grid list-none justify-items-center gap-1 p-0">
            {victory.lines.map((line, k) => (
              <li key={line} className={cx(styles.rewardLine, "text-base font-bold whitespace-nowrap text-text-primary tabular-nums")} style={{ "--k": k } as CSSProperties}>
                {line}
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </div>
  );
}
