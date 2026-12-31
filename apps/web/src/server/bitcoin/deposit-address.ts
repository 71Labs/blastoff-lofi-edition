/**
 * The Bitcoin address Hashi gives a Sui address, worked out from Hashi's public keys alone.
 *
 * This is written from Hashi's published address scheme and shares no code with @mysten/hashi, which
 * works out the same address in the browser. The Thaw shows an address only when the two agree, so
 * one tampered or broken copy can't send anyone's coins astray. Everything here is public: there is
 * no secret to keep, and no key that could spend.
 *
 *   child   = committee key + HKDF-SHA3-256(committee x, Sui address) x G
 *   address = tr(nobody's key, { guardian and child must both sign, child alone after 60 days })
 */
import { createHash, hkdfSync } from "node:crypto";

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
type Point = readonly [x: bigint, y: bigint];
const G: Point = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n];
/** BIP-341's point nobody has the key to. */
const NUMS = Buffer.from("50929b74c1a04954b78b4b6035e97a5e078a5a0f28ec96d547bfee9ace803ac0", "hex");
/** Sixty days, as BIP-68 counts them: in 512-second steps, with the time flag. */
const RECOVERY_DELAY = (1 << 22) | Math.ceil((60 * 24 * 3600) / 512);

const mod = (n: bigint, m = P) => ((n % m) + m) % m;

function power(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  for (let b = mod(base), e = exponent; e > 0n; e >>= 1n, b = (b * b) % P) if (e & 1n) result = (result * b) % P;
  return result;
}

const inverse = (n: bigint) => power(n, P - 2n);

function double([x, y]: Point): Point {
  const slope = mod(3n * x * x * inverse(2n * y));
  const x3 = mod(slope * slope - 2n * x);
  return [x3, mod(slope * (x - x3) - y)];
}

/** G, 2G, 4G… */
let doubles: Point[] | null = null;
const generatorDoubles = () => (doubles ??= Array.from({ length: 256 }).reduce<Point[]>((list) => [...list, list.length ? double(list.at(-1)!) : G], []));

/** `start` + `scalar` x G, in Jacobian coordinates so there's one division at the end. */
function addTimesG(start: Point, scalar: bigint): Point {
  let [x, y, z] = [start[0], start[1], 1n];
  generatorDoubles().forEach(([gx, gy], bit) => {
    if (!((scalar >> BigInt(bit)) & 1n)) return;
    const zz = (z * z) % P;
    const h = mod(gx * zz - x);
    // The two points share an x: one chance in 2^256, and not one to guess at.
    if (h === 0n) throw new Error("Can’t add these points");
    const r = mod(gy * zz * z - y);
    const hh = (h * h) % P;
    const hhh = (h * hh) % P;
    const v = (x * hh) % P;
    const x3 = mod(r * r - hhh - 2n * v);
    [x, y, z] = [x3, mod(r * (v - x3) - y * hhh), (z * h) % P];
  });
  const iz = inverse(z);
  const iz2 = (iz * iz) % P;
  return [(x * iz2) % P, (y * iz2 * iz) % P];
}

/** The point at `x`, with the y that `pick` wants. */
function lift(x: bigint, pick: (y: bigint) => boolean): Point {
  const square = mod(x * x * x + 7n);
  const y = power(square, (P + 1n) / 4n);
  if (x >= P || (y * y) % P !== square) throw new Error("Not a point on the curve");
  return [x, pick(y) ? y : P - y];
}

const toBigInt = (bytes: Uint8Array) => BigInt(`0x${Buffer.from(bytes).toString("hex")}`);
const toBytes = (n: bigint) => Buffer.from(n.toString(16).padStart(64, "0"), "hex");

function tagged(tag: string, ...parts: Uint8Array[]): Buffer {
  const name = createHash("sha256").update(tag).digest();
  const hash = createHash("sha256").update(name).update(name);
  for (const part of parts) hash.update(part);
  return hash.digest();
}

const leaf = (script: Buffer) => tagged("TapLeaf", Buffer.from([0xc0, script.length]), script);

/** The committee's key as the chain stores it: x backwards, then a byte whose top bit says y is the larger one. */
function committeePoint(key: Uint8Array): Point {
  if (key.length !== 33) throw new Error("The committee’s key is 33 bytes");
  const larger = (key[32]! & 0x80) !== 0;
  return lift(toBigInt(Buffer.from(key.subarray(0, 32)).reverse()), (y) => y > (P - 1n) / 2n === larger);
}

const LETTERS = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

/** A taproot output key as people write it (BIP-350). */
function taprootAddress(prefix: string, key: Buffer): string {
  const words = [1];
  let held = 0;
  let bits = 0;
  for (const byte of key) {
    held = (held << 8) | byte;
    for (bits += 8; bits >= 5; bits -= 5) words.push((held >> (bits - 5)) & 31);
    held &= (1 << bits) - 1;
  }
  if (bits > 0) words.push((held << (5 - bits)) & 31);
  const codes = [...prefix].map((letter) => letter.charCodeAt(0));
  let sum = 1;
  for (const value of [...codes.map((c) => c >> 5), 0, ...codes.map((c) => c & 31), ...words, 0, 0, 0, 0, 0, 0]) {
    const top = sum >>> 25;
    sum = ((sum & 0x1ffffff) << 5) ^ value;
    [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((g, i) => {
      if ((top >> i) & 1) sum ^= g;
    });
  }
  sum ^= 0x2bc830a3;
  const check = [25, 20, 15, 10, 5, 0].map((shift) => (sum >>> shift) & 31);
  return `${prefix}1${[...words, ...check].map((word) => LETTERS[word]).join("")}`;
}

export interface HashiKeys {
  /** The committee's shared key, as the chain has it (33 bytes). */
  committee: Uint8Array;
  /** The guardian's key (32 bytes). */
  guardian: Uint8Array;
}

/** `suiAddress`'s deposit address on Bitcoin's test network. There's no other network to ask for. */
export function testDepositAddress(keys: HashiKeys, suiAddress: string): string {
  if (keys.guardian.length !== 32) throw new Error("The guardian’s key is 32 bytes");
  if (!/^0x[0-9a-f]{64}$/.test(suiAddress)) throw new Error("Not a full Sui address");
  const parent = committeePoint(keys.committee);
  const seed = Buffer.concat([toBytes(parent[0]), Buffer.from(suiAddress.slice(2), "hex")]);
  const child = toBytes(addTimesG(parent, toBigInt(new Uint8Array(hkdfSync("sha3-256", seed, "", "", 64))) % N)[0]);

  const both = Buffer.concat([Buffer.from([0x20]), keys.guardian, Buffer.from([0xac, 0x20]), child, Buffer.from([0xba, 0x52, 0x9c])]);
  const delay = Buffer.from([RECOVERY_DELAY & 255, (RECOVERY_DELAY >> 8) & 255, (RECOVERY_DELAY >> 16) & 255]);
  const recovery = Buffer.concat([Buffer.from([delay.length]), delay, Buffer.from([0xb2, 0x69, 0x20]), child, Buffer.from([0xac])]);
  const root = tagged("TapBranch", ...[leaf(both), leaf(recovery)].sort(Buffer.compare));
  const [x] = addTimesG(lift(toBigInt(NUMS), (y) => (y & 1n) === 0n), toBigInt(tagged("TapTweak", NUMS, root)) % N);
  return taprootAddress("tb", toBytes(x));
}
