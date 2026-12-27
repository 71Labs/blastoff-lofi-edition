"use client";
/**
 * The safehouse's workbench (game-core campaign/upgrades.ts), opened by its talk point's
 * "workbench-open" event, built like the pause menu (the kit's centred dialog, a SheetHeader,
 * one bright action); the game waits under it (OpenPlay pauses while a dialog is open).
 *
 * - Your scrap, then each upgrade (upgradeOffers): what it does, its level as pips, the next
 *   tier's effect and cost, and Upgrade (walker.buyUpgrade). One you can't buy yet stays
 *   focusable and says why in words (short of scrap, locked until Flint's yard is clear, done).
 * - The staff's skins (state.story.cosmetics): each one's colours, how you get it, and Equip
 *   for one you own (walker.equipCosmetic). Lofi's staff takes the skin at once (OpenHero),
 *   there behind the sheet.
 * - "Leave workbench" (and Escape, a tap outside, a pad's Circle) back to the island.
 */
import { campaign } from "@lofi/game-core";
import { useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import { playCue } from "@/game/audio/engine";
import { Button } from "@/game/ui/components/Button";
import { Dialog } from "@/game/ui/components/Dialog";
import { Glyph, Icon } from "@/game/ui/components/Icon";
import { Action, Eyebrow } from "@/game/ui/components/Kit";
import { PadMenuHints } from "@/game/ui/components/PadGlyph";
import { sheetClasses } from "@/game/ui/components/SheetDialog";
import { SheetHeader } from "@/game/ui/components/SheetHeader";
import { cx } from "@/game/ui/cx";
import { ResumeMark } from "@/game/ui/hud/PauseDialog";
import styles from "./story.module.css";
import { staffSkin } from "./story-view";
import type { OpenWalker } from "./walker";

/** What an upgrade's unlock asks of you, in words. */
const UNLOCKS: Readonly<Record<string, string>> = { "staff-3": "Clear the Container Yard for Flint to unlock it." };

export function OpenWorkbench({ open, walker, onClose }: { open: boolean; walker: OpenWalker; onClose: () => void }) {
  const titleId = useId();
  const upgradesId = useId();
  const skinsId = useId();
  // Bumped after a purchase or a change of skin, so the sheet reads the state again.
  const [version, setVersion] = useState(0);
  const [note, setNote] = useState("");
  const story = walker.chapter.story;
  useEffect(() => {
    if (!open) setNote("");
  }, [open]);
  const offers = useMemo(() => (open && story ? campaign.upgradeOffers(story.upgrades, walker.state) : []), [open, story, walker, version]);
  if (!story) return null;
  const scrap = walker.state.inventory.scrap;
  const cosmetics = walker.state.story.cosmetics;
  const buy = (offer: campaign.UpgradeOffer) => {
    if (!walker.buyUpgrade(offer.id)) return;
    playCue("ui.confirm", { volume: 0.6 });
    setNote(`${offer.name} upgraded: ${offer.label ?? ""}`);
    setVersion((v) => v + 1);
  };
  const equip = (id: string, name: string) => {
    if (!walker.equipCosmetic(id)) return;
    playCue("ui.tap", { volume: 0.5 });
    setNote(`${name} equipped`);
    setVersion((v) => v + 1);
  };
  return (
    <Dialog open={open} onClose={onClose} titleId={titleId} size="wide">
      <div className="grid gap-6 [@media(orientation:landscape)_and_(max-height:32rem)]:gap-4">
        <SheetHeader titleId={titleId} title="Workbench" description="Scrap in, a better staff out. What you build here stays with you for the chapter." onClose={onClose} closeLabel="Leave workbench" />
        <p className="m-0 flex items-center gap-2 text-base font-semibold text-text-primary">
          <Icon name="pickup" className="size-5" />
          <span className="tabular-nums">{scrap}</span>
          <span className="text-text-secondary">scrap</span>
        </p>
        <p role="status" className="sr-only">
          {note}
        </p>
        <div className={styles.pause}>
          <section aria-labelledby={upgradesId} className="grid gap-3">
            <Eyebrow as="h3" id={upgradesId}>
              Upgrades
            </Eyebrow>
            <ul className={cx(sheetClasses.card, sheetClasses.rows, "m-0 list-none p-0")}>
              {offers.map((o) => (
                <UpgradeRow key={o.id} offer={o} scrap={scrap} autoFocus={o === offers[0]} onBuy={() => buy(o)} />
              ))}
            </ul>
          </section>
          <section aria-labelledby={skinsId} className="grid gap-3">
            <Eyebrow as="h3" id={skinsId}>
              Staff skins
            </Eyebrow>
            <ul className={cx(sheetClasses.card, sheetClasses.rows, "m-0 list-none p-0")}>
              {story.cosmetics.map((c) => {
                const owned = cosmetics.owned.includes(c.id);
                const on = cosmetics.equipped === c.id;
                return (
                  <li key={c.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 py-2">
                    <StaffSwatch id={c.id} />
                    <span className={cx("grid min-w-0 gap-0.5", !owned && "opacity-75")}>
                      <span className="lobby-label text-base leading-tight text-text-primary">{c.name}</span>
                      <span className="text-sm leading-snug text-pretty text-text-secondary">{owned ? (on ? "On your staff" : "Yours to wear") : c.blurb}</span>
                    </span>
                    {owned ? (
                      on ? (
                        <span className="flex min-h-11 items-center gap-1 text-sm font-semibold text-text-primary">
                          <Glyph name="check" className="size-4" />
                          Equipped
                        </span>
                      ) : (
                        <Button variant="secondary" size="compact" onClick={() => equip(c.id, c.name)}>
                          Equip
                        </Button>
                      )
                    ) : (
                      <span className="flex min-h-11 items-center gap-1 text-sm font-semibold text-text-secondary">
                        <Glyph name="lock" className="size-4" />
                        <span className="sr-only">Not found yet</span>
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
        <Action tone="primary" icon={<ResumeMark />} onClick={onClose} size="lg" block>
          Leave workbench
        </Action>
        <PadMenuHints back="Leave workbench" />
      </div>
    </Dialog>
  );
}

/** One upgrade: its name and what it does, its level as pips, the next tier and Upgrade (or why not). */
function UpgradeRow({ offer, scrap, autoFocus, onBuy }: { offer: campaign.UpgradeOffer; scrap: number; autoFocus: boolean; onBuy: () => void }) {
  const reasonId = useId();
  const top = offer.cost === null;
  const reason = top ? "Fully upgraded" : offer.locked ? (UNLOCKS[offer.locked] ?? "Locked for now.") : !offer.affordable ? `${(offer.cost ?? 0) - scrap} more scrap needed` : null;
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3">
      <div className="grid min-w-0 gap-1">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="lobby-label text-lg leading-tight text-text-primary">{offer.name}</span>
          <span className="flex items-center gap-1" aria-label={`Level ${offer.level} of ${offer.maxLevel}`} role="img">
            {Array.from({ length: offer.maxLevel }, (_, k) => (
              <span key={k} aria-hidden="true" className={cx("size-2 rotate-45", k < offer.level ? "bg-accent-solid" : "bg-border-subtle")} />
            ))}
          </span>
        </span>
        <span className="text-sm leading-snug text-pretty text-text-secondary">{offer.blurb}</span>
        {top ? null : <span className="text-sm font-semibold text-text-primary">Next: {offer.label}</span>}
        {reason ? (
          <span id={reasonId} className="flex items-center gap-1.5 text-sm text-pretty text-text-secondary">
            {offer.locked ? <Glyph name="lock" className="size-4 shrink-0" /> : null}
            {reason}
          </span>
        ) : null}
      </div>
      {top ? (
        <span className="flex items-center gap-1 text-sm font-semibold text-text-secondary">
          <Glyph name="check" className="size-4" />
          Done
        </span>
      ) : (
        <Button
          variant={offer.affordable ? "secondary" : "ghost"}
          size="compact"
          aria-disabled={!offer.affordable}
          aria-describedby={reason ? reasonId : undefined}
          data-autofocus={autoFocus && offer.affordable ? "" : undefined}
          onClick={() => {
            if (offer.affordable) onBuy();
          }}
        >
          <span className="flex items-center gap-1.5 whitespace-nowrap">
            Upgrade
            <span className="tabular-nums">{offer.cost}</span>
            <Icon name="pickup" className="size-4" />
          </span>
        </Button>
      )}
    </li>
  );
}

/** A skin's colours: the shaft between its caps, its lights at the ends. */
function StaffSwatch({ id }: { id: string }) {
  const s = staffSkin(id);
  return (
    <span aria-hidden="true" className="grid h-11 w-3.5 grid-rows-[0.3125rem_0.3125rem_1fr_0.3125rem_0.3125rem] overflow-hidden rounded-sm" style={{ "--shaft": s.shaft, "--caps": s.caps, "--lights": s.lights } as CSSProperties}>
      <span className="bg-(--lights)" />
      <span className="bg-(--caps)" />
      <span className="bg-(--shaft)" />
      <span className="bg-(--caps)" />
      <span className="bg-(--lights)" />
    </span>
  );
}
