/**
 * The overlay's one loop. Each part of it reads the game here: every frame while what it shows is
 * moving (its reader answers true), about 20 times a second otherwise. The game's log of events
 * reaches back much further than that, so nothing is missed in between.
 */
const RESTING_MS = 45;

interface Reader {
  read: () => boolean;
  next: number;
}

let readers: readonly Reader[] = [];
let frame = 0;

function turn(now: number): void {
  frame = requestAnimationFrame(turn);
  for (const reader of readers) if (now >= reader.next) reader.next = reader.read() ? 0 : now + RESTING_MS;
}

/** Reads now, then follows the game; call what it returns to stop. */
export function follow(read: () => boolean): () => void {
  const reader: Reader = { read, next: 0 };
  read();
  readers = [...readers, reader];
  if (frame === 0) frame = requestAnimationFrame(turn);
  return () => {
    readers = readers.filter((r) => r !== reader);
    if (readers.length > 0) return;
    cancelAnimationFrame(frame);
    frame = 0;
  };
}
