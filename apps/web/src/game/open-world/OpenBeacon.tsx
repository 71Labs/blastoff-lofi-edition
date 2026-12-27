"use client";
/**
 * Resting at a beacon (lighting one rests there too), built like the pause menu (the kit's centred
 * dialog, a SheetHeader, one bright action): what the rest did, then the lit beacons to travel to
 * by their districts' names (FastTravelList, the pause menu's too), and Leave beacon.
 */
import { useId } from "react";
import { Button } from "@/game/ui/components/Button";
import { Dialog } from "@/game/ui/components/Dialog";
import { Action, Eyebrow } from "@/game/ui/components/Kit";
import { PadMenuHints } from "@/game/ui/components/PadGlyph";
import { sheetClasses } from "@/game/ui/components/SheetDialog";
import { SheetHeader } from "@/game/ui/components/SheetHeader";
import { cx } from "@/game/ui/cx";
import { ResumeMark } from "@/game/ui/hud/PauseDialog";
import type { TravelBeacon } from "./objects-view";

export function OpenBeacon({
  open,
  name,
  lit,
  beacons,
  onTravel,
  onClose,
}: {
  open: boolean;
  /** The beacon's district ("Motor Pool"). */
  name: string;
  /** It was lit just now (not only rested at). */
  lit: boolean;
  /** Every lit beacon (this one included: it shows as where you are). */
  beacons: readonly TravelBeacon[];
  onTravel: (index: number) => void;
  onClose: () => void;
}) {
  const titleId = useId();
  return (
    <Dialog open={open} onClose={onClose} titleId={titleId}>
      <div className="grid gap-6 [@media(orientation:landscape)_and_(max-height:32rem)]:gap-4">
        <SheetHeader
          titleId={titleId}
          title={`${name} beacon`}
          description={`${lit ? "Beacon lit. " : ""}You rested: health and flasks are full, the crates and barrels are back, and you’ll come back here if you fall.`}
        />
        <FastTravelList beacons={beacons} current={name} onTravel={onTravel} />
        <Action tone="primary" icon={<ResumeMark />} onClick={onClose} size="lg" block data-autofocus>
          Leave beacon
        </Action>
        <PadMenuHints back="Leave beacon" />
      </div>
    </Dialog>
  );
}

/** The lit beacons, by district; the one you're at says so and can't be picked. */
export function FastTravelList({ beacons, current, onTravel, note }: { beacons: readonly TravelBeacon[]; current: string | null; onTravel: (index: number) => void; note?: string }) {
  const headingId = useId();
  const others = beacons.filter((b) => b.name !== current);
  return (
    <section aria-labelledby={headingId} className="grid gap-3">
      <Eyebrow as="h3" id={headingId}>
        Fast travel
      </Eyebrow>
      {note ? (
        <p className="m-0 text-sm text-pretty text-text-secondary">{note}</p>
      ) : others.length === 0 ? (
        <p className="m-0 text-sm text-pretty text-text-secondary">Light more beacons round the island to travel between them.</p>
      ) : (
        <ul className={cx(sheetClasses.card, "m-0 grid list-none grid-cols-2 gap-1 p-2")}>
          {beacons.map((b) => (
            <li key={b.id} className="grid">
              <Button
                variant={b.name === current ? "secondary" : "ghost"}
                size="compact"
                disabled={b.name === current}
                aria-current={b.name === current ? "location" : undefined}
                aria-label={b.name === current ? `${b.name}, you’re here` : `Travel to ${b.name}`}
                onClick={() => onTravel(b.index)}
                className="w-full justify-start"
              >
                {b.name}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
