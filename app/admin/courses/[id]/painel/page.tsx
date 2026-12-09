import { notFound, redirect } from "next/navigation";
import { loadCourseDashboardAction } from "./actions";
import { getRole, isAdmin } from "@/src/lib/auth/roles";
import { createServerSupabase } from "@/src/lib/supabase/server";
import { CourseDashboardView } from "@/src/admin/CourseDashboardView";
import { SiteHeader } from "@/src/site/SiteHeader";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";

export const metadata = {
  robots: { index: false, follow: false },
};

export const dynamic = "force-dynamic";

export default async function AdminCourseDashboardPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const supabase = await createServerSupabase();
  const { data } = supabase ? await supabase.auth.getUser() : { data: { user: null } };
  const user = data?.user;
  if (!user) {
    redirect(`/login?next=/admin/courses/${encodeURIComponent(id)}/painel`);
  }
  if (!supabase || !isAdmin(await getRole(supabase, user))) {
    redirect("/courses");
  }
  const result = await loadCourseDashboardAction(id);
  if (!result.ok && (result.code === "not_found" || result.code === "invalid_id")) {
    notFound();
  }
  return (
    <div className="min-h-full bg-studio-bg text-studio-fg">
      <SiteHeader admin isAdmin />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-6xl px-4 py-6 outline-none sm:px-6">
        <CourseDashboardView courseId={id} title={result.ok ? result.data.title : ""} dashboard={result.ok ? result.data.dashboard : null} />
      </main>
    </div>
  );
}
