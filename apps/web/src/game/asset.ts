/**
 * Where a file in public/ lives, with the fingerprint of its folder (next.config.ts) in the address:
 * a browser may keep it for good, and a file that changes gets an address no browser has seen. Files
 * whose own names carry a hash (portraits, pictures, clips, maps) don't need it.
 */
const PRINTS = JSON.parse(process.env.NEXT_PUBLIC_ASSET_PRINTS ?? "{}") as Partial<Record<string, string>>;

export function asset(path: string): string {
  const print = PRINTS[path.split("/")[1] ?? ""];
  return print ? `${path}?v=${print}` : path;
}
