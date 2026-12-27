"use client";

/**
 * Last-resort screen for an error nothing else caught (a script that failed to download after a
 * deploy, for example). The island and your settings are saved on the device, so reloading is a
 * reliable way back.
 */
import { useEffect } from "react";
import { Action } from "@/game/ui/components/Kit";
import { Stranded } from "@/game/ui/shell/Stranded";

export default function ErrorPage({ error }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <Stranded alert who="momo" title="Something broke" line="The game hit an error it couldn’t recover from. Your island and settings are saved.">
      <Action tone="primary" size="md" onClick={() => window.location.reload()}>
        Reload the game
      </Action>
    </Stranded>
  );
}
