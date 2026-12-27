"use client";
/**
 * The journal, the pause menu's second tab (OpenPause), in the kit's sheet pieces:
 *
 *   Quests      under way (the tracked one first, marked), then done; each with its journal
 *               lines (the summary, every stage reached, the ending line once done)
 *   Completion  the chapter's 100% (game-core completion), and what counts toward it
 *   Lore        the audio logs heard (where they were), then the lore entries unlocked (game-core
 *               loreJournal: Boulder's decodes, the beacon network), with who they came from
 *   Crew        everyone on the island, where they are now; the ones you haven't met yet say so
 *   Trials      Juniper's and Nima's courses: your best on each and its medal (game-core trialViews)
 *   Catch log   Drift's six species: a silhouette and "???" until caught, then its colour, name,
 *               how many and its note; where each bites (game-core catchLog)
 *
 * `journalOf` reads it all from the state when the menu opens.
 */
import { campaign, openWorld } from "@lofi/game-core";
import { useId } from "react";
import { isCharacterId } from "@/game/data/roster";
import { Bar, Eyebrow } from "@/game/ui/components/Kit";
import { Portrait } from "@/game/ui/components/Portrait";
import { sheetClasses } from "@/game/ui/components/SheetDialog";
import { cx } from "@/game/ui/cx";
import { crewEntries, journalGroups, loreEntries, type CrewEntry, type JournalGroups, type LoreEntry } from "./story-view";
import { catchRows, type CatchRow } from "./side-view";
import { FishGlyph, MedalMark } from "./OpenSideHud";
import { trialClock } from "./drive-view";
import story from "./story.module.css";

export interface JournalData {
  quests: JournalGroups;
  tracked: string | null;
  lore: LoreEntry[];
  crew: CrewEntry[];
  /** The chapter's 100% (game-core completion): its share and each part's count. */
  completion: { percent: number; items: { id: string; label: string; done: number; of: number }[] };
  /** Every course: its best and medal. */
  trials: { id: string; name: string; giver: string; best: number; medal: campaign.Medal }[];
  /** The catch log (silhouettes until caught). */
  catches: CatchRow[];
}

/** The chapter's audio logs (their ids, titles and districts), from chapter 1's content. */
function chapterLogs(chapter: campaign.ChapterWorld): { id: string; title: string; district: string | null }[] {
  try {
    return campaign
      .ch1ObjectDefs({ structures: chapter.structures, climbs: chapter.climbs, traversal: chapter.traversal, piers: chapter.piers, standY: (x, z) => openWorld.standY(chapter.world, x, z) })
      .logs.map((l) => ({ id: l.id, title: l.title, district: l.district }));
  } catch {
    return [];
  }
}

const logsCache = new WeakMap<campaign.ChapterWorld, { id: string; title: string; district: string | null }[]>();

export function journalOf(chapter: campaign.ChapterWorld, state: campaign.CampaignWorldState): JournalData | null {
  const sc = campaign.storyCtxOf(chapter);
  if (!sc) return null;
  let logs = logsCache.get(chapter);
  if (!logs) {
    logs = chapterLogs(chapter);
    logsCache.set(chapter, logs);
  }
  const tracked = campaign.trackedQuest(sc, state)?.id ?? null;
  return {
    quests: journalGroups(campaign.journal(sc, state), tracked),
    tracked,
    lore: loreEntries(logs, chapter.districts, state.inventory.logs, campaign.loreJournal(sc.story.lore, state), sc.story.speakers),
    crew: crewEntries(sc.story, state),
    completion: campaign.completion(chapter, state),
    trials: campaign.trialViews(chapter, state).map((t) => ({ id: t.id, name: t.name, giver: t.giver, best: t.best, medal: t.medal })),
    catches: catchRows(chapter, state),
  };
}

export function JournalPanel({ data }: { data: JournalData }) {
  const completionId = useId();
  const questsId = useId();
  const loreId = useId();
  const crewId = useId();
  const trialsId = useId();
  const catchId = useId();
  const { active, done } = data.quests;
  const caught = data.catches.filter((c) => c.caught > 0).length;
  return (
    <div className={story.pause}>
      <div className={story.pausePart}>
        <section aria-labelledby={completionId} className={cx(sheetClasses.card, "grid gap-2 p-3")}>
          <p className="m-0 flex items-baseline justify-between gap-3">
            <span id={completionId} className="lobby-label text-base text-text-primary">
              Completion
            </span>
            <span className="text-lg font-semibold tabular-nums">{data.completion.percent}%</span>
          </p>
          <Bar value={data.completion.percent / 100} />
          <details className="group">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-text-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring">
              <span>What counts</span>
              <span aria-hidden="true" className="group-open:rotate-180 motion-safe:transition-transform">
                ▾
              </span>
            </summary>
            <dl className="m-0 grid grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] gap-x-4 gap-y-1">
              {data.completion.items.map((item) => (
                <div key={item.id} className="flex items-baseline justify-between gap-2 text-sm">
                  <dt className="text-text-secondary">{item.label}</dt>
                  <dd className={cx("m-0 tabular-nums", item.done >= item.of ? "text-text-primary" : "text-text-secondary")}>
                    {item.done}/{item.of}
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        </section>
        <section aria-labelledby={questsId} className="grid gap-3">
          <Eyebrow as="h3" id={questsId}>
            Quests
          </Eyebrow>
          {active.length === 0 && done.length === 0 ? <p className="m-0 text-sm text-pretty text-text-secondary">Nothing yet. Talk to the crew round the island.</p> : null}
          {active.length > 0 ? (
            <ul className="m-0 grid list-none gap-2 p-0" aria-label="Under way">
              {active.map((q) => (
                <QuestCard key={q.id} entry={q} tracked={q.id === data.tracked} />
              ))}
            </ul>
          ) : null}
          {done.length > 0 ? (
            <details className={cx(sheetClasses.card, "group p-3")}>
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 font-semibold text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring">
                <span>
                  Done <span className="tabular-nums text-text-secondary">{done.length}</span>
                </span>
                <span aria-hidden="true" className="text-text-secondary group-open:rotate-180 motion-safe:transition-transform">
                  ▾
                </span>
              </summary>
              <ul className="m-0 mt-2 grid list-none gap-2 p-0">
                {done.map((q) => (
                  <QuestCard key={q.id} entry={q} tracked={false} />
                ))}
              </ul>
            </details>
          ) : null}
        </section>
        <section aria-labelledby={loreId} className="grid gap-3">
          <Eyebrow as="h3" id={loreId}>
            Lore
          </Eyebrow>
          {data.lore.length === 0 ? (
            <p className="m-0 text-sm text-pretty text-text-secondary">Audio logs you play, and what the crew work out from what you bring them, are kept here.</p>
          ) : (
            <ul className={cx(sheetClasses.card, sheetClasses.rows, "m-0 list-none p-0")}>
              {data.lore.map((l) => (
                <li key={l.id} className="grid gap-1 px-3 py-2.5">
                  <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="font-semibold text-text-primary">{l.title}</span>
                    <span className="eyebrow text-text-secondary">{l.kind === "log" ? (l.where ?? "Audio log") : (l.where ?? "Found")}</span>
                  </span>
                  {l.text ? <span className="text-sm leading-snug text-pretty text-text-secondary">{l.text}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
      <div className={story.pausePart}>
        {data.trials.length > 0 ? (
          <section aria-labelledby={trialsId} className="grid gap-3">
            <Eyebrow as="h3" id={trialsId}>
              Trials
            </Eyebrow>
            <ul className={cx(sheetClasses.card, sheetClasses.rows, "m-0 list-none p-0")}>
              {data.trials.map((t) => (
                <li key={t.id} className="flex min-h-11 items-center justify-between gap-3 px-3 py-2">
                  <span className="grid min-w-0 gap-0.5">
                    <span className="font-semibold text-text-primary">{t.name}</span>
                    <span className="text-xs text-text-secondary">{t.giver}’s</span>
                  </span>
                  <span className="flex shrink-0 items-center gap-2">
                    {t.medal > 0 ? <MedalMark medal={t.medal} /> : null}
                    <span className="sr-only">{t.medal > 0 ? `${["", "Bronze", "Silver", "Gold"][t.medal]} medal,` : ""}</span>
                    <span className={cx("text-sm tabular-nums", t.best >= 0 ? "text-text-primary" : "text-text-secondary")}>{t.best >= 0 ? trialClock(t.best) : "Not run"}</span>
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        {data.catches.length > 0 ? (
          <section aria-labelledby={catchId} className="grid gap-3">
            <Eyebrow as="h3" id={catchId}>
              Catch log{" "}
              <span className="tabular-nums">
                {caught}/{data.catches.length}
              </span>
            </Eyebrow>
            <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(13rem,1fr))] gap-2 p-0">
              {data.catches.map((c) => (
                <li key={c.id} className={cx(sheetClasses.card, "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 p-2.5")}>
                  <FishGlyph species={c.id} caught={c.caught > 0} className="row-span-2 h-7 w-14" />
                  <span className="flex items-baseline justify-between gap-2">
                    <span className={cx("lobby-label text-base leading-tight", c.name ? "text-text-primary" : "text-text-secondary")}>{c.name ?? "???"}</span>
                    {c.caught > 0 ? <span className="text-xs text-text-secondary tabular-nums">×{c.caught}</span> : null}
                  </span>
                  <span className="text-xs leading-snug text-pretty text-text-secondary">{c.blurb ?? `Bites at ${c.where}`}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <section aria-labelledby={crewId} className="grid gap-3">
          <Eyebrow as="h3" id={crewId}>
            Crew
          </Eyebrow>
          <ul className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(11.5rem,1fr))] gap-2 p-0">
            {data.crew.map((c) => (
              <li key={c.id} className={cx(sheetClasses.card, "grid grid-cols-[auto_minmax(0,1fr)] items-center gap-2.5 p-2")}>
                {c.characterId && isCharacterId(c.characterId) ? <Portrait id={c.characterId} sizes="40px" dimmed={!c.met} className="size-10 rounded-lg" /> : <span className="size-10" />}
                <span className="grid min-w-0 gap-0.5">
                  <span className="lobby-label text-base leading-tight text-text-primary">{c.name}</span>
                  <span className="text-sm leading-snug text-pretty text-text-secondary">{c.met ? c.role : "Not met yet"}</span>
                  {c.met && c.where ? <span className="text-xs leading-snug text-text-secondary">{c.where}</span> : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

function QuestCard({ entry, tracked }: { entry: campaign.JournalEntry; tracked: boolean }) {
  const [summary, ...rest] = entry.lines;
  return (
    <li className={cx(sheetClasses.card, "grid gap-1.5 p-3", tracked && "border-ice")}>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="lobby-label text-lg leading-tight text-text-primary">{entry.title}</span>
        <span className="eyebrow text-text-secondary">{entry.main ? "Main" : "Side"}</span>
        {tracked ? <span className="eyebrow text-accent-text">Tracking</span> : null}
        {entry.status === "complete" ? <span className="eyebrow text-text-secondary">Done</span> : null}
      </span>
      {summary ? <span className="text-sm leading-snug text-pretty text-text-secondary">{summary}</span> : null}
      {rest.length > 0 ? (
        <ul className="m-0 grid list-none gap-1 border-s border-border-subtle ps-3">
          {rest.map((line, k) => (
            <li key={`${k}:${line}`} className={cx("text-sm leading-snug text-pretty", k === rest.length - 1 && entry.status === "active" ? "font-semibold text-text-primary" : "text-text-secondary")}>
              {line}
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}
