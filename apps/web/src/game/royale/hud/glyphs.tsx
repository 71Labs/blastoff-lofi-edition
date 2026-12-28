/** The Royale's own marks, in currentColor and decorative: the words beside them say what they are. */

/** Each gun side on, muzzle to the right. */
const GUNS: readonly string[] = [
  // Popper
  "M14 7h18v5H22l-1.5 2h-3l-1 7h-4.5l1.5-9H14Z",
  // Flurry
  "M8 7h26v2h4v3h-4v1H22v8h-4v-6h-3l-1 5h-4l1.5-6H8Z",
  // Frostline
  "M3 8l5-1h22v2h8v3h-8v1h-6l2 7h-4l-2.5-7h-2l-1 4h-4l1-4H8l-5 2Z",
  // Avalanche
  "M2 8l6-1h32v4H24v2h12v2H22v-1h-4l-1 5h-4l1-6H8l-6 2Z",
  // Icicle
  "M1 9l7-1h4V6h12v2h22v2H24v2h-6l-1 6h-4l1-6H8l-7 2ZM14 4h8v2h-8Z",
];

export function GunGlyph({ gun, className }: { gun: number; className?: string }) {
  return (
    <svg viewBox="0 0 48 24" aria-hidden="true" focusable="false" className={className} fill="currentColor">
      <path d={GUNS[gun] ?? GUNS[0]} />
    </svg>
  );
}

export function CarGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 22" aria-hidden="true" focusable="false" className={className} fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinejoin="round" strokeLinecap="round">
      <path d="M3.5 14.5V11q0-2 2-2h4.2l2.6-4.2h5.4l2.6 4.2h5.2q3 0 3 3v2.5M12.4 16h7.7" />
      <circle cx="9" cy="16" r="3.4" />
      <circle cx="23.5" cy="16" r="3.4" />
    </svg>
  );
}

const line = { viewBox: "0 0 24 24", "aria-hidden": true, focusable: false, fill: "none", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round" } as const;

/** Fire: a snowball on its way. */
export function FireGlyph({ className }: { className?: string }) {
  return (
    <svg {...line} className={className}>
      <circle cx="15.5" cy="8.5" r="5" fill="currentColor" />
      <path d="M9 11 3 14M10.5 13.8 5.5 19M13 15.8 10.5 21" />
    </svg>
  );
}

/** Aim in: a crosshair. */
export function AimGlyph({ className }: { className?: string }) {
  return (
    <svg {...line} className={className}>
      <circle cx="12" cy="12" r="6.5" />
      <path d="M12 2.5v5M12 16.5v5M2.5 12h5M16.5 12h5" />
    </svg>
  );
}

export function ReloadGlyph({ className }: { className?: string }) {
  return (
    <svg {...line} className={className}>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 3v4.5H15" />
    </svg>
  );
}

export function ShieldGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <path d="M12 2.5 20.5 5.5v6c0 5-3.5 8.5-8.5 10.5-5-2-8.5-5.5-8.5-10.5v-6Z" fill="currentColor" stroke="var(--color-ink)" strokeWidth="2" strokeLinejoin="round" />
    </svg>
  );
}

/** An arrow pointing up, turned by the caller. */
export function ArrowGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" className={className}>
      <path d="M12 2.5 20 20.5 12 16 4 20.5Z" fill="currentColor" stroke="var(--color-ink)" strokeWidth="2.5" strokeLinejoin="round" />
    </svg>
  );
}
