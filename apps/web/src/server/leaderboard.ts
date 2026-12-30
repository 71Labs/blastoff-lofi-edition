/**
 * The leaderboard (docs/accounts.md): one board a mode, at `board/<mode>`, each a sorted set of
 * account ids. Every board goes by two numbers, the second splitting ties: wins then knockouts in
 * the matches, quests then finds on the island. They're kept as one score.
 */
import { createHash } from "node:crypto";
import { accountKey, boardName, type Account } from "./accounts/accounts";
import type { KeyValueStore } from "./store";

export const BOARDS = ["royale", "battle", "island"] as const;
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

export const boardKey = (board: Board) => `board/${board}`;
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
  const [royale, battle, island] = await Promise.all(BOARDS.map((board) => readBoard(store, board)));
  return { royale: royale!, battle: battle!, island: island! };
}

export type Standing = { place: number; tally: Tally } | null;

export async function readStandings(store: KeyValueStore, accountId: string): Promise<Record<Board, Standing>> {
  const [royale, battle, island] = await Promise.all(
    BOARDS.map(async (board) => {
      const at = await store.placeOf(boardKey(board), accountId);
      return at && { place: at.place, tally: tallyOf(at.score) };
    }),
  );
  return { royale: royale!, battle: battle!, island: island! };
}
