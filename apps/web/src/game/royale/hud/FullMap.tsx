"use client";
/**
 * The whole island during the match, from a tap on the minimap or M. RoyaleGame stops the clock
 * while it's open. Escape, M, a tap outside or the button closes it.
 */
import { royale } from "@lofi/game-core";
import { useEffect, useId, useRef } from "react";
import type { ManualController } from "../../input";
import { RoundButton } from "../../ui/components/Kit";
import { Glyph } from "../../ui/components/Icon";
import type { RoyaleHudSnapshot } from "../session/royale-logic";
import type { RoyaleLoop } from "../session/royale-loop";
import { IslandMap } from "./IslandMap";
import { mapCars } from "./map-model";
import styles from "./royale-hud.module.css";

export function FullMap({ open, onClose, loop, controller, hud }: { open: boolean; onClose(): void; loop: RoyaleLoop; controller: ManualController; hud: RoyaleHudSnapshot }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  const storm = loop.state.storm;
  const me = loop.player;
  const target = royale.nextStormCircle(storm);
  const showNext = storm.stage !== "closed" && target.radius > 0 && target.radius < storm.radius - 500;
  const metres = ({ x, z, radius }: { x: number; z: number; radius: number }) => ({ x: x * 0.001, z: z * 0.001, radius: radius * 0.001 });

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      onKeyDown={(event) => {
        if (event.key.toLowerCase() !== "m" || event.repeat) return;
        event.preventDefault();
        event.currentTarget.close();
      }}
      className={styles.mapDialog}
    >
      {open ? (
        <div className={styles.fullMap}>
          <h2 id={titleId} className="sr-only">
            The island
          </h2>
          <IslandMap
            label={`The island. ${hud.alive} left. ${hud.storm.label}${hud.storm.stage === "closed" ? "" : ` in ${hud.storm.secondsLeft} seconds`}.`}
            safe={metres(storm)}
            next={showNext ? metres(target) : null}
            you={me.stage === "out" ? null : { x: me.x * 0.001, z: me.z * 0.001, yaw: controller.yaw }}
            cars={mapCars(loop.state.vehicles, loop.playerIndex)}
            className="size-full"
          />
          <RoundButton label="Close map" onClick={() => ref.current?.close()} aria-keyshortcuts="Escape M" className={styles.closeMap}>
            <Glyph name="close" className="size-5" />
          </RoundButton>
        </div>
      ) : null}
    </dialog>
  );
}
