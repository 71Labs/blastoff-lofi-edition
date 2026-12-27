"use client";
/**
 * Falling in the open world, built like the pause menu and the beacon's (the kit's centred
 * dialog, a SheetHeader, one bright action): "You fell", what a respawn does, and "Respawn at
 * <beacon>". Only its button closes it, or a pad's Cross (PadMenuNavigator presses the focused
 * button; a Cross held from the fight doesn't count; while a pad is played the card shows its
 * glyph); Escape still opens the pause menu over the island (OpenWorldView hides this card while
 * it's paused and brings it back on Resume).
 */
import { useId } from "react";
import { Dialog } from "@/game/ui/components/Dialog";
import { Action } from "@/game/ui/components/Kit";
import { PadGlyph, usePadHints } from "@/game/ui/components/PadGlyph";
import { SheetHeader } from "@/game/ui/components/SheetHeader";
import { ResumeMark } from "@/game/ui/hud/PauseDialog";
import { respawnLabel } from "./combat-view";

/** Marks the card, so Escape knows it may still pause over it. */
export const FELL_CARD_ATTR = "data-fell-card";

export function OpenFell({ open, place, beacon, onRespawn }: { open: boolean; place: string; beacon: boolean; onRespawn: () => void }) {
  const titleId = useId();
  const where = beacon ? `the ${place} beacon` : place;
  const family = usePadHints();
  return (
    <Dialog open={open} onClose={() => undefined} titleId={titleId} dismissible={false}>
      <div {...{ [FELL_CARD_ATTR]: "" }} className="grid gap-6 [@media(orientation:landscape)_and_(max-height:32rem)]:gap-4">
        <SheetHeader
          titleId={titleId}
          title="You fell"
          description={`At ${where} you’ll have full health and flasks. The fights you were in start over; camps you cleared stay cleared.`}
        />
        <div className="grid justify-items-center gap-2">
          <Action tone="primary" icon={<ResumeMark />} onClick={onRespawn} size="lg" block data-autofocus>
            {respawnLabel(place)}
          </Action>
          {family ? (
            <p className="m-0 flex items-center gap-1.5 text-sm font-semibold text-text-secondary">
              Or press
              <PadGlyph input="confirm" family={family} className="size-6 text-text-primary" />
            </p>
          ) : null}
        </div>
      </div>
    </Dialog>
  );
}
