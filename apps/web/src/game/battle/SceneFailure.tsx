"use client";

/**
 * What the battle shows when the 3D scene can't run: the scene chunk didn't download,
 * an arena model or texture failed, the device has no WebGL, or the GPU reset mid-battle
 * and the 3D view didn't come back. The battle pauses and the player can retry or leave.
 * No three.js here: this stays in the menu bundle.
 */
import { Component, useEffect, useId, useRef, type ReactNode } from "react";
import { buttonPrimary, buttonSecondary } from "../ui/components/buttons";

export type SceneFailureKind = "chunk" | "download" | "webgl" | "lost";

/** Sorts an error by what the player can do about it. */
export function sceneFailureKind(error: unknown): SceneFailureKind {
  const text = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  if (/ChunkLoadError|Loading (CSS )?chunk|dynamically imported module|Importing a module script failed/i.test(text)) {
    return "chunk";
  }
  // Before the WebGL test: a context that was lost (ContextLossGuard) did start, so WebGL works.
  if (/context lost/i.test(text)) return "lost";
  if (/WebGL/i.test(text)) return "webgl";
  return "download";
}

/** Reports the first error below it and renders nothing after that. Remount it (new key) to retry. */
export class SceneErrorBoundary extends Component<
  { onError: (kind: SceneFailureKind) => void; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    console.error("Battle scene failed", error);
    this.props.onError(sceneFailureKind(error));
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

const COPY: Record<SceneFailureKind, { title: string; body: string; retry: string }> = {
  chunk: {
    title: "Couldn’t load the arena",
    body: "Check your connection, then reload the game. This battle won’t count.",
    retry: "Reload game",
  },
  download: {
    title: "Couldn’t load the arena",
    body: "Some of the arena didn’t download. Check your connection and try again. The battle is paused.",
    retry: "Try again",
  },
  webgl: {
    title: "Couldn’t start 3D graphics",
    body: "This browser couldn’t start WebGL. Try again, or open the game in another browser.",
    retry: "Try again",
  },
  lost: {
    title: "The 3D view stopped",
    body: "Graphics couldn’t recover automatically. Your match is paused. Try again to resume with lighter graphics.",
    retry: "Try again",
  },
};

export function SceneFailurePanel({
  kind,
  onRetry,
  onLeave,
}: {
  kind: SceneFailureKind;
  onRetry: () => void;
  onLeave: () => void;
}) {
  const titleId = useId();
  const retryRef = useRef<HTMLButtonElement>(null);
  const copy = COPY[kind];
  useEffect(() => {
    retryRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <div className="absolute inset-0 grid place-items-center overflow-y-auto bg-surface-overlay p-4">
      <section
        role="alert"
        aria-labelledby={titleId}
        className="grid w-full max-w-sm gap-6 rounded-3xl bg-surface-panel p-6 ring-1 ring-border-subtle"
      >
        <div className="grid gap-1">
          <h2 id={titleId} className="text-xl font-semibold text-balance">
            {copy.title}
          </h2>
          <p className="text-sm text-pretty text-text-secondary">{copy.body}</p>
        </div>
        <div className="grid gap-2">
          <button ref={retryRef} type="button" onClick={onRetry} className={buttonPrimary}>
            {copy.retry}
          </button>
          <button type="button" onClick={onLeave} className={buttonSecondary}>
            Return to menu
          </button>
        </div>
      </section>
    </div>
  );
}
