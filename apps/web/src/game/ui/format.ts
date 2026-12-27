/** Copy and small formatting helpers shared by the screens. Pure; no React. */
import type { CommandKind } from "@lofi/game-core";
import type { AgentStatus } from "../contracts";
import type { IconName } from "./components/Icon";

/** 83.2 -> "1:24". Rounds up so the clock never shows 0:00 while time remains. */
export function formatClock(seconds: number): string {
  const whole = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

export const COMMAND_LABELS: Record<CommandKind, string> = {
  rush: "Rush",
  regroup: "Regroup",
  defend: "Defend",
};

export const COMMAND_ICONS: Record<CommandKind, IconName> = {
  rush: "cmd-rush",
  regroup: "cmd-regroup",
  defend: "cmd-defend",
};

/** Present-participle form for agent cards while a command steers them. */
export const COMMAND_ACTIVITY: Record<CommandKind, string> = {
  rush: "Rushing",
  regroup: "Regrouping",
  defend: "Defending",
};

export const STATUS_LABELS: Record<AgentStatus, string> = {
  stunned: "Stunned",
  // One word: "Knocked down" wraps on a 360 px card and makes the whole row jump.
  knocked: "Knocked",
  recovering: "Recovering",
  depositing: "Depositing",
  carrying: "Carrying",
  moving: "Moving",
  idle: "Waiting",
};
