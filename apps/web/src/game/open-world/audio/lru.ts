/**
 * A byte-capped LRU of decoded sounds (pure): `use` marks one fresh, `put` adds one
 * and evicts the least recently used until the total fits, never one that's pinned (a loop that's
 * playing). A decoded buffer is length × channels × 4 bytes (32-bit floats).
 */
export interface LruEntry<V> {
  value: V;
  bytes: number;
}

export class ByteLru<K, V> {
  private readonly items = new Map<K, LruEntry<V>>();
  private total = 0;

  constructor(readonly capBytes: number) {}

  get bytes(): number {
    return this.total;
  }

  has(key: K): boolean {
    return this.items.has(key);
  }

  /** The value, marked as the most recently used. */
  use(key: K): V | undefined {
    const e = this.items.get(key);
    if (!e) return undefined;
    this.items.delete(key);
    this.items.set(key, e);
    return e.value;
  }

  /** Adds (or replaces) a value; evicts the least recently used unpinned ones over the cap. Returns the keys evicted. */
  put(key: K, value: V, bytes: number, pinned: (key: K) => boolean = () => false): K[] {
    const old = this.items.get(key);
    if (old) {
      this.total -= old.bytes;
      this.items.delete(key);
    }
    this.items.set(key, { value, bytes });
    this.total += bytes;
    const evicted: K[] = [];
    if (this.total <= this.capBytes) return evicted;
    for (const [k, e] of this.items) {
      if (this.total <= this.capBytes) break;
      if (k === key || pinned(k)) continue;
      this.items.delete(k);
      this.total -= e.bytes;
      evicted.push(k);
    }
    return evicted;
  }

  delete(key: K): void {
    const e = this.items.get(key);
    if (!e) return;
    this.total -= e.bytes;
    this.items.delete(key);
  }

  clear(): void {
    this.items.clear();
    this.total = 0;
  }
}

/** The bytes a decoded buffer holds. */
export function decodedBytes(length: number, channels: number): number {
  return length * channels * 4;
}
