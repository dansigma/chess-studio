import type { MetadataRoute } from "next";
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
    const { data, error } = await supabase
      .from("courses")
      .select("slug, status, published_at, updated_at")
      .eq("status", "published");
    if (error || !data) {
      if (error) console.error("[sitemap] Published courses could not be loaded:", error.message);
      // Degrade to the static URLs rather than 500-ing /sitemap.xml
      // (e.g. unconfigured or unreachable Supabase locally).
      return [];
    }
    return data;
  } catch (cause) {
    console.error("[sitemap] Published courses could not be loaded:", cause);
    return [];
  }
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  return buildSitemapEntries(await loadPublishedCourses());
}
