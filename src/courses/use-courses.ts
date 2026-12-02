"use client";

import { useEffect, useState } from "react";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { canAuthorCourses, isAdmin as isAdminRole } from "@/src/lib/auth/roles";
import { currentUserRole } from "./publish";
import { hydrateProgress, loadCourseMoves, loadProgress, progressSource } from "./store";
import type { CourseMoves } from "./move-store";
import type { VariationProgress } from "./types";

/**
 * Client progress only. The course library itself is fetched by the async
 * server components in `app/courses/**` and passed to the views via props —
 * this hook hydrates per-user progress (browser + account) and the publisher
 * flag once on mount. Freshness is split: `AdminView` calls `router.refresh()`
 * after publish/import so the server-rendered catalog re-hydrates for the
 * publisher, while catalog visitors rely on ISR. Course detail routes
 * read through the session so archived courses remain accessible.
 */
export function useCourseData() {
  const [progress, setProgress] = useState<Record<string, VariationProgress>>({});
  const [moveProgress, setMoveProgress] = useState<CourseMoves>({});
  const [admin, setAdmin] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [ready, setReady] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const [source, setSource] = useState<"account" | "browser">("browser");

  useEffect(() => {
    let cancel = false;
    void (async () => {
      const supabase = createBrowserSupabase();
      const user = supabase ? (await supabase.auth.getUser()).data.user : null;
      const [nextProgress, role] = await Promise.all([
        hydrateProgress(user?.id ?? null),
        user ? currentUserRole() : Promise.resolve(null),
      ]);
      if (cancel) {
        return;
      }
      setProgress(nextProgress);
      setMoveProgress(loadCourseMoves());
      setSignedIn(Boolean(user));
      setUserId(user?.id ?? null);
      setAdmin(canAuthorCourses(role));
      setIsAdmin(isAdminRole(role));
      setSource(progressSource());
      setReady(true);
    })();
    return () => {
      cancel = true;
    };
  }, []);

  function refreshProgress() {
    setProgress(loadProgress());
    setMoveProgress(loadCourseMoves());
  }

  return { progress, moveProgress, admin, isAdmin, ready, signedIn, userId, source, refreshProgress };
}
