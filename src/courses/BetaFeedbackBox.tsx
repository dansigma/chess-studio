"use client";

import { useEffect, useState } from "react";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { Button } from "@/src/studio/ui/Button";
import { fetchOwnBetaFeedback, fetchOwnMemberRole } from "./beta";
import { MAX_BETA_FEEDBACK_CHARS } from "./team";
import { saveBetaFeedbackAction } from "./team-actions";

/**
 * SIG-1653: the closed-beta banner and the tester's single feedback note on
 * the course page. Renders nothing unless the signed-in user is a beta tester
 * of this course (their own membership row is the only one RLS lets them read).
 */
export function BetaFeedbackBox({ courseId, locale }: { courseId: string; locale: SiteLocale }) {
  const [isTester, setIsTester] = useState(false);
  const [body, setBody] = useState("");
  const [state, setState] = useState<"idle" | "saving" | "saved" | "error">("idle");

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const supabase = createBrowserSupabase();
      if (!supabase) return;
      const { data } = await supabase.auth.getUser();
      if (!data.user || cancelled) return;
      if ((await fetchOwnMemberRole(supabase, courseId, data.user.id)) !== "beta") return;
      const existing = await fetchOwnBetaFeedback(supabase, courseId, data.user.id);
      if (cancelled) return;
      setBody(existing);
      setIsTester(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [courseId]);

  if (!isTester) return null;

  async function save() {
    setState("saving");
    const result = await saveBetaFeedbackAction(courseId, body);
    setState(result.ok ? "saved" : "error");
  }

  return (
    <section aria-labelledby="beta-feedback-heading" className="mx-auto mt-8 max-w-3xl px-6 pb-10">
      <p className="rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-caption text-studio-muted">
        {tCourse(locale, "course.beta.banner")}
      </p>
      <h2 id="beta-feedback-heading" className="mt-4 text-lg font-semibold text-studio-fg">
        {tCourse(locale, "course.beta.feedback.heading")}
      </h2>
      <p className="mt-1 text-caption text-studio-muted">{tCourse(locale, "course.beta.feedback.hint")}</p>
      <label className="mt-3 block text-caption text-studio-muted">
        {tCourse(locale, "course.beta.feedback.label")}
        <textarea
          value={body}
          rows={6}
          maxLength={MAX_BETA_FEEDBACK_CHARS}
          onChange={(event) => {
            setBody(event.target.value);
            setState("idle");
          }}
          className="mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
        />
      </label>
      <div className="mt-2 flex items-center gap-3">
        <Button variant="primary" disabled={state === "saving" || !body.trim()} onClick={() => void save()}>
          {tCourse(locale, "course.beta.feedback.save")}
        </Button>
        {state === "saved" ? <p role="status" className="text-caption text-studio-fg">{tCourse(locale, "course.beta.feedback.saved")}</p> : null}
        {state === "error" ? <p role="alert" className="text-caption text-studio-warning-fg">{tCourse(locale, "course.beta.feedback.error")}</p> : null}
      </div>
    </section>
  );
}
