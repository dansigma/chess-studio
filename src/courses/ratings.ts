import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/src/lib/supabase/database.types";

export type CourseRating = { average: number | null; count: number };
export type CourseReview = { stars: number; review: string };

export async function loadCourseRatings(client: SupabaseClient<Database>, ids: string[]) {
  if (!ids.length) return new Map<string, CourseRating>();
  const { data } = await client.rpc("course_rating_summaries", { p_course_ids: ids });
  return new Map(data?.map(({ course_id, average, count }) => [course_id, { average, count }]));
}
