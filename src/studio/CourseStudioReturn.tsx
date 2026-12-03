"use client";

import { exportPgn } from "@/src/chess/pgn";
import { COURSE_EDIT_MESSAGE } from "@/src/chess/share-board";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { Button } from "./ui/Button";

export function CourseStudioReturn({ boardId, token }: { boardId: string; token: string }) {
  const locale = useStudioStore((state) => state.settings.locale);
  const board = useStudioStore((state) => state.boards.find((item) => item.id === boardId));
  if (!board) return null;
  return (
    <div className="flex shrink-0 justify-end border-b border-studio-border bg-studio-panel px-3 py-1">
      <Button size="sm" variant="primary" onClick={() => {
        const edited = useStudioStore.getState().boards.find((item) => item.id === boardId);
        if (!edited || !window.opener) return;
        window.opener.postMessage({
          type: COURSE_EDIT_MESSAGE,
          token,
          pgn: exportPgn(edited.tree, edited.headers),
        }, window.location.origin);
        window.opener.focus();
      }}>
        {tCourseAdmin(locale, "course.admin.editor.studio.back")}
      </Button>
    </div>
  );
}
