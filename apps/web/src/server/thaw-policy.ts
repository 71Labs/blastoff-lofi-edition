/**
 * The Content-Security-Policy on /thaw, the one page that shows an address people send coins to.
 * Scripts are ours or they don't run, and the page can talk to our server and Sui's test network only.
 */
import { createHash } from "node:crypto";
import { KEEP_EARLY_TAP } from "@/game/early-tap";

const EARLY_TAP_HASH = createHash("sha256").update(KEEP_EARLY_TAP).digest("base64");

/** `dev`: Next's dev server needs eval, a socket and styles it writes into the page. */
export function thawPolicy(nonce: string, dev: boolean): string {
  return [
    "default-src 'none'",
    `script-src 'self' 'nonce-${nonce}' 'sha256-${EARLY_TAP_HASH}'${dev ? " 'unsafe-eval'" : ""}`,
    dev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    // React sets style attributes. They can't load or run anything.
    "style-src-attr 'unsafe-inline'",
    `connect-src 'self' https://fullnode.testnet.sui.io${dev ? " ws:" : ""}`,
    "img-src 'self' data:",
    "font-src 'self'",
    "media-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ");
}
