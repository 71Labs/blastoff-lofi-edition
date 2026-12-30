/**
 * The leaderboard (docs/accounts.md): one board a mode, at `verified/<mode>`, each a sorted set of
 * account ids. Both go by wins, then knockouts, kept as one score. Only matches the server has
 * played again get here (server/matches.ts). The island isn't ranked: hours of free play can't be
 * played again.
 */
import { createHash } from "node:crypto";
import { accountKey, boardName, type Account } from "./accounts/accounts";
import type { KeyValueStore } from "./store";

export const BOARDS = ["royale", "battle"] as const;
export type Board = (typeof BOARDS)[number];
export type Tally = [first: number, second: number];

export interface BoardRow {
  /** Tells a player which row is theirs, without giving their account id away. */
  key: string;
  place: number;
  name: string;
  tally: Tally;
}

/** How many a board shows. */
export const BOARD_SIZE = 20;
const SECOND_MAX = 999_999;

export const boardKey = (board: Board) => `verified/${board}`;
export const scoreOf = ([first, second]: Tally): number => first * (SECOND_MAX + 1) + Math.min(second, SECOND_MAX);
export const tallyOf = (score: number): Tally => [Math.floor(score / (SECOND_MAX + 1)), score % (SECOND_MAX + 1)];
export const rowKey = (accountId: string) => createHash("sha256").update(`lofi-board-v1|${accountId}`).digest("hex").slice(0, 16);

async function readBoard(store: KeyValueStore, board: Board): Promise<BoardRow[]> {
  const ranked = await store.top(boardKey(board), BOARD_SIZE);
  const accounts = await store.getMany<Account>(ranked.map(({ member }) => accountKey(member)));
  return ranked.flatMap(({ member, score }, i) => {
    const account = accounts[i];
    return account ? [{ key: rowKey(member), place: i + 1, name: boardName(account), tally: tallyOf(score) }] : [];
  });
}

export async function readBoards(store: KeyValueStore): Promise<Record<Board, BoardRow[]>> {
  const [royale, battle] = await Promise.all(BOARDS.map((board) => readBoard(store, board)));
  return { royale: royale!, battle: battle! };
}

export type Standing = { place: number; tally: Tally } | null;

export async function readStandings(store: KeyValueStore, accountId: string): Promise<Record<Board, Standing>> {
  const [royale, battle] = await Promise.all(
    BOARDS.map(async (board) => {
      const at = await store.placeOf(boardKey(board), accountId);
      return at && { place: at.place, tally: tallyOf(at.score) };
    }),
  );
  return { royale: royale!, battle: battle! };
}
