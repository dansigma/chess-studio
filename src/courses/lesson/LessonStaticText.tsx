// SIG-1714: the lesson as plain server-rendered text — title as <h1>, the
// author's opening prose, then every move in notation (SAN with move
// numbers) with its comment. No "use client": this renders identically on
// the server (ISR HTML for crawlers/link previews that never run JS) and
// on the first client render, so hydration matches. LessonView shows it
// while per-user progress is still loading (`!effectiveReady`) and swaps
// in the interactive lesson once progress resolves. It contains only
// course data (no localized chrome), so it cannot mismatch on locale.
import type { LessonFrame } from "../lesson.ts";
import { LessonSidelines } from "./LessonSidelines.tsx";
import { moveListModel } from "./move-list.ts";

export function LessonStaticText({
  courseTitle,
  chapterTitle,
  title,
  frames,
}: {
  courseTitle: string;
  chapterTitle: string;
  title: string;
  frames: LessonFrame[];
}) {
  const last = Math.max(frames.length - 1, 0);
  const model = moveListModel(frames, last, last);
  return (
    <article data-lesson-static="" className="mx-auto max-w-3xl px-6 py-10">
      <p className="text-caption uppercase tracking-wide text-studio-muted">
        {`${courseTitle} · ${chapterTitle}`}
      </p>
      <h1 className="mt-1 text-title font-semibold text-studio-fg">{title}</h1>
      {model.opening ? (
        <p className="mt-4 text-body leading-relaxed text-studio-fg">{model.opening}</p>
      ) : null}
      <ol className="mt-6 space-y-4">
        {model.entries.map((entry) => (
          <li key={entry.step}>
            <p className="text-body font-semibold text-studio-fg">
              {`${entry.label} ${entry.san}`}
            </p>
            {entry.comment ? (
              <p className="mt-1 text-body leading-relaxed text-studio-muted">{entry.comment}</p>
            ) : null}
            {/* SIG-1718: sideline commentary is part of the lesson text. */}
            <LessonSidelines
              sidelines={entry.sidelines}
              className="mt-1 ml-4 border-l border-studio-border-subtle pl-3 text-body leading-relaxed text-studio-muted"
            />
          </li>
        ))}
      </ol>
    </article>
  );
}
