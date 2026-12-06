import { redirect } from "next/navigation";
import { getRole, isAdmin } from "@/src/lib/auth/roles";
import { createServerSupabase } from "@/src/lib/supabase/server";
import { listAdminCourses } from "@/src/courses/publish";
import { AiChapterGeneratorView } from "@/src/courses/ai-chapter/AiChapterGeneratorView";

export const metadata = {
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function AdminAiChapterPage({
  searchParams,
}: {
  searchParams: Promise<{ course?: string | string[] }>;
}) {
  const supabase = await createServerSupabase();
  const { data } = supabase ? await supabase.auth.getUser() : { data: { user: null } };
  const user = data?.user;
  if (!user) {
    redirect("/login?next=/courses/admin/ai-chapter");
  }
  if (!supabase || !isAdmin(await getRole(supabase, user))) {
    redirect("/courses");
  }

  const { course } = await searchParams;
  const initialCourseId = typeof course === "string" ? course : undefined;
  const listed = await listAdminCourses();
  const initialCourses = listed.ok ? listed.courses.map((item) => item.course) : [];

  return <AiChapterGeneratorView initialCourses={initialCourses} initialCourseId={initialCourseId} />;
}
