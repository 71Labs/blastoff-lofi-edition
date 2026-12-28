"use client";
import { useEffect } from "react";
import { useShallow } from "zustand/react/shallow";
import { startAccount, useAccountStore } from "./account-store";

/** Who's signed in ("unknown" until the page has checked) and your match records, signed in or not. */
export function useAccount() {
  useEffect(startAccount, []);
  return useAccountStore(useShallow(({ status, account, records, sync }) => ({ status, account, records, sync })));
}
