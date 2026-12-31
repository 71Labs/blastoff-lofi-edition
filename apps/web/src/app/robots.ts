import type { MetadataRoute } from "next";

/** Everything may be read; the API has nothing to index. */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", allow: "/", disallow: "/api/" }, sitemap: "https://www.playblastoff.fun/sitemap.xml" };
}
