"use client";

import { DEFAULT_CATALOG_FIELDS } from "./catalog-fields";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { tCourseAdmin, type CourseAdminMessage } from "@/src/i18n/course-admin-strings";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { findPublishedConflict, isCourseId, isCourseTheme } from "./catalog";
import { currentUserRole, listAdminCourses, saveCourseDraft } from "./publish";
import {
  clearLocalCustomCourses,
  fetchAuthorCourses,
  readLocalCustomCourses,
  removeLocalCustomDraft,
} from "./store";
import type { Role } from "@/src/lib/auth/roles";
import type { Course } from "./types";

/**
 * Publisher session for the course admin: whether the account may author,
 * the role-scoped course list (admin: everything, coach: own courses), and
 * the browser-local drafts with their import/discard flows. Failures are
 * `CourseAdminMessage` keys resolved to the site locale at render, since
 * server actions never know the locale.
 */
export function useAdminSession() {
  const router = useRouter();
  const locale = usePreferencesStore((state) => state.locale);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [loadingCourses, setLoadingCourses] = useState(true);
  const [courses, setCourses] = useState<Course[]>([]);
  const [courseDetails, setCourseDetails] = useState<Record<string, {
    updatedAt?: string;
    students: number;
    purchases: number;
  } | undefined>>({});
  const [localDrafts, setLocalDrafts] = useState<Course[]>([]);
  const [error, setError] = useState<CourseAdminMessage | null>(null);
  const [importingId, setImportingId] = useState<string | null>(null);

  useEffect(() => {
    let cancel = false;
    void (async () => {
      if (
        process.env.NODE_ENV === "development" &&
        new URLSearchParams(window.location.search).has("previewDrafts")
      ) {
        setAllowed(true);
        setRole("admin");
        setLoadingCourses(false);
        setCourses([
          {
            id: "11111111-1111-4111-8111-111111111111",
            slug: "preview-live",
            title: "Preview live course",
            summary: "",
            theme: "openings",
            color: "white",
            chapters: [],
            status: "published",
            accessTier: "free",
            priceCents: null,
            ...DEFAULT_CATALOG_FIELDS,
          },
        ]);
        setLocalDrafts([
          {
            id: "11111111-1111-4111-8111-111111111111",
            slug: "preview-draft-replace",
            title: "Preview draft — replaces",
            summary: "",
            theme: "openings",
            color: "black",
            chapters: [
              { id: "c-1", title: "One", variations: [] },
              { id: "c-2", title: "Two", variations: [] },
            ],
            status: "draft",
            accessTier: "free",
            priceCents: null,
            ...DEFAULT_CATALOG_FIELDS,
          },
          {
            id: "22222222-2222-4222-8222-222222222222",
            slug: "preview-draft-new",
            title: "Preview draft — new",
            summary: "",
            theme: "strategy",
            color: "white",
            chapters: [{ id: "c-3", title: "Only", variations: [] }],
            status: "draft",
            accessTier: "free",
            priceCents: null,
            ...DEFAULT_CATALOG_FIELDS,
          },
        ]);
        return;
      }
      // SIG-1114: gate on authoring (admin + coach), not publishing.
      const userRole = await currentUserRole();
      if (cancel) {
        return;
      }
      if (userRole !== "admin" && userRole !== "coach") {
        setAllowed(false);
        return;
      }
      setAllowed(true);
      setRole(userRole);
      if (userRole === "coach") {
        // SIG-1114: the signed-in id scopes the own-courses query. Read it
        // from the browser session (no RLS-safe server read for this).
        const { createBrowserSupabase } = await import("@/src/lib/supabase/client");
        const browser = createBrowserSupabase();
        const { data } = browser ? await browser.auth.getUser() : { data: { user: null } };
        const coachId = data.user?.id ?? null;
        if (cancel) {
          return;
        }
        if (!coachId) {
          setAllowed(false);
          return;
        }
        const own = await fetchAuthorCourses({ userId: coachId, role: userRole });
        if (cancel) {
          return;
        }
        if (own.error) {
          setError({ key: "course.admin.error.loadFailed" });
          setCourses(own.courses);
          return;
        }
        setCourses(own.courses);
        setLocalDrafts(readLocalCustomCourses());
        return;
      }
      const result = await listAdminCourses();
      if (cancel) {
        return;
      }
      setLoadingCourses(false);
      if (!result.ok) {
        setError({ key: "course.admin.error.loadFailed" });
        return;
      }
      setCourses(result.courses.map(({ course }) => course));
      setCourseDetails(Object.fromEntries(result.courses.map(({ course, ...details }) => [course.id, details])));
      setLocalDrafts(readLocalCustomCourses());
    })().finally(() => {
      // Every early return (not author, no coach id, fetch error) must end loading.
      setLoadingCourses(false);
    });
    return () => {
      cancel = true;
    };
  }, []);

  function markCourseUpdated(id: string) {
    setCourseDetails((current) => ({
      ...current,
      [id]: { students: 0, purchases: 0, ...current[id], updatedAt: new Date().toISOString() },
    }));
  }

  /** Imports a browser-local draft; resolves to the saved course, or null when it was not imported. */
  async function importLocalDraft(course: Course): Promise<Course | null> {
    const conflict = findPublishedConflict(course.id, courses);
    if (
      conflict &&
      !window.confirm(tCourseAdmin(locale, "course.admin.confirm.replaceDraft", { title: conflict.title }))
    ) {
      return null;
    }
    setImportingId(course.id);
    try {
      // SIG-1114 / SIG-1369: everyone imports through the draft gate. For an
      // admin it keeps the status of an existing course and creates a new one
      // as a draft, so importing never publishes; Publicar stays explicit.
      const payload = {
        ...course,
        id: isCourseId(course.id) ? course.id : crypto.randomUUID(),
        theme: isCourseTheme(course.theme) ? course.theme : "openings",
      };
      const result = await saveCourseDraft(payload);
      if (!result.ok) {
        setError(result.error);
        return null;
      }
      markCourseUpdated(result.course.id);
      setCourses((current) => [result.course, ...current.filter((item) => item.id !== result.course.id)]);
      setLocalDrafts((current) => current.filter((item) => item.id !== course.id));
      if (!removeLocalCustomDraft(course.id)) {
        setError({ key: "course.admin.error.staleCopy" });
      } else {
        setError(null);
      }
      router.refresh();
      return result.course;
    } finally {
      setImportingId(null);
    }
  }

  function discardLocalDrafts() {
    if (!window.confirm(tCourseAdmin(locale, "course.admin.confirm.discardDrafts"))) {
      return;
    }
    clearLocalCustomCourses();
    setLocalDrafts([]);
  }

  return {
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
    loadingCourses,
    courseDetails,
    setCourseDetails,
    markCourseUpdated,
  };
}
