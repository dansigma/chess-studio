export type CourseUsage = { students: number; purchases: number };

export function courseRemovalAction(
  usage: CourseUsage,
  archived: boolean,
): "delete" | "archive" | null {
  if (usage.students === 0 && usage.purchases === 0) {
    return "delete";
  }
  return archived ? null : "archive";
}
