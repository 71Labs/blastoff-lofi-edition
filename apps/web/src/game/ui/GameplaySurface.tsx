"use client";

import { useEffect, useRef, type ComponentPropsWithoutRef } from "react";

const EDITABLE = 'input, textarea, [contenteditable]:not([contenteditable="false"])';

/** Keep browser selection gestures out of gameplay without cancelling control presses. */
export function GameplaySurface({ children, ...props }: ComponentPropsWithoutRef<"main">) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    const editable = (target: EventTarget | null) => target instanceof Element && target.closest(EDITABLE) !== null;
    const inGame = (target: EventTarget | null) => target instanceof Node && root.contains(target);
    const clearGameSelection = () => {
      const selection = window.getSelection();
      if (selection && (inGame(selection.anchorNode) || inGame(selection.focusNode)) && !editable(document.activeElement)) selection.removeAllRanges();
    };
    const block = (event: Event) => {
      if (editable(event.target)) return;
      if (inGame(event.target) || ((event.type === "copy" || event.type === "cut") && (event.target === document.body || event.target === document))) {
        event.preventDefault();
        clearGameSelection();
      }
    };
    const shortcuts = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || editable(event.target)) return;
      if (["a", "c", "x"].includes(event.key.toLowerCase()) && (inGame(event.target) || event.target === document.body)) {
        event.preventDefault();
        clearGameSelection();
      }
    };
    const press = (event: Event) => { if (!editable(event.target)) clearGameSelection(); };
    const events = ["selectstart", "contextmenu", "copy", "cut", "dragstart"] as const;
    events.forEach(name => document.addEventListener(name, block, true));
    document.addEventListener("keydown", shortcuts, true);
    root.addEventListener("pointerdown", press, true);
    clearGameSelection();
    return () => {
      events.forEach(name => document.removeEventListener(name, block, true));
      document.removeEventListener("keydown", shortcuts, true);
      root.removeEventListener("pointerdown", press, true);
    };
  }, []);
  return <main {...props} ref={ref} data-gameplay-surface>{children}</main>;
}
