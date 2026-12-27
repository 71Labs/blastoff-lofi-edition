/**
 * What the arena paints and merges on the main thread, by name. A piece is made once, by whoever
 * asks first: prepare.ts, one at a time while the crew screen idles or the loading screen is up, or
 * the arena itself as it mounts. The arena lets go of them when it leaves.
 */
const made = new Map<string, unknown>();

/** The piece, made now if nobody has. */
export function piece<T>(name: string, make: () => T): T {
  if (!made.has(name)) made.set(name, make());
  return made.get(name) as T;
}

/** Whoever used it has disposed of it: the next one to ask gets a new one. */
export function letGo(value: unknown): void {
  for (const [name, kept] of made) if (kept === value) made.delete(name);
}
