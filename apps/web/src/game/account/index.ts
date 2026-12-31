/**
 * Accounts, for the rest of the game (docs/accounts.md). Signing in is optional.
 *
 * - `<AccountButton />`: "Sign in", or your name; opens the sheet.
 * - `useAccount()`: { status, account, records, sync }.
 * - `recordMatch(mode, { place, knockouts, seed })`: when a match ends, for your own record.
 * - `prepareRanked`, `takeRankedSeed`, `finishRanked`: what puts a match on the leaderboard.
 */
export { RankedNote } from "./RankedNote";
export { finishRanked, isRanked, prepareRanked, takeRankedSeed, useRankedStore } from "./ranked";
export { AccountButton } from "./AccountButton";
export { openSheet, recordMatch, savedIsland } from "./account-store";
export { useAccount } from "./use-account";
export { ApiError, api } from "./api";
export type { Account, Board, BoardRow, Boards, Standing } from "./api";
export type { ModeRecord, Records, Outcome } from "./records";
