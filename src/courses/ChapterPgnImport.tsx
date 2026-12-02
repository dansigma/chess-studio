"use client";

import { useRef, useState } from "react";
import { Upload } from "lucide-react";
import { formatInteger } from "@/src/i18n/format";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";
import { previewChapterPgn, type ChapterPgnUpdate } from "./admin-draft";
import { MAX_IMPORT_LINES, type ChapterPgnOptions } from "./chapter-pgn";
import { MAX_CHAPTER_LINES } from "./draft";
import { linePgnWarningText } from "./line-check";
import type { CourseChapter, CourseColor } from "./types";

export function ChapterPgnImport({
  chapter,
  color,
  locale,
  onImport,
}: {
  chapter: CourseChapter;
  color: CourseColor;
  locale: SiteLocale;
  onImport: (update: ChapterPgnUpdate) => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [options, setOptions] = useState<Omit<ChapterPgnOptions, "color">>({
    split: true,
    titleFormat: "moves",
    mainLast: false,
    allowDuplicates: false,
  });
  const [preview, setPreview] = useState<ReturnType<typeof previewChapterPgn> | null>(null);
  const [source, setSource] = useState<{ lines: CourseChapter["variations"]; color: CourseColor }>();
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const [reading, setReading] = useState(false);
  const current = source?.lines === chapter.variations && source.color === color ? preview : null;
  const result = current && "lines" in current ? current : null;
  const warningsByLine = new Map(result?.warnings.map(({ lineId, warning }) => [lineId, warning]));
  const selected = result?.lines.filter((line) => !excluded.has(line.id)) ?? [];
  const overLimit = chapter.variations.length + selected.length > MAX_CHAPTER_LINES;
  const formatCount = (count: number) => formatInteger(locale, count);
  const selectClass = "rounded border border-studio-border bg-studio-bg px-2 py-1 text-studio-fg";

  function changeOptions(patch: Partial<typeof options>) {
    setOptions({ ...options, ...patch });
    setPreview(null);
  }

  async function buildPreview() {
    if (!file) return;
    setReading(true);
    setPreview(null);
    setSource({ lines: chapter.variations, color });
    try {
      const text = await file.text().catch(() => null);
      setPreview(text === null
        ? { error: { key: "course.admin.error.pgnUnreadable" } }
        : previewChapterPgn(text, chapter, { ...options, color }));
      setExcluded(new Set());
    } catch {
      setPreview({ error: { key: "course.admin.error.pgnUnreadable" } });
    } finally {
      setReading(false);
    }
  }

  return (
    <>
      <Button variant="ghost" disabled={reading} onClick={() => fileRef.current?.click()}>
        <Upload size={14} />
        {tCourseAdmin(locale, "course.admin.line.uploadPgn")}
      </Button>
      <input
        ref={fileRef}
        type="file"
        accept=".pgn,.txt,text/plain"
        className="sr-only"
        tabIndex={-1}
        aria-label={tCourseAdmin(locale, "course.admin.line.uploadPgn")}
        disabled={reading}
        onChange={(event) => {
          const picked = event.target.files?.[0];
          event.target.value = "";
          if (picked) {
            setFile(picked);
            setPreview(null);
          }
        }}
      />
      <p className="basis-full text-caption text-studio-faint">{tCourseAdmin(locale, "course.admin.line.pgnHint")}</p>
      {file && (
        <div className="min-w-0 basis-full space-y-3 rounded-lg border border-studio-border bg-studio-chrome p-3 text-caption text-studio-fg">
          <p className="break-all font-semibold">{file.name}</p>
          <fieldset disabled={reading} className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={options.split} onChange={(event) => changeOptions({ split: event.target.checked })} />
              {tCourseAdmin(locale, "course.admin.import.split")}
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={options.allowDuplicates} onChange={(event) => changeOptions({ allowDuplicates: event.target.checked })} />
              {tCourseAdmin(locale, "course.admin.import.allowDuplicates")}
            </label>
            <label className="flex items-center gap-2">
              {tCourseAdmin(locale, "course.admin.import.titleFormat")}
              <select className={selectClass} value={options.titleFormat} onChange={(event) => {
                const value = event.target.value;
                if (value === "moves" || value === "headers" || value === "comment") changeOptions({ titleFormat: value });
              }}>
                <option value="moves">{tCourseAdmin(locale, "course.admin.import.moves")}</option>
                <option value="headers">{tCourseAdmin(locale, "course.admin.import.headers")}</option>
                <option value="comment">{tCourseAdmin(locale, "course.admin.import.comment")}</option>
              </select>
            </label>
            <label className="flex items-center gap-2">
              {tCourseAdmin(locale, "course.admin.import.order")}
              <select className={selectClass} value={options.mainLast ? "last" : "first"} onChange={(event) => changeOptions({ mainLast: event.target.value === "last" })}>
                <option value="first">{tCourseAdmin(locale, "course.admin.import.mainFirst")}</option>
                <option value="last">{tCourseAdmin(locale, "course.admin.import.mainLast")}</option>
              </select>
            </label>
          </fieldset>
          {current && "error" in current && (
            <p role="alert" className="text-studio-warning-fg">{tCourseAdmin(locale, current.error.key, current.error.vars)}</p>
          )}
          {result && (
            <>
              <p role="status">{tCourseAdmin(locale, "course.admin.import.count", {
                selected: formatCount(selected.length),
                total: formatCount(result.lines.length),
                duplicates: formatCount(result.duplicates),
              })}</p>
              {result.lines.length > 0 && (
                <ul className="max-h-64 space-y-2 overflow-auto">
                  {result.lines.map((line) => {
                    const warning = warningsByLine.get(line.id);
                    return (
                      <li key={line.id}>
                        <label className="flex items-start gap-2">
                          <input type="checkbox" checked={!excluded.has(line.id)} onChange={(event) => {
                            const next = new Set(excluded);
                            if (event.target.checked) next.delete(line.id);
                            else next.add(line.id);
                            setExcluded(next);
                          }} />
                          <span>
                            {line.title} · {line.moves === 1
                              ? tCourseAdmin(locale, "course.admin.line.moves.one")
                              : tCourseAdmin(locale, "course.admin.line.moves.other", { count: formatCount(line.moves) })}
                            {warning && <span className="block text-studio-warning-fg">{linePgnWarningText(locale, warning)}</span>}
                          </span>
                        </label>
                      </li>
                    );
                  })}
                </ul>
              )}
              {result.truncated && (
                <p role="alert" className="text-studio-warning-fg">
                  {tCourseAdmin(locale, "course.admin.import.truncated", { count: formatCount(MAX_IMPORT_LINES) })}
                </p>
              )}
              {overLimit && <p role="alert" className="text-studio-warning-fg">{tCourseAdmin(locale, "course.admin.error.tooManyLines")}</p>}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {result ? (
              <Button size="sm" disabled={!selected.length || overLimit} onClick={() => {
                onImport({
                  lines: selected.map(({ id, title, toPgn }) => ({ id, title, pgn: toPgn() })),
                  suggested: result.suggested,
                  warnings: result.warnings.filter((warning) => !excluded.has(warning.lineId)),
                });
                setFile(null);
                setPreview(null);
              }}>{tCourseAdmin(locale, "course.admin.import.addSelected")}</Button>
            ) : (
              <Button size="sm" disabled={reading} onClick={() => void buildPreview()}>
                {tCourseAdmin(locale, "course.admin.import.preview")}
              </Button>
            )}
            <Button size="sm" variant="ghost" disabled={reading} onClick={() => {
              setFile(null);
              setPreview(null);
            }}>{tCourseAdmin(locale, "course.admin.import.cancel")}</Button>
          </div>
        </div>
      )}
    </>
  );
}
