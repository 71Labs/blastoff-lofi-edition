"use client";
/** How you've done in one mode, on this device or in your account: a line on its card. */
import { useEffect, useState } from "react";
import { savedIsland, useAccount, type Records } from "../../account";
import styles from "./hub.module.css";

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

export function YourRecord({ board }: { board: keyof Records | "island" }) {
  const { records, sync } = useAccount();
  const [island, setIsland] = useState<ReturnType<typeof savedIsland>>(null);
  // Read again once a sync may have brought a newer island.
  useEffect(() => setIsland(savedIsland()), [sync]);

  let line = "Not played yet";
  if (board === "island") {
    if (island) line = `${many(island[0], "quest")} done, ${many(island[1], "thing")} found`;
  } else {
    const record = records[board];
    if (record?.played) line = `${many(record.wins, "win")} in ${many(record.played, "match", "matches")}`;
  }
  return <span className={styles.record}>{line}</span>;
}
