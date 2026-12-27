/**
 * Pure derivations for the battle HUD: cooldowns, agent activity labels and the centre
 * message (countdown, Go, overtime, final result). No React.
 */
import { RULES, SIM_HZ, type CommandKind } from "@lofi/game-core";
import type { AgentStatus, LoopStatus, Outcome, Phase, SimRole, TeamId } from "../contracts";
import type { IconName } from "./components/Icon";
import { COMMAND_ACTIVITY, STATUS_LABELS } from "./format";

/** "Go" stays up for the first 0.8 s of live play. */
const GO_TICKS = Math.round(0.8 * SIM_HZ);
/** The overtime banner shows for the first 2.5 s of overtime. */
const OVERTIME_BANNER_SECONDS = 2.5;
/** The timer turns to a warning for the last 10 s of regulation. */
const FINAL_SECONDS = 10;

/** Share of the command cooldown still to run, 0 (ready) to 1 (just used). */
export function cooldownFraction(cooldownSeconds: number, cooldownTotal: number): number {
  if (!(cooldownTotal > 0) || !(cooldownSeconds > 0)) return 0;
  return Math.min(1, cooldownSeconds / cooldownTotal);
}

export interface AgentActivity {
  label: string;
  icon: IconName | null;
  /** Stunned, knocked down or recovering: the agent can't act. */
  alert: boolean;
}

const ROLE_ACTIVITY: Record<SimRole, { label: string; icon: IconName }> = {
  collect: { label: "Collecting", icon: "role-collector" },
  escort: { label: "Escorting", icon: "role-defender" },
  disrupt: { label: "Hunting", icon: "role-disruptor" },
};

/** One word and an icon per agent card. Never colour alone: every state has a label. */
export function agentActivity(status: AgentStatus, simRole: SimRole, command: CommandKind | null): AgentActivity {
  switch (status) {
    case "stunned":
      return { label: STATUS_LABELS.stunned, icon: "stun", alert: true };
    case "knocked":
      return { label: STATUS_LABELS.knocked, icon: "stun", alert: true };
    case "recovering":
      return { label: STATUS_LABELS.recovering, icon: "vest-hourglass", alert: true };
    case "depositing":
      return { label: STATUS_LABELS.depositing, icon: "deposit", alert: false };
    case "carrying":
      return { label: command ? COMMAND_ACTIVITY[command] : STATUS_LABELS.carrying, icon: "fuel-cell", alert: false };
    case "moving":
      return command
        ? { label: COMMAND_ACTIVITY[command], icon: null, alert: false }
        : { ...ROLE_ACTIVITY[simRole], alert: false };
    default:
      return { label: STATUS_LABELS.idle, icon: null, alert: false };
  }
}

export interface CenterInput {
  status: LoopStatus;
  /** The battle is waiting for the 3D scene: its first load, or a reload mid-battle. */
  loading: boolean;
  countdown: number;
  tick: number;
  phase: Phase;
  secondsLeft: number;
  outcome: Outcome;
  playerTeam: TeamId;
  /** Deposits that win (the ruleset's fuelToWin); 20 when not given. */
  fuelToWin?: number;
}

/** One step of the battle's goal, shown as a chip under the countdown. */
export interface ObjectiveStep {
  icon: IconName;
  text: string;
}

export type CenterMessage =
  | { kind: "loading"; title: string; detail: string; objective: readonly ObjectiveStep[] | null }
  | { kind: "countdown"; title: string; detail: string; objective: readonly ObjectiveStep[] }
  | { kind: "go"; title: string; detail: null }
  | { kind: "overtime"; title: string; detail: string }
  | { kind: "result"; title: string; detail: string; tone: "win" | "loss" | "draw" };

/**
 * The goal in three steps (grab, bank, win) and as one sentence. It goes under the intro's
 * countdown, and under the loading card before it, so a first battle on a phone (no key
 * legend there) still says what to do.
 */
export function battleObjective(fuelToWin = 20): { steps: readonly ObjectiveStep[]; sentence: string } {
  // One object per target, so a selector returning it stays shallow-equal between HUD publishes.
  let goal = objectives.get(fuelToWin);
  if (!goal) {
    goal = {
      steps: [
        { icon: "fuel-cell", text: "Grab fuel" },
        { icon: "rocket", text: "Bring it to your rocket" },
        { icon: "trophy", text: `First to ${fuelToWin}` },
      ],
      sentence: `Grab fuel · bring it to your rocket · first to ${fuelToWin}`,
    };
    objectives.set(fuelToWin, goal);
  }
  return goal;
}

const objectives = new Map<number, { steps: readonly ObjectiveStep[]; sentence: string }>();

/** The big message in the middle of the screen, or null during normal play. */
export function centerMessage(input: CenterInput): CenterMessage | null {
  if (input.status === "intro" && input.loading) {
    const goal = battleObjective(input.fuelToWin);
    return { kind: "loading", title: "Loading the arena…", detail: "The countdown starts when it’s ready", objective: goal.steps };
  }
  if (input.status === "live" && input.loading) {
    return { kind: "loading", title: "Loading the arena…", detail: "The battle resumes when it’s ready", objective: null };
  }
  if (input.status === "intro") {
    const goal = battleObjective(input.fuelToWin);
    return { kind: "countdown", title: String(Math.max(1, input.countdown)), detail: goal.sentence, objective: goal.steps };
  }
  if (input.status === "outro" || input.status === "done") {
    if (input.outcome === "draw") return { kind: "result", title: "Draw", detail: "Nobody launches", tone: "draw" };
    if (input.outcome === "pending") return null;
    const won = input.outcome === (input.playerTeam === 0 ? "team0" : "team1");
    return won
      ? { kind: "result", title: "Victory", detail: "Your rocket is launching", tone: "win" }
      : { kind: "result", title: "Defeat", detail: "The rival rocket is launching", tone: "loss" };
  }
  if (input.tick < GO_TICKS) return { kind: "go", title: "Go", detail: null };
  if (input.phase === "overtime" && input.secondsLeft > RULES.overtimeSeconds - OVERTIME_BANNER_SECONDS) {
    return { kind: "overtime", title: "Overtime", detail: "The next deposit wins" };
  }
  return null;
}

export type TimerTone = "normal" | "final" | "overtime";

export function timerTone(phase: Phase, secondsLeft: number): TimerTone {
  if (phase === "overtime") return "overtime";
  if (phase === "regulation" && secondsLeft <= FINAL_SECONDS) return "final";
  return "normal";
}
