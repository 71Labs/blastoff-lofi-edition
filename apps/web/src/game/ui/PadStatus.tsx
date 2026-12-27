"use client";
/**
 * Gamepads, page-wide (mount once per surface: the battle page, the island): watches pads
 * come and go (game/input gamepads.ts) and says so in a toast, "Controller connected ·
 * DualSense" or "Controller disconnected" (role=status, read out as it changes; it never takes a
 * click); keeps the rumble in step with the "Controller vibration" setting; stops any rumble
 * when the surface goes. The modes pause on a disconnect themselves (onPadChange).
 *
 * The toast is a manual popover, so it sits in the top layer: over a modal dialog too (a
 * disconnect opens the pause menu), raised again whenever a dialog opens while it's up, and
 * then at the very top of the screen, clear of the dialog's header.
 */
import { useEffect, useRef, useState } from "react";
import { onPadChange, setRumbleEnabled, stopRumble, watchInputDevice, watchPads, type PadChange } from "../input";
import { useGameStore } from "../session";
import { Panel } from "./components/Kit";
import { cx } from "./cx";

/** How long a toast stays up, ms. */
const TOAST_MS = 2800;

/** The toast's words for a pad coming or going. */
function padToastText(change: Pick<PadChange, "type" | "pad">): string {
  if (change.type === "disconnected") return "Controller disconnected";
  return change.pad.label ? `Controller connected · ${change.pad.label}` : "Controller connected";
}

function PadMark({ off }: { off: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={cx("size-5 shrink-0", off ? "text-text-secondary" : "text-accent-text")} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
      <path d="M7.5 7.5h9a4 4 0 0 1 3.9 3.1l1 4.6a2.4 2.4 0 0 1-4.1 2.1L15 15H9l-2.3 2.3a2.4 2.4 0 0 1-4.1-2.1l1-4.6a4 4 0 0 1 3.9-3.1zM8.5 10v3M7 11.5h3M15.5 10.5h.01M17 12.5h.01" />
      {off ? <path d="M4 4l16 16" /> : null}
    </svg>
  );
}

export function PadStatus() {
  const vibration = useGameStore((s) => s.settings.padVibration);
  const [toast, setToast] = useState<{ id: number; text: string; off: boolean } | null>(null);
  const [shown, setShown] = useState(false);
  const [overDialog, setOverDialog] = useState(false);
  const layer = useRef<HTMLDivElement>(null);

  useEffect(() => setRumbleEnabled(vibration), [vibration]);

  useEffect(() => {
    const offPads = watchPads();
    const offDevice = watchInputDevice();
    let id = 0;
    let timer = 0;
    const off = onPadChange((change) => {
      id += 1;
      setToast({ id, text: padToastText(change), off: change.type === "disconnected" });
      setShown(true);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setShown(false), TOAST_MS);
    });
    return () => {
      off();
      offPads();
      offDevice();
      window.clearTimeout(timer);
      stopRumble();
    };
  }, []);

  // While it's up: in the top layer, above whatever dialog is open (re-raised when one opens).
  useEffect(() => {
    const el = layer.current;
    if (!shown || !el || typeof el.showPopover !== "function") return;
    const raise = () => {
      setOverDialog(document.querySelector("dialog[open]") !== null);
      try {
        if (el.matches(":popover-open")) el.hidePopover();
        el.showPopover();
      } catch {
        // Detached mid-call: nothing to raise.
      }
    };
    raise();
    const watch = new MutationObserver((records) => {
      if (records.some((r) => r.target instanceof HTMLDialogElement)) raise();
    });
    watch.observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
    return () => watch.disconnect();
  }, [shown, toast]);

  return (
    <div
      ref={layer}
      popover="manual"
      role="status"
      className={cx(
        "pointer-events-none fixed inset-x-4 bottom-auto z-50 m-0 flex h-auto w-auto justify-center overflow-visible border-0 bg-transparent p-0",
        overDialog ? "top-[max(0.25rem,env(safe-area-inset-top))]" : "top-[calc(env(safe-area-inset-top)+6rem)]",
      )}
    >
      {toast ? (
        <Panel
          key={toast.id}
          data-pad-toast={toast.off ? "disconnected" : "connected"}
          className={cx(
            "flex max-w-full items-center gap-2 py-2 ps-3 pe-4 text-text-primary",
            shown ? "opacity-100" : "translate-y-[-0.5rem] opacity-0",
            "motion-safe:transition-[opacity,translate] motion-safe:duration-200 motion-safe:ease-out",
          )}
          aria-hidden={shown ? undefined : true}
        >
          <PadMark off={toast.off} />
          <span className={"text-sm font-bold text-balance"}>{toast.text}</span>
        </Panel>
      ) : null}
    </div>
  );
}
