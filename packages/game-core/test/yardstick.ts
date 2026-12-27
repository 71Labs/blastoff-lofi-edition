/**
 * How long work takes, measured against a fixed loop run right beside it: a busy or slower machine
 * slows both alike, so a limit in yardsticks means the same on a laptop and on CI, where a limit in
 * milliseconds only says how busy the machine was.
 */
const HEIGHTS = Int32Array.from({ length: 1 << 18 }, (_, i) => Math.imul(i, 2654435761) >> 12);

/** The fixed work: a million steps of the integer arithmetic and array reads the sim is made of. */
function loop(): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < 1_000_000; i += 1) h = Math.imul(h ^ HEIGHTS[(h >>> 8) & 0x3ffff]!, 16777619) + Math.floor(i / 7);
  return h;
}

function time(work: () => unknown): number {
  const start = performance.now();
  work();
  return performance.now() - start;
}

/**
 * The cost of `work` in yardsticks: its fastest run over the loop's fastest, run in turn until that
 * is within `limit` or eight times. A busy machine gets more tries at a clean run; work that has
 * really grown slower never gets one.
 */
export function cost(work: () => unknown, limit: number): number {
  for (let i = 0; i < 5; i += 1) loop();
  let best = Number.POSITIVE_INFINITY;
  let yard = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 8 && (i === 0 || best / yard >= limit); i += 1) {
    yard = Math.min(yard, time(loop), time(loop));
    best = Math.min(best, time(work));
  }
  return best / yard;
}
