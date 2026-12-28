/**
 * Accounts, for the rest of the game (docs/accounts.md). Signing in is optional.
 *
 * - `<AccountButton />`: "Sign in", or your name; opens the sheet.
 * - `useAccount()`: { status, account, records, sync }.
 * - `recordRoyale({ place, knockouts, seed })`: when a Royale match ends.
 */
export { AccountButton } from "./AccountButton";
export { recordRoyale } from "./account-store";
export { useAccount } from "./use-account";
export type { Account } from "./api";
export type { ModeRecord, Records, RoyaleOutcome } from "./records";
