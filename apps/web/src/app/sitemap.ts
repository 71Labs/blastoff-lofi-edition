import type { MetadataRoute } from "next";

const PAGES = ["", "/hub", "/play", "/play/royale", "/world"];

export default function sitemap(): MetadataRoute.Sitemap {
  return PAGES.map((page) => ({ url: `https://www.playblastoff.fun${page}` }));
}
