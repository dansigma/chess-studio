import type { MetadataRoute } from "next";
import { ROBOTS_DISALLOW_PATHS, SITEMAP_URL } from "@/src/site/sitemap";

// SIG-1707: disallow only non-page paths (/api/, /auth/, /engine/, /book/
// serve large route-handler payloads). Noindex pages stay crawlable so
// crawlers can fetch them and see their noindex directive.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      disallow: [...ROBOTS_DISALLOW_PATHS],
    },
    sitemap: SITEMAP_URL,
  };
}
