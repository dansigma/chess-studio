import { redirect } from "next/navigation";
import { getReviewCourseAction } from "@/app/admin/courses/actions";
import { AdminView } from "@/src/courses/AdminView";
import { toPreviewCourse } from "@/src/courses/catalog";
import { currentUserCanAuthor } from "@/src/courses/publish";

export default async function CourseAdminPage({
  searchParams,
}: {
  searchParams: Promise<{ course?: string | string[] }>;
}) {
  if (!(await currentUserCanAuthor())) {
    redirect("/courses");
  }
  const { course } = await searchParams;
  if (typeof course !== "string") {
    return <AdminView key="new" />;
  }
  const result = await getReviewCourseAction(course);
  const initialCourse = result.ok ? toPreviewCourse(result.data.row) : null;
  return <AdminView key={course} initialCourse={initialCourse ?? undefined} courseLoadFailed={!initialCourse} />;
}
