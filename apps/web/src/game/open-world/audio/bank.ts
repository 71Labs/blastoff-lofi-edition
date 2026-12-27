/**
 * The open world's sound bank (browser): the manifest, and its files fetched and decoded only when
 * asked for (lazily, a few at a time), kept in a byte-capped LRU (lru.ts, ~40 MB of decoded
 * audio) that never drops a buffer a loop is playing (pinned). Loops
 * decode at LOOP_RATE (half the memory; beds, engines and wind lose nothing you'd hear), one-shots
 * at the context's rate.
 *
 * Music and the radio don't come through here: they stream (music-player.ts), a two-minute track
 * decoded would be ~46 MB on its own.
 */
import { EMPTY_MANIFEST, MANIFEST_URL, parseManifest, pickVariant, variantUrl, type SoundEntry, type SoundManifest } from "./manifest";
import { ByteLru, decodedBytes } from "./lru";

const BANK_CAP_BYTES = 40 * 1024 * 1024;
/** Loops decode at this sample rate. */
const LOOP_RATE = 24_000;
/** Decodes running at once. */
const MAX_DECODES = 3;

export interface Picked {
  buffer: AudioBuffer;
  entry: SoundEntry;
  variant: number;
}

export class SoundBank {
  manifest: SoundManifest = EMPTY_MANIFEST;
  /** Resolves once the manifest is in (or failed: then it's empty). */
  readonly ready: Promise<void>;
  private readonly decoded = new ByteLru<string, AudioBuffer>(BANK_CAP_BYTES);
  private readonly loading = new Map<string, Promise<AudioBuffer | null>>();
  private readonly failed = new Set<string>();
  private readonly pins = new Map<string, number>();
  private readonly lastVariant = new Map<string, number>();
  private readonly queue: (() => void)[] = [];
  private running = 0;
  private loopDecoder: BaseAudioContext | null | undefined;
  private disposed = false;

  constructor(
    private readonly context: () => AudioContext | null,
    url = MANIFEST_URL,
  ) {
    this.ready = fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .catch(() => null)
      .then((json) => {
        this.manifest = parseManifest(json);
      });
  }

  has(id: string): boolean {
    return Object.hasOwn(this.manifest.sounds, id);
  }

  entry(id: string): SoundEntry | undefined {
    return this.manifest.sounds[id];
  }

  /** Decoded bytes held now. */
  get bytes(): number {
    return this.decoded.bytes;
  }

  private key(id: string, v: number): string {
    return `${id}#${v}`;
  }

  /** Variant v's buffer if decoded (marked fresh), else null (its load starts). */
  get(id: string, v = 1): AudioBuffer | null {
    const entry = this.manifest.sounds[id];
    if (!entry) return null;
    const key = this.key(id, v);
    const buffer = this.decoded.use(key);
    if (buffer) return buffer;
    void this.load(id, v);
    return null;
  }

  /** A variant ready to play (at random, not the last one when there's a choice), or null; the others start loading. */
  pick(id: string, rand: () => number = Math.random): Picked | null {
    const entry = this.manifest.sounds[id];
    if (!entry) return null;
    const n = entry.variants;
    const last = this.lastVariant.get(id) ?? 0;
    const first = pickVariant(n, last, rand);
    for (let k = 0; k < n; k += 1) {
      const v = ((first - 1 + k) % n) + 1;
      const buffer = this.get(id, v);
      if (buffer) {
        this.lastVariant.set(id, v);
        return { buffer, entry, variant: v };
      }
    }
    return null;
  }

  /** Starts loading every variant of these ids (missing ids are skipped). */
  preload(ids: Iterable<string>): void {
    for (const id of ids) {
      const entry = this.manifest.sounds[id];
      if (!entry) continue;
      for (let v = 1; v <= entry.variants; v += 1) if (!this.decoded.has(this.key(id, v))) void this.load(id, v);
    }
  }

  /** Keeps a buffer through evictions while a loop plays it; unpin when it stops. */
  pin(id: string, v = 1): void {
    const key = this.key(id, v);
    this.pins.set(key, (this.pins.get(key) ?? 0) + 1);
  }

  unpin(id: string, v = 1): void {
    const key = this.key(id, v);
    const n = (this.pins.get(key) ?? 0) - 1;
    if (n <= 0) this.pins.delete(key);
    else this.pins.set(key, n);
  }

  /** Drops every decoded buffer and stops loading (revive() takes it up again: React's effects may run twice). */
  dispose(): void {
    this.disposed = true;
    this.queue.length = 0;
    this.decoded.clear();
    this.loading.clear();
    this.pins.clear();
  }

  revive(): void {
    this.disposed = false;
  }

  private load(id: string, v: number): Promise<AudioBuffer | null> {
    const key = this.key(id, v);
    const entry = this.manifest.sounds[id];
    if (!entry || this.failed.has(key) || this.disposed) return Promise.resolve(null);
    let p = this.loading.get(key);
    if (p) return p;
    p = new Promise<AudioBuffer | null>((resolve) => {
      this.queue.push(() => {
        this.decode(entry, v).then((buffer) => {
          this.loading.delete(key);
          if (buffer && !this.disposed) this.decoded.put(key, buffer, decodedBytes(buffer.length, buffer.numberOfChannels), (k) => this.pins.has(k));
          else if (!buffer && !this.disposed) this.failed.add(key);
          resolve(buffer);
        });
      });
      this.pump();
    });
    this.loading.set(key, p);
    return p;
  }

  private pump(): void {
    while (this.running < MAX_DECODES && this.queue.length > 0) {
      const job = this.queue.shift()!;
      this.running += 1;
      job();
    }
  }

  private decoderFor(entry: SoundEntry): BaseAudioContext | null {
    const ctx = this.context();
    if (!entry.loop || !ctx) return ctx;
    if (this.loopDecoder === undefined) {
      try {
        this.loopDecoder = new OfflineAudioContext(2, 1, LOOP_RATE);
      } catch {
        this.loopDecoder = null;
      }
    }
    return this.loopDecoder ?? ctx;
  }

  private async decode(entry: SoundEntry, v: number): Promise<AudioBuffer | null> {
    try {
      // Decoding waits for the context (created on the first gesture where autoplay is blocked).
      let ctx = this.context();
      for (let tries = 0; !ctx && tries < 600 && !this.disposed; tries += 1) {
        await new Promise((r) => setTimeout(r, 250));
        ctx = this.context();
      }
      const decoder = this.decoderFor(entry);
      if (!decoder) return null;
      // Behind the models: a car you can see matters more than one you'll hear.
      const bytes = await fetch(variantUrl(entry, v), { priority: "low" })
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .catch(() => null);
      return bytes && (await decoder.decodeAudioData(bytes).catch(() => null));
    } finally {
      this.running -= 1;
      this.pump();
    }
  }
}
