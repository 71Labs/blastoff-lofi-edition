/**
 * Accounts, for the rest of the game (docs/accounts.md). Signing in is optional.
 *
 * - `<AccountButton />`: "Sign in", or your name; opens the sheet.
 * - `useAccount()`: { status, account, records, sync }.
 * - `recordMatch(mode, { place, knockouts, seed })`: when a match ends.
 */
export { AccountButton } from "./AccountButton";
export { openSheet, recordMatch, savedIsland } from "./account-store";
export { useAccount } from "./use-account";
export { api } from "./api";
export type { Account, Board, BoardRow, Standing } from "./api";
export type { ModeRecord, Records, Outcome } from "./records";
