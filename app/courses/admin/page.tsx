import { redirect } from "next/navigation";
import { getReviewCourseAction } from "@/app/admin/courses/actions";
import { AdminView } from "@/src/courses/AdminView";
import { toPreviewCourse } from "@/src/courses/catalog";
import { parseTrash } from "@/src/courses/trash";
import { currentUserCanAuthor } from "@/src/courses/publish";

export default async function CourseAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ course?: string | string[]; novo?: string | string[] }>;
}) {
  if (!(await currentUserCanAuthor())) {
    redirect("/courses");
  }
  const { course, novo } = await searchParams;
  if (typeof course !== "string") {
    // SIG-1696: the bare route is the course list; `?novo=1` the empty editor.
    // Distinct keys remount a clean view when moving between them.
    const startNew = novo === "1";
    return <AdminView key={startNew ? "new" : "list"} startNew={startNew} />;
  }
  const result = await getReviewCourseAction(course);
  const loaded = result.ok ? toPreviewCourse(result.data.row) : null;
  const initialCourse = loaded && result.ok ? { ...loaded, trash: parseTrash(result.data.row.trash) } : null;
  return <AdminView key={course} initialCourse={initialCourse ?? undefined} courseLoadFailed={!initialCourse} />;
}
