import type { AbilityKind } from "@lofi/game-core";

/** The ability's mark in currentColor: an arrow on its jets, a horseshoe magnet, a snowflake. */
export function AbilityGlyph({ kind, className }: { kind: AbilityKind; className?: string }) {
  const common = { viewBox: "0 0 24 24", "aria-hidden": true, focusable: false, fill: "none", stroke: "currentColor", strokeWidth: 2.1, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, className };
  if (kind === "fly") {
    return (
      <svg {...common}>
        <path d="M12 3 19 11h-4v5H9v-5H5z" />
        <path d="M9 19.5v1M12 19v3M15 19.5v1" />
      </svg>
    );
  }
  if (kind === "magnet") {
    return (
      <svg {...common}>
        <path d="M6 3.5v8a6 6 0 0 0 12 0v-8" />
        <path d="M6 7.5h3.5M14.5 7.5H18M9.5 3.5v8a2.5 2.5 0 0 0 5 0v-8" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <path d="M12 2.5v19M3.8 7.25l16.4 9.5M3.8 16.75l16.4-9.5" />
      <path d="m9.5 4 2.5 2 2.5-2M9.5 20l2.5-2 2.5 2M4.2 10.6l3-.6-1-2.9M19.8 13.4l-3 .6 1 2.9M6.2 16.9l1-2.9-3-.6M17.8 7.1l-1 2.9 3 .6" />
    </svg>
  );
}
