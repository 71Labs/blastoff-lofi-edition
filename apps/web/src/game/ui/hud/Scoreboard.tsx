"use client";

import { useShallow } from "zustand/react/shallow";
import type { TeamId } from "../../contracts";
import { getCharacter } from "../../data/roster";
import { useGameStore } from "../../session";
import { Icon, TeamMark } from "../components/Icon";
import { Portrait } from "../components/Portrait";
import { DISPLAY_NUMBER } from "../components/type";
import { cx } from "../cx";
import styles from "../ui.module.css";
import { COMMAND_ICONS, COMMAND_LABELS, formatClock } from "../format";
import { agentActivity, timerTone } from "../hud-model";

/** Score bar: your score and the rival's out of the fuel needed, fuel pips, clock and overtime. */
export function Scoreboard() {
  const view = useGameStore(
    useShallow((state) => {
      const hud = state.hud;
      if (!hud) return null;
      const rival: TeamId = hud.playerTeam === 0 ? 1 : 0;
      return {
        playerTeam: hud.playerTeam,
        home: hud.scores[hud.playerTeam],
        away: hud.scores[rival],
        toWin: hud.fuelToWin,
        seconds: Math.ceil(hud.secondsLeft),
        phase: hud.phase,
        outcome: hud.outcome,
      };
    }),
  );
  if (!view) return null;
  const rival: TeamId = view.playerTeam === 0 ? 1 : 0;
  const tone = timerTone(view.phase, view.seconds);

  return (
    <section
      aria-label="Score"
      className={cx(
        styles.panelOverlay,
        styles.scoreBar,
        "grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 rounded-2xl px-3 py-2",
      )}
    >
      <TeamScore team={view.playerTeam} playerTeam={view.playerTeam} score={view.home} toWin={view.toWin} />
      <div className="grid justify-items-center gap-1">
        <p
          className={cx(
            DISPLAY_NUMBER,
            styles.scoreValue,
            "text-[2rem]",
            tone === "normal" ? "text-text-primary" : tone === "final" ? "text-status-danger" : "text-status-warning",
          )}
        >
          <span className="sr-only">Time left </span>
          {formatClock(view.seconds)}
        </p>
        <p
          className={cx(
            styles.scoreSub,
            "flex items-center gap-1 leading-4 whitespace-nowrap",
            tone === "overtime" ? "text-sm font-bold text-status-warning" : "text-xs text-text-secondary",
          )}
        >
          {tone === "overtime" ? (
            <>
              <Icon name="cooldown" tone="mono" className="size-4" />
              Overtime
            </>
          ) : view.phase === "finished" ? (
            // A winning deposit before the buzzer (rocket full, or overtime's next deposit) stops the clock early.
            view.seconds > 0 && view.outcome !== "draw" ? "Rocket launched" : "Full time"
          ) : (
            <span className="tabular-nums">First to {view.toWin}</span>
          )}
        </p>
      </div>
      <TeamScore team={rival} playerTeam={view.playerTeam} score={view.away} toWin={view.toWin} />
    </section>
  );
}

function TeamScore({ team, playerTeam, score, toWin }: { team: TeamId; playerTeam: TeamId; score: number; toWin: number }) {
  const home = team === playerTeam;
  return (
    <div className={cx("grid min-w-0 gap-1", !home && "justify-items-end")}>
      <p data-side={home ? "home" : "away"} className={cx(styles.scoreTeam, "grid gap-0.5 whitespace-nowrap", !home && "justify-items-end")}>
        {/* Mono eyebrow, like the rest of the app's labels; the team mark shows the side too. */}
        <span
          className={cx(
            "flex items-center gap-1 text-[0.6875rem] leading-4 font-medium tracking-[0.12em] text-text-secondary uppercase",
            !home && "flex-row-reverse",
          )}
        >
          <TeamMark team={team} playerTeam={playerTeam} />
          <span className={styles.scoreWord}>{home ? "You" : "Rival"}</span>
        </span>
        <span className={cx(DISPLAY_NUMBER, styles.scoreValue, "text-[2rem]")}>
          {score}
          <span className="sr-only"> of {toWin} fuel</span>
        </span>
      </p>
      <FuelPips filled={score} total={toWin} home={home} />
    </div>
  );
}

/** Pips in groups of five, filling from the outer edge toward the clock. Decorative: the score is text. */
function FuelPips({ filled, total, home }: { filled: number; total: number; home: boolean }) {
  const groups: number[] = [];
  for (let start = 0; start < total; start += 5) groups.push(start);
  return (
    <span aria-hidden="true" className={cx(styles.scorePips, "flex w-full gap-1", !home && "flex-row-reverse")}>
      {groups.map((start) => (
        <span key={start} className={cx("flex flex-1 gap-px", !home && "flex-row-reverse")}>
          {Array.from({ length: Math.min(5, total - start) }, (_, offset) => (
            <span
              key={offset}
              className={cx(
                "h-2 min-w-0 flex-1 rounded-[2px]",
                start + offset < filled ? (home ? "bg-team-home" : "bg-team-away") : "bg-meter-empty",
              )}
            />
          ))}
        </span>
      ))}
    </span>
  );
}

/**
 * The rival's crew as compact chips (portrait, fuel carried, a stun icon) plus their active
 * command.
 */
export function RivalStrip() {
  const view = useGameStore(
    useShallow((state) => {
      const hud = state.hud;
      if (!hud) return null;
      return { rival: (hud.playerTeam === 0 ? 1 : 0) as TeamId, command: hud.opponentCommand };
    }),
  );
  if (!view) return null;
  return (
    <div className="flex min-h-9 flex-wrap items-center justify-end gap-2">
      {view.command ? (
        <p
          className={cx(
            styles.panelOverlay,
            "me-auto flex h-9 items-center gap-1.5 rounded-full ps-2 pe-3 text-sm font-bold whitespace-nowrap",
          )}
        >
          <TeamMark team={view.rival} />
          <Icon name={COMMAND_ICONS[view.command]} className="size-4" />
          <span className={styles.rivalPrefix}>Rival: </span>
          {COMMAND_LABELS[view.command]}
        </p>
      ) : null}
      <ul aria-label="Rival crew" className="flex gap-1.5">
        {([0, 1, 2] as const).map((slot) => (
          <RivalChip key={slot} index={view.rival * 3 + slot} />
        ))}
      </ul>
    </div>
  );
}

function RivalChip({ index }: { index: number }) {
  const agent = useGameStore(
    useShallow((state) => {
      const entry = state.hud?.agents[index];
      return entry
        ? { id: entry.characterId, status: entry.status, simRole: entry.simRole, carrying: entry.carrying }
        : null;
    }),
  );
  const command = useGameStore((state) => state.hud?.opponentCommand ?? null);
  if (!agent) return null;
  const activity = agentActivity(agent.status, agent.simRole, command);
  const name = getCharacter(agent.id).name;
  return (
    <li
      className={cx(
        styles.panelOverlay,
        styles.rivalChip,
        "flex h-9 items-center gap-1 rounded-full p-0.5 pe-2",
        activity.alert && styles.alertEdge,
      )}
    >
      <Portrait id={agent.id} sizes="28px" className="size-7 rounded-full" dimmed={activity.alert} />
      {activity.alert && activity.icon ? (
        <Icon name={activity.icon} tone="mono" className="size-4 text-status-danger" />
      ) : null}
      {agent.carrying > 0 ? (
        <span aria-hidden="true" className={cx(styles.rivalCarry, "flex items-center gap-0.5 text-sm font-bold tabular-nums")}>
          <Icon name="fuel-cell" className="size-4" />
          {agent.carrying}
        </span>
      ) : null}
      <span className="sr-only">
        {name}: {activity.label}
        {agent.carrying > 0 ? `, carrying ${agent.carrying} fuel` : ""}
      </span>
    </li>
  );
}
