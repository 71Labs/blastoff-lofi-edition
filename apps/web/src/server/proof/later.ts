import { after } from "next/server";

/** Runs once the answer has gone out. Outside a request (tests), at once. */
export function later(work: () => Promise<void>): void {
  try {
    after(work);
  } catch {
    void work();
  }
}
