import type { MetadataRoute } from "next";
import { outlineChapters } from "@/src/courses/catalog";
import { buildSitemapEntries, type SitemapCourseInput } from "@/src/site/sitemap";
import { createPublicServerSupabase } from "@/src/lib/supabase/server";

// SIG-1707: new published courses appear within this revalidation window.
export const revalidate = 3600;

async function loadPublishedCourses(): Promise<SitemapCourseInput[]> {
  const supabase = createPublicServerSupabase();
  if (!supabase) {
    return [];
  }
  try {
    // SIG-1714: the public outline carries lesson ids (never PGN) and the
    // access tier gates which lessons reach the sitemap.
    const { data, error } = await supabase
      .from("courses")
      .select("slug, status, published_at, updated_at, access_tier, outline")
      .eq("status", "published");
    if (error || !data) {
      if (error) console.error("[sitemap] Published courses could not be loaded:", error.message);
      // Degrade to the static URLs rather than 500-ing /sitemap.xml
      // (e.g. unconfigured or unreachable Supabase locally).
      return [];
    }
    return data.map((row) => ({
      slug: row.slug,
      status: row.status,
      published_at: row.published_at,
      updated_at: row.updated_at,
      access_tier: row.access_tier,
      variationIds: outlineChapters(row.outline).flatMap((chapter) =>
        chapter.variations.map((variation) => variation.id),
      ),
    }));
  } catch (cause) {
    console.error("[sitemap] Published courses could not be loaded:", cause);
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return buildSitemapEntries(await loadPublishedCourses());
}
