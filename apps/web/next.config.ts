import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";

const root = path.join(__dirname, "../..");
const dev = process.env.NODE_ENV === "development";

/** A fingerprint of everything in a folder of public/. game/asset.ts puts it in the addresses. */
function fingerprint(folder: string): string {
  const hash = createHash("sha256");
  const from = path.join(__dirname, "public", folder);
  for (const file of readdirSync(from, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)).sort())
    hash.update(path.relative(from, file)).update(readFileSync(file));
  return hash.digest("hex").slice(0, 10);
}

const nextConfig: NextConfig = {
  // Local measurements build beside a running dev server, into their own folder.
  ...(process.env.LOFI_DIST_DIR?.startsWith(".next/") ? { distDir: process.env.LOFI_DIST_DIR } : {}),
  env: { NEXT_PUBLIC_ASSET_PRINTS: JSON.stringify(Object.fromEntries(["models", "audio", "textures", "ui"].map((folder) => [folder, fingerprint(folder)]))) },
  // Every address changes with its file (game/asset.ts, or a hash in its name), so a browser can keep what it has for good. In development it asks each time: files change while the server runs.
  async headers() {
    const cache = [{ key: "Cache-Control", value: dev ? "no-cache" : "public, max-age=31536000, immutable" }];
    return ["/ui/:path*", "/models/:path*", "/audio/:path*", "/textures/:path*", "/maps/:path*"].map((source) => ({ source, headers: cache }));
  },
  // The pictures are the point: keep the fur sharp. The widths are Next's own and a few between them
  // (512, 1440, 2560, 3072): without those, a phone or a laptop's sharp screen gets the 3840 one.
  images: {
    qualities: [90],
    imageSizes: [32, 48, 64, 96, 128, 256, 384, 512],
    deviceSizes: [640, 750, 828, 1080, 1200, 1440, 1920, 2048, 2560, 3072, 3840],
  },
  reactStrictMode: true,
  // game-core ships TypeScript source.
  transpilePackages: ["@lofi/game-core"],
  turbopack: { root },
  outputFileTracingRoot: root,
};

export default nextConfig;
