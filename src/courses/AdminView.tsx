"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatInteger } from "@/src/i18n/format";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { useHydrateLocalSettingsOnce } from "@/src/store/hooks";
import { Button, buttonClasses } from "@/src/studio/ui/Button";
import { Dialog } from "@/src/studio/ui/Dialog";
import { AdminCourseTable, STATUS_BADGE_KEY } from "./AdminCourseTable";
import { courseRemovalAction } from "./course-removal";
import { COURSE_EDIT_MESSAGE, clearCourseStudyImport, writeCourseStudyImport } from "@/src/chess/share-board";
import type { CourseLineStudioEdit } from "./line-editor";
import { ChapterDraft } from "./ChapterDraft";
import { CourseChrome } from "./CourseChrome";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { AdminTabPanel, AdminTabs } from "./AdminTabs";
import { TrashPanel } from "./TrashPanel";
import { chapterPgnText, coursePgnText, pgnFileName } from "./export-pgn";
import { downloadTextFile } from "@/src/lib/download-file";
import { QualityPanel } from "./QualityPanel";
import { CourseTeamPanel } from "./CourseTeamPanel";
import { blockingFromChecklist, courseQualityWarnings, qualityChecklist } from "./quality";
import { CourseDescriptionField, CourseInfoFields, CourseMediaFields } from "./CourseFields";
import { CourseView } from "./CourseView";
import { FieldAnchor, focusField } from "./FieldError";
import { isDraftDirty } from "./dirty";
import { linePgnWarningText } from "./line-check";
import { COURSE_ADMIN_TABS, locateError, validateCourseDraft, type CourseAdminTab, type LocatedError } from "./validate-draft";
import { LocalDraftsSection } from "./LocalDraftsSection";
import { emptyCourse, type CourseDraft } from "./admin-draft";
import { visibleActions } from "./author-actions";
import { isCourseId, isCourseTheme, slugify } from "./catalog";
import { normalizeChapters } from "./draft";
import {
  archiveCourse,
  publishCourse,
  removePublishedCourse,
  saveCourseDraft,
  submitCourseForReview,
  unpublishCourse,
} from "./publish";
import { useAdminDraft } from "./use-admin-draft";
import { useAdminSession } from "./use-admin-session";
import type { CourseAdminMessage } from "@/src/i18n/course-admin-strings";
import { exercisePgn } from "./exercise";
import { pgnStudentColor } from "./studio-bridge";
import type { Course, CourseStatus } from "./types";
import type { SiteLocale } from "@/src/i18n/locale";

export function AiChapterEntryButton({
  isAdmin,
  disabled,
  locale,
  onClick,
}: {
  isAdmin: boolean;
  disabled?: boolean;
  locale: SiteLocale;
  onClick: () => void;
}) {
  if (!isAdmin) return null;
  return (
    <Button variant="ghost" disabled={disabled} onClick={onClick}>
      {tCourseAdmin(locale, "course.admin.ai.entry")}
    </Button>
  );
}

const TAB_LABEL_KEY = {
  info: "course.admin.tab.info",
  description: "course.admin.tab.description",
  media: "course.admin.tab.media",
  chapters: "course.admin.tab.chapters",
  quality: "course.admin.tab.quality",
  preview: "course.admin.tab.preview",
  team: "course.admin.tab.team",
} as const satisfies Record<CourseAdminTab, Parameters<typeof tCourseAdmin>[1]>;

const STATUS_NOTICE_KEY = {
  draft: "course.admin.status.draft",
  in_review: "course.admin.status.inReview",
  published: "course.admin.status.published",
  rejected: "course.admin.status.rejected",
  archived: "course.admin.status.archived",
} as const satisfies Record<CourseStatus, Parameters<typeof tCourseAdmin>[1]>;

/**
 * SIG-1696: two screens. Without `?course`/`?novo` the page is the course list
 * (heading, Novo curso, Gerar capítulo com IA, local drafts, the table or the
 * coach's own courses). `?course=<id>` (admins), `?novo=1`, or a coach's click
 * (client-side, no URL change) show only the editor, with a "← Cursos" link.
 */
export function AdminView({
  initialCourse,
  courseLoadFailed = false,
  startNew = false,
}: {
  initialCourse?: Course;
  courseLoadFailed?: boolean;
  /** `?novo=1`: open straight in the editor on an empty course. */
  startNew?: boolean;
}) {
  const router = useRouter();
  useHydrateLocalSettingsOnce();
  const locale = usePreferencesStore((state) => state.locale);
  const {
    allowed,
    role,
    courses,
    setCourses,
    localDrafts,
    error,
    setError,
    importingId,
    importLocalDraft,
    discardLocalDrafts,
    courseDetails,
    setCourseDetails,
    markCourseUpdated,
    loadingCourses,
  } = useAdminSession();
  const {
    draft,
    setDraft,
    updateChapter,
    updateVariation,
    applyQualityChanges,
    moveChapter,
    moveChapterTo,
    moveVariation,
    moveVariationTo,
    duplicateChapter,
    duplicateVariation,
    importWarnings,
    clearImportWarnings,
    addChapterPgn,
    moveLines,
    duplicateLines,
    sortChapterLines,
    deleteLines,
    deleteChapter,
    restoreFromTrash,
  } = useAdminDraft(setError, initialCourse);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [editingLine, setEditingLine] = useState<string | null>(null);
  const [tab, setTab] = useState<CourseAdminTab>("info");
  // The editor reached through the URL leaves through the URL; a coach's
  // client-side editor goes back to the list in place.
  const routedEditor = Boolean(initialCourse) || courseLoadFailed || startNew;
  const [view, setView] = useState<"list" | "editor">(routedEditor ? "editor" : "list");
  // SIG-1363: the error that belongs to one field, shown next to it with its
  // tab marked. Errors without a field use the general slot below the tabs.
  const [fieldError, setFieldError] = useState<LocatedError | null>(null);
  const [focusRequest, setFocusRequest] = useState<{ field: LocatedError["field"]; tab: CourseAdminTab; n: number } | null>(null);
  const handledFocus = useRef(0);
  // Last saved (or freshly opened) copy of the draft: the dirty baseline.
  const [snapshot, setSnapshot] = useState<CourseDraft>(draft);
  const [pendingDiscard, setPendingDiscard] = useState<{ run: () => void } | null>(null);
  const dirty = isDraftDirty(draft, snapshot);
  const studioEdits = useRef(new Map<string, { tab: Window; courseId: string; lineId: string; pgn: string }>());
  const [studioMessage, setStudioMessage] = useState<"failed" | "conflict" | "returned" | null>(null);

  function openStudioLine({ lineId, title, sourcePgn, exportedPgn, fen }: CourseLineStudioEdit) {
    const token = crypto.randomUUID();
    setStudioMessage(null);
    if (!writeCourseStudyImport({ title, pgn: exportedPgn, atFen: fen, editToken: token, orientation: pgnStudentColor(draft.color, exportedPgn) })) {
      setStudioMessage("failed");
      return;
    }
    const studioTab = window.open("/studio", "_blank");
    clearCourseStudyImport();
    if (!studioTab) {
      setStudioMessage("failed");
      return;
    }
    for (const [key, edit] of studioEdits.current) {
      if (edit.tab.closed) studioEdits.current.delete(key);
    }
    studioEdits.current.set(token, { tab: studioTab, courseId: draft.id, lineId, pgn: sourcePgn });
  }

  useEffect(() => {
    if (!dirty) {
      return;
    }
    function onBeforeUnload(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = "";
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty]);

  // Focus only after the target tab's panel has committed, once per request.
  useEffect(() => {
    if (!focusRequest || focusRequest.n === handledFocus.current || focusRequest.tab !== tab) {
      return;
    }
    handledFocus.current = focusRequest.n;
    focusField(focusRequest.field);
  }, [tab, focusRequest]);

  /** Shows an error next to its field (switching tab and focusing it), or in the general slot. */
  function reportError(message: CourseAdminMessage) {
    const located = locateError(message);
    if (!located) {
      setFieldError(null);
      setError(message);
      return;
    }
    setError(null);
    setFieldError(located);
    setTab(located.tab);
    setFocusRequest((current) => ({ field: located.field, tab: located.tab, n: (current?.n ?? 0) + 1 }));
  }

  /** Every committed replacement of the draft (load, new, save, submit, unpublish) goes through here. */
  function commitBaseline(next: CourseDraft) {
    setDraft(next);
    setSnapshot(next);
  }

  function loadDraft(next: CourseDraft) {
    commitBaseline(next);
    setError(null);
    setFieldError(null);
    clearImportWarnings();
    setTab("info");
  }

  /** Runs `action` now, or after the author agrees to discard unsaved changes. */
  function guardUnsaved(action: () => void) {
    if (dirty) {
      setPendingDiscard({ run: action });
      return;
    }
    action();
  }

  const previewCourse = useMemo<Course | null>(() => {
    if (!isCourseTheme(draft.theme)) {
      return null;
    }
    const { theme, ...rest } = draft;
    const title = draft.title.trim();
    return {
      ...rest,
      theme,
      title,
      slug: draft.slug.trim() || slugify(title),
      accessTier: "free",
      priceCents: null,
      // builtin: the preview must not record an enrollment for an unsaved course.
      builtin: true,
      contentLoaded: true,
    };
  }, [draft]);

  const actions = visibleActions({ role, status: draft.status });
  // Admins keep the exact current behavior; coaches are read-only in_review.
  const isAdmin = role === "admin";
  // SIG-1369: a coach also cannot edit published or archived courses.
  const coachLocked = draft.status === "published" || draft.status === "archived";
  const readOnly = !isAdmin && (draft.status === "in_review" || coachLocked);

  useEffect(() => {
    function receive(event: MessageEvent) {
      if (event.origin !== location.origin || event.data?.type !== COURSE_EDIT_MESSAGE ||
          typeof event.data.token !== "string" || typeof event.data.pgn !== "string") return;
      const session = studioEdits.current.get(event.data.token);
      if (!session || event.source !== session.tab) return;
      const chapter = draft.chapters.find((item) => item.variations.some((line) => line.id === session.lineId));
      const line = chapter?.variations.find((item) => item.id === session.lineId);
      if (!allowed || readOnly || saving || submitting || draft.id !== session.courseId || !chapter || line?.pgn !== session.pgn) {
        setStudioMessage("conflict");
        return;
      }
      studioEdits.current.delete(event.data.token);
      updateVariation(chapter.id, session.lineId, { pgn: event.data.pgn });
      setEditingLine(session.lineId);
      setTab("chapters");
      setStudioMessage("returned");
      session.tab.close();
      window.focus();
    }
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [allowed, draft.chapters, draft.id, readOnly, saving, submitting, updateVariation]);

  const [confirmRelease, setConfirmRelease] = useState<"publish" | "submit" | null>(null);
  const checklist = useMemo(
    () => confirmRelease ? qualityChecklist(draft.chapters, draft.color) : [],
    [confirmRelease, draft.chapters, draft.color],
  );
  // SIG-1686: blockers disable the confirm (the server re-checks); course-wide
  // warnings stay non-blocking and render alongside the per-line checklist.
  const blockers = useMemo(
    () => blockingFromChecklist(draft.chapters, checklist),
    [draft.chapters, checklist],
  );
  const courseWarnings = useMemo(
    () => confirmRelease ? courseQualityWarnings(draft) : [],
    [confirmRelease, draft],
  );
  const blockingByLine = useMemo(
    () => new Map(blockers.map((entry) => [entry.lineId, entry.warnings] as const)),
    [blockers],
  );
  const checklistSummaryKey = blockers.length
    ? "course.admin.quality.checklistBlocked"
    : checklist.length || courseWarnings.length
      ? "course.admin.quality.checklistWarnings"
      : "course.admin.quality.checklistClear";
  const reviewNote =
    draft.status === "rejected" && typeof draft.reviewNote === "string" && draft.reviewNote.trim()
      ? draft.reviewNote.trim()
      : null;
  const listedCourse = courses.find((course) => course.id === draft.id);
  const draftListed = Boolean(listedCourse);
  const editingExisting = draftListed || initialCourse?.id === draft.id;
  const usage = courseDetails[draft.id];
  const removal = usage ? courseRemovalAction(usage, draft.status === "archived") : null;

  async function removeCourse() {
    if (!listedCourse) return;
    const { id, title } = listedCourse;
    const confirmedTitle = window.prompt(tCourseAdmin(locale, "course.admin.confirm.delete", { title }));
    if (confirmedTitle === null) return;
    if (confirmedTitle !== title) {
      reportError({ key: "course.admin.error.deleteTitleMismatch" });
      return;
    }
    setSaving(true);
    try {
      const result = await removePublishedCourse(id, confirmedTitle);
      if (!result.ok) {
        const updatedUsage = result.usage;
        if (updatedUsage) {
          setCourseDetails((current) => ({ ...current, [id]: { ...current[id], ...updatedUsage } }));
        }
        reportError(result.error);
        return;
      }
      setCourses((current) => current.filter((course) => course.id !== id));
      loadDraft(emptyCourse());
      setView("list");
      // Same route without ?course=: the keyed page remounts on the list.
      router.replace("/courses/admin");
    } finally {
      setSaving(false);
    }
  }

  async function changeVisibility(operation: "archive" | "unpublish") {
    if (!window.confirm(tCourseAdmin(locale, `course.admin.confirm.${operation}`))) return;
    setSaving(true);
    try {
      const result = await (operation === "archive" ? archiveCourse(draft.id) : unpublishCourse(draft.id));
      if (!result.ok) {
        reportError(result.error);
        return;
      }
      const visibility = { status: operation === "archive" ? "archived" as const : "draft" as const, publishedAt: null };
      markCourseUpdated(draft.id);
      setCourses((current) => current.map((course) => course.id === draft.id ? { ...course, ...visibility } : course));
      setDraft((current) => ({ ...current, ...visibility }));
      setSnapshot((current) => ({ ...current, ...visibility }));
      setError(null);
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  function validatedPayload(): { ok: true; payload: Course } | { ok: false } {
    setFieldError(null);
    const check = validateCourseDraft(draft);
    if (!check.ok) {
      reportError(check.error);
      return { ok: false };
    }
    const title = draft.title.trim();
    const normalized = normalizeChapters(draft.chapters);
    if (!isCourseTheme(draft.theme) || "error" in normalized) {
      return { ok: false };
    }
    const theme = draft.theme;
    const authorName = draft.authorName?.trim() ? draft.authorName.trim() : undefined;
    // Narrow the draft's ""|theme union now that isCourseTheme passed.
    const { theme: _unset, ...rest } = draft;
    void _unset;
    const payload: Course = {
      ...rest,
      title,
      slug: draft.slug.trim() || slugify(title),
      summary: draft.summary,
      theme,
      chapters: normalized.chapters,
      // SIG-1363: the site is free; the editor has no tier or price inputs.
      accessTier: "free",
      priceCents: null,
      authorName,
    };
    return { ok: true, payload };
  }

  /**
   * SIG-1696: an admin's first save of a new course moves to its address
   * (`?course=<id>`), so a reload or the back button keeps the editor on it.
   * Coaches stay client-side; existing courses just refresh.
   */
  function afterSave(id: string) {
    if (isAdmin && !editingExisting) {
      router.replace(`/courses/admin?course=${encodeURIComponent(id)}`);
      return;
    }
    router.refresh();
  }

  /** Admins open a course by its address; coaches load it in place. */
  function openCourse(course: Course) {
    guardUnsaved(() => {
      if (isAdmin) {
        router.push(`/courses/admin?course=${encodeURIComponent(course.id)}`);
        return;
      }
      loadDraft(course);
      setView("editor");
    });
  }

  /** "← Cursos": through the unsaved-changes guard, back to the list. */
  function backToList() {
    guardUnsaved(() => {
      if (routedEditor) {
        router.push("/courses/admin");
        return;
      }
      loadDraft(emptyCourse());
      setView("list");
    });
  }

  async function saveDraft() {
    const validated = validatedPayload();
    if (!validated.ok) {
      return;
    }
    setSaving(true);
    try {
      // SIG-1369: saving never publishes; admins keep the current status.
      const result = await saveCourseDraft(validated.payload, editingExisting);
      if (!result.ok) {
        reportError(result.error);
        return;
      }
      markCourseUpdated(result.course.id);
      setCourses((current) => [result.course, ...current.filter((course) => course.id !== result.course.id)]);
      commitBaseline(result.course);
      setError(null);
      afterSave(result.course.id);
    } finally {
      setSaving(false);
    }
  }

  async function publishNow() {
    const validated = validatedPayload();
    if (!validated.ok) {
      return;
    }
    setSaving(true);
    try {
      const result = await publishCourse(validated.payload, editingExisting);
      if (!result.ok) {
        reportError(result.error);
        return;
      }
      markCourseUpdated(result.course.id);
      setCourses((current) => [result.course, ...current.filter((course) => course.id !== result.course.id)]);
      commitBaseline(result.course);
      setError(null);
      afterSave(result.course.id);
    } finally {
      setSaving(false);
    }
  }

  async function submitForReview() {
    // Save-then-submit on the same validated payload: submit must send what
    // is on screen, not the stale row already in the database. This also
    // covers brand-new unsaved courses (save creates the row first).
    const validated = validatedPayload();
    if (!validated.ok) {
      return;
    }
    setSubmitting(true);
    try {
      const saved = isAdmin ? await publishCourse(validated.payload) : await saveCourseDraft(validated.payload, editingExisting);
      if (!saved.ok) {
        reportError(saved.error);
        return;
      }
      // Saved: the editor now matches the database even if the submit fails.
      commitBaseline(saved.course);
      const result = await submitCourseForReview(saved.course.id);
      if (!result.ok) {
        reportError(result.error);
        return;
      }
      const next: Course = { ...saved.course, status: "in_review" as const };
      setCourses((current) => [next, ...current.filter((course) => course.id !== next.id)]);
      commitBaseline(next);
      setError(null);
      router.refresh();
    } finally {
      setSubmitting(false);
    }
  }

  if (allowed === null) {
    return <div className="min-h-full bg-studio-bg" />;
  }
  if (!allowed) {
    return (
      <div className="min-h-full bg-studio-bg">
        <CourseChrome />
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-lg px-6 py-12 outline-none">
          <h1 className="text-xl font-semibold text-studio-fg">
            {tCourseAdmin(locale, "course.admin.gated.heading")}
          </h1>
          <p className="mt-3 text-body text-studio-muted">
            {tCourseAdmin(locale, "course.admin.gated.body")}
          </p>
          <Button className="mt-6" onClick={() => router.push("/login?next=/courses/admin")}>
            {tCourseAdmin(locale, "course.admin.gated.signin")}
          </Button>
        </main>
      </div>
    );
  }

  const discardDialog = pendingDiscard ? (
    <Dialog
      title={tCourseAdmin(locale, "course.admin.discard.title")}
      onClose={() => setPendingDiscard(null)}
      footer={
        <>
          <Button variant="secondary" onClick={() => setPendingDiscard(null)}>
            {tCourseAdmin(locale, "course.admin.discard.cancel")}
          </Button>
          <Button
            variant="primary"
            onClick={() => {
              const { run } = pendingDiscard;
              setPendingDiscard(null);
              run();
            }}
          >
            {tCourseAdmin(locale, "course.admin.discard.confirm")}
          </Button>
        </>
      }
    >
      {tCourseAdmin(locale, "course.admin.discard.body")}
    </Dialog>
  ) : null;

  const aiChapterCourseId = editingExisting && isCourseId(draft.id) ? draft.id : undefined;

  if (view === "list") {
    return (
      <div className="min-h-full bg-studio-bg">
        <CourseChrome admin isAdmin={isAdmin} />
        <main id={MAIN_CONTENT_ID} tabIndex={-1} data-admin-view="list" className="mx-auto grid max-w-6xl min-w-0 grid-cols-[minmax(0,1fr)] gap-6 px-4 py-8 outline-none sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-xl font-semibold text-studio-fg">
              {tCourseAdmin(locale, "course.admin.list.heading")}
            </h1>
            <div className="flex flex-wrap items-center gap-2">
              <Link href="/courses/admin?novo=1" className={buttonClasses({ variant: "primary" })}>
                {tCourseAdmin(locale, "course.admin.newCourse")}
              </Link>
              <AiChapterEntryButton
                isAdmin={isAdmin}
                locale={locale}
                onClick={() => router.push("/courses/admin/ai-chapter")}
              />
            </div>
          </div>
          {error ? (
            <p role="alert" className="text-body text-studio-warning-fg">{tCourseAdmin(locale, error.key, error.vars)}</p>
          ) : null}
          <LocalDraftsSection
            localDrafts={localDrafts}
            courses={courses}
            importingId={importingId}
            onImport={(course) =>
              // SIG-1363: an imported draft opens in the editor through the same
              // guarded load as any other course, so draft, baseline and list agree.
              void importLocalDraft(course)
                .then((saved) => {
                  if (saved) openCourse(saved);
                })
                .catch(() => reportError({ key: "course.admin.error.publishFailed" }))
            }
            onDiscard={discardLocalDrafts}
          />
          {isAdmin ? (
            <AdminCourseTable
              courses={courses}
              details={courseDetails}
              locale={locale}
              selectedId={draft.id}
              loading={loadingCourses}
              disabled={saving}
              onSelect={openCourse}
            />
          ) : (
            <ul className="space-y-1">
              {courses.map((course) => (
                <li key={course.id}>
                  <Button variant="ghost" onClick={() => openCourse(course)}>
                    {course.title} · {tCourseAdmin(locale, STATUS_BADGE_KEY[course.status])}
                    {course.status === "rejected" && course.reviewNote ? " • !" : ""}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </main>
        {discardDialog}
      </div>
    );
  }

  return (
    <div className="min-h-full bg-studio-bg">
      <CourseChrome admin isAdmin={isAdmin} />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} data-admin-view="editor" className="mx-auto grid max-w-6xl min-w-0 grid-cols-[minmax(0,1fr)] gap-6 px-4 py-8 outline-none sm:px-6">
        <Link
          href="/courses/admin"
          data-admin-back
          className="w-fit text-body text-studio-muted hover:text-studio-fg"
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
            event.preventDefault();
            backToList();
          }}
        >
          {tCourseAdmin(locale, "course.admin.backToList")}
        </Link>
        {courseLoadFailed ? (
          <p role="alert" className="text-body text-studio-warning-fg">
            {tCourseAdmin(locale, "course.admin.error.loadFailed")}
          </p>
        ) : null}
        <form
          hidden={courseLoadFailed}
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (readOnly || courseLoadFailed) {
              return;
            }
            void saveDraft();
          }}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-xl font-semibold text-studio-fg">
                {draft.title.trim() || tCourseAdmin(locale, "course.admin.createHeading")}
              </h1>
              <p className="text-caption text-studio-muted">/courses/{draft.slug.trim() || slugify(draft.title) || "…"}</p>
            </div>
            <AiChapterEntryButton
              isAdmin={isAdmin}
              disabled={saving}
              locale={locale}
              onClick={() => guardUnsaved(() => {
                router.push(aiChapterCourseId
                  ? `/courses/admin/ai-chapter?course=${encodeURIComponent(aiChapterCourseId)}`
                  : "/courses/admin/ai-chapter");
              })}
            />
          </div>

          {draft.status === "in_review" ? (
            <p className="rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-muted">
              {tCourseAdmin(locale, "course.admin.inReviewNotice")}
            </p>
          ) : null}
          {coachLocked && !isAdmin ? (
            <p className="rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-muted">
              {tCourseAdmin(locale, "course.admin.readOnlyPublished")}
            </p>
          ) : null}
          {reviewNote ? (
            <section
              aria-label={tCourseAdmin(locale, "course.admin.reviewNote.heading")}
              className="rounded-lg border border-studio-warning-fg/40 bg-studio-chrome px-4 py-3"
            >
              <h2 className="text-body font-semibold text-studio-fg">
                {tCourseAdmin(locale, "course.admin.reviewNote.heading")}
              </h2>
              <p className="mt-1 whitespace-pre-wrap text-body text-studio-fg">{reviewNote}</p>
            </section>
          ) : null}

          {studioMessage && (
            <p role="status" className="text-caption text-studio-fg">
              {tCourseAdmin(locale, `course.admin.editor.studio.${studioMessage}`)}
            </p>
          )}
          <AdminTabs
            tabs={COURSE_ADMIN_TABS.map((id) => ({
              id,
              label: tCourseAdmin(locale, TAB_LABEL_KEY[id]),
              hasError: fieldError?.tab === id,
            }))}
            active={tab}
            onChange={setTab}
            label={tCourseAdmin(locale, "course.admin.tabs.label")}
            errorLabel={tCourseAdmin(locale, "course.admin.tab.hasError")}
          />
          <AdminTabPanel id={tab}>
            {tab === "info" ? (
              <CourseInfoFields draft={draft} setDraft={setDraft} readOnly={readOnly} error={fieldError} />
            ) : null}
            {tab === "description" ? (
              <CourseDescriptionField draft={draft} setDraft={setDraft} readOnly={readOnly} error={fieldError} />
            ) : null}
            {tab === "media" ? (
              <CourseMediaFields draft={draft} setDraft={setDraft} readOnly={readOnly} error={fieldError} saved={editingExisting && isCourseId(draft.id)} />
            ) : null}
            {tab === "chapters" ? (
              <>
                <FieldAnchor field="chapters" error={fieldError} locale={locale} />
                {importWarnings.length > 0 ? (
                  <p
                    role="status"
                    className="rounded-lg border border-studio-warning-fg/40 bg-studio-chrome px-3 py-2 text-caption text-studio-warning-fg"
                  >
                    {tCourseAdmin(
                      locale,
                      importWarnings.length === 1
                        ? "course.admin.line.importWarnings.one"
                        : "course.admin.line.importWarnings.other",
                      {
                        count: formatInteger(locale, importWarnings.length),
                        title: importWarnings[0]?.title ?? "",
                        problem: importWarnings[0] ? linePgnWarningText(locale, importWarnings[0].warning) : "",
                      },
                    )}
                  </p>
                ) : null}
              {!readOnly &&
                draft.chapters.map((chapter, chapterIndex) => (
                  <ChapterDraft
                    key={chapter.id}
                    chapter={chapter}
                    chapters={draft.chapters}
                    editingLine={editingLine}
                    onEditLine={setEditingLine}
                    onOpenStudio={openStudioLine}
                    index={chapterIndex}
                    total={draft.chapters.length}
                    error={fieldError}
                    onTitle={(title) => updateChapter(chapter.id, { title })}
                    onDescription={(description) => updateChapter(chapter.id, { description })}
                    onVideo={(videoUrl) => updateChapter(chapter.id, { videoUrl })}
                    onKind={(kind) => updateChapter(chapter.id, { kind })}
                    onAddExercise={(fen) => {
                      const id = crypto.randomUUID();
                      updateChapter(chapter.id, {
                        variations: [...chapter.variations, { id, title: "", pgn: exercisePgn(fen) }],
                      });
                      setEditingLine(id);
                    }}
                    onMove={(direction) => moveChapter(chapterIndex, direction)}
                    onReorder={(from, to) => moveChapterTo(from, to)}
                    onDuplicate={() => duplicateChapter(chapter.id)}
                    onRemove={() => deleteChapter(chapter.id)}
                    color={draft.color}
                    onImport={(update) => addChapterPgn(chapter.id, update)}
                    onAddLine={() =>
                      updateChapter(chapter.id, {
                        variations: [...chapter.variations, { id: crypto.randomUUID(), title: "", pgn: "" }],
                      })
                    }
                    onVariationTitle={(variationId, title) => updateVariation(chapter.id, variationId, { title })}
                    onVariationPgn={(variationId, pgn) => updateVariation(chapter.id, variationId, { pgn })}
                    onVariationMetadata={(variationId, patch) => updateVariation(chapter.id, variationId, patch)}
                    onMoveVariation={(variationIndex, direction) => moveVariation(chapter.id, variationIndex, direction)}
                    onReorderVariation={(from, to) => moveVariationTo(chapter.id, from, to)}
                    onDuplicateVariation={(variationId) => duplicateVariation(chapter.id, variationId)}
                    onRemoveVariation={(variationId) => deleteLines(chapter.id, [variationId])}
                    bulk={{
                      targets: draft.chapters.filter((item) => item.id !== chapter.id).map(({ id, title }) => ({ id, title })),
                      onMoveLines: (ids, target) => moveLines(chapter.id, ids, target),
                      onDuplicateLines: (ids) => duplicateLines(chapter.id, ids),
                      onDeleteLines: (ids) => deleteLines(chapter.id, ids),
                      onSort: (by) => sortChapterLines(chapter.id, by),
                      onExport: () =>
                        downloadTextFile(pgnFileName(draft.slug || draft.title, chapter.title), chapterPgnText(chapter)),
                    }}
                  />
                ))}

              {!readOnly ? (
                <Button
                  variant="secondary"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      chapters: [...draft.chapters, { id: crypto.randomUUID(), title: "", variations: [] }],
                    })
                  }
                >
                  {tCourseAdmin(locale, "course.admin.addChapter")}
                </Button>
              ) : null}
              {draft.chapters.some((chapter) => chapter.variations.length > 0) ? (
                <Button
                  variant="ghost"
                  onClick={() => downloadTextFile(pgnFileName(draft.slug || draft.title), coursePgnText(draft))}
                >
                  {tCourseAdmin(locale, "course.admin.bulk.exportCourse")}
                </Button>
              ) : null}
              <TrashPanel trash={draft.trash ?? []} locale={locale} disabled={readOnly} onRestore={restoreFromTrash} />

              </>
            ) : null}
            {tab === "quality" ? (
              <QualityPanel key={draft.id} draft={draft} locale={locale} disabled={readOnly || saving || submitting} onApply={applyQualityChanges} />
            ) : null}
            {tab === "team" ? (
              editingExisting && isCourseId(draft.id) ? (
                <CourseTeamPanel key={draft.id} courseId={draft.id} locale={locale} />
              ) : (
                <p className="text-body text-studio-muted">{tCourseAdmin(locale, "course.admin.team.saveFirst")}</p>
              )
            ) : null}
            {tab === "preview" ? (
              previewCourse ? (
                <div
                  className="max-h-[70vh] overflow-auto rounded-xl border border-studio-border"
                  // The preview shows unsaved lessons that have no page yet: keep links inert.
                  onClickCapture={(event) => {
                    if ((event.target as HTMLElement).closest("a")) {
                      event.preventDefault();
                    }
                  }}
                >
                  <CourseView course={previewCourse} />
                </div>
              ) : (
                <p className="text-body text-studio-muted">{tCourseAdmin(locale, "course.admin.preview.needsTheme")}</p>
              )
            ) : null}
          </AdminTabPanel>

          <p className="text-caption text-studio-muted">{tCourseAdmin(locale, "course.admin.saveHint")}</p>
          {error ? (
            <p role="alert" className="text-body text-studio-warning-fg">{tCourseAdmin(locale, error.key, error.vars)}</p>
          ) : null}
          {draftListed ? (
            <p className="text-caption text-studio-muted">{tCourseAdmin(locale, STATUS_NOTICE_KEY[draft.status])}</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            {isAdmin ? (
              <>
                <Button type="submit" variant="primary" disabled={saving}>
                  {saving
                    ? tCourseAdmin(locale, "course.admin.saving")
                    : tCourseAdmin(locale, "course.admin.saveDraft")}
                </Button>
                {actions.publish ? (
                  <Button
                    variant="secondary"
                    disabled={saving}
                    onClick={() => {
                      if (validatedPayload().ok) {
                        setConfirmRelease("publish");
                      }
                    }}
                  >
                    {tCourseAdmin(locale, "course.admin.publish")}
                  </Button>
                ) : null}
              </>
            ) : (
              <>
                {actions.saveDraft ? (
                  <Button type="submit" variant="primary" disabled={saving || readOnly}>
                    {saving
                      ? tCourseAdmin(locale, "course.admin.saving")
                      : tCourseAdmin(locale, "course.admin.saveDraft")}
                  </Button>
                ) : null}
                {actions.submitForReview ? (
                  <Button variant="secondary" disabled={saving || submitting} onClick={() => {
                    if (validatedPayload().ok) setConfirmRelease("submit");
                  }}>
                    {submitting
                      ? tCourseAdmin(locale, "course.admin.submitting")
                      : tCourseAdmin(locale, "course.admin.submitReview")}
                  </Button>
                ) : null}
              </>
            )}
            {actions.unpublish ? (
              <Button variant="ghost" disabled={saving} onClick={() => void changeVisibility("unpublish")}>
                {tCourseAdmin(locale, "course.admin.unpublish")}
              </Button>
            ) : null}
            {isAdmin && draftListed && removal === "archive" ? (
              <Button variant="ghost" disabled={saving} onClick={() => void changeVisibility("archive")}>
                {tCourseAdmin(locale, "course.admin.archive")}
              </Button>
            ) : null}
            {isAdmin && draftListed && !usage ? (
              <Button variant="ghost" disabled>
                {tCourseAdmin(locale, "course.admin.removalLoading")}
              </Button>
            ) : null}
            {isAdmin && draftListed && usage && removal === null ? (
              <p className="text-caption text-studio-muted">{tCourseAdmin(locale, "course.admin.removalBlocked")}</p>
            ) : null}
            {isAdmin && draftListed && removal === "delete" ? (
              <Button variant="danger" disabled={saving} onClick={() => void removeCourse()}>
                {tCourseAdmin(locale, "course.admin.delete")}
              </Button>
            ) : null}
          </div>
        </form>
      </main>
      {confirmRelease ? (
        <Dialog
          title={tCourseAdmin(locale, confirmRelease === "publish" ? "course.admin.publishConfirm.title" : "course.admin.quality.submitTitle")}
          onClose={() => setConfirmRelease(null)}
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmRelease(null)}>
                {tCourseAdmin(locale, "course.admin.publishConfirm.cancel")}
              </Button>
              <Button
                variant="primary"
                disabled={blockers.length > 0}
                onClick={() => {
                  setConfirmRelease(null);
                  void (confirmRelease === "publish" ? publishNow() : submitForReview());
                }}
              >
                {tCourseAdmin(locale, confirmRelease === "publish" ? "course.admin.publish" : "course.admin.submitReview")}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            {confirmRelease === "publish" ? <p>{tCourseAdmin(locale, "course.admin.publishConfirm.body")}</p> : null}
            <section aria-label={tCourseAdmin(locale, "course.admin.quality.checklist")}>
              <h3 className="font-semibold">{tCourseAdmin(locale, "course.admin.quality.checklist")}</h3>
              <p>{tCourseAdmin(locale, checklistSummaryKey)}</p>
              {checklist.length ? (
                <ul className="mt-2 max-h-60 space-y-2 overflow-y-auto">
                  {checklist.map((line) => {
                    const lineBlockers = blockingByLine.get(line.lineId);
                    return (
                      <li key={JSON.stringify([line.chapterId, line.lineId])}>
                        <span className={lineBlockers ? "font-semibold text-studio-warning-fg" : "font-medium"}>{line.label}</span>
                        <ul className="list-disc pl-5">
                          {line.warnings.map((warning) => (
                            <li key={warning} className={lineBlockers?.includes(warning as "noStudent" | "duplicate") ? "font-semibold text-studio-warning-fg" : undefined}>
                              {tCourseAdmin(locale, `course.admin.quality.${warning}`)}
                            </li>
                          ))}
                        </ul>
                      </li>
                    );
                  })}
                </ul>
              ) : null}
              {courseWarnings.length ? (
                <ul className="mt-2 list-disc pl-5">
                  {courseWarnings.map((warning) => (
                    <li key={warning.kind === "duplicateChapterTitle" ? `${warning.kind}:${warning.title}` : warning.kind}>
                      {warning.kind === "duplicateChapterTitle"
                        ? tCourseAdmin(locale, "course.admin.quality.duplicateChapterTitle", { title: warning.title })
                        : tCourseAdmin(locale, "course.admin.quality.descriptionEqualsTitle")}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          </div>
        </Dialog>
      ) : null}
      {discardDialog}
    </div>
  );
}
