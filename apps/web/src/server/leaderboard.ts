/**
 * The leaderboard (docs/accounts.md): one board a mode, at `verified/<mode>`, each a sorted set of
 * account ids. Two numbers make a place, kept as one score: wins, then knockouts, and for Storm
 * Calls points, then right calls. Only the server's own findings get here: matches it has played
 * again (server/matches.ts) and calls it has settled (server/calls). The island isn't ranked: hours
 * of free play can't be played again.
 */
import { createHash } from "node:crypto";
import { accountKey, boardName, type Account } from "./accounts/accounts";
import type { Settings } from "./settings";
import type { KeyValueStore } from "./store";

export const BOARDS = ["royale", "battle", "calls"] as const;
export type Board = (typeof BOARDS)[number];
/** The boards shown here: the calls board comes and goes with its feature. */
export const openBoards = (settings: Settings): Board[] => BOARDS.filter((board) => board !== "calls" || settings.calls);
export type Boards<T> = Partial<Record<Board, T>>;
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

export const readBoards = (store: KeyValueStore, boards: readonly Board[]): Promise<Boards<BoardRow[]>> => each(boards, (board) => readBoard(store, board));

const each = async <T>(boards: readonly Board[], read: (board: Board) => Promise<T>): Promise<Boards<T>> =>
  Object.fromEntries(await Promise.all(boards.map(async (board) => [board, await read(board)] as const))) as Boards<T>;

export type Standing = { place: number; tally: Tally } | null;

export const readStandings = (store: KeyValueStore, accountId: string, boards: readonly Board[]): Promise<Boards<Standing>> =>
  each(boards, async (board) => {
    const at = await store.placeOf(boardKey(board), accountId);
    return at && { place: at.place, tally: tallyOf(at.score) };
  });
