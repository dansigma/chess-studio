"use client";

import { useCallback, useEffect, useState } from "react";
import { tCourseAdmin, type CourseAdminMessage } from "@/src/i18n/course-admin-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";
import { collapseActivity, type CourseMemberRole, type CourseTeam } from "./team";
import { addCourseMemberAction, getCourseTeamAction, removeCourseMemberAction, setBetaKeepAccessAction } from "./team-actions";
import { describeActivity } from "./team-text";

const INPUT_CLASS = "mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg";

function MemberSection({
  role,
  team,
  locale,
  busy,
  onAdd,
  onRemove,
}: {
  role: CourseMemberRole;
  team: CourseTeam;
  locale: SiteLocale;
  busy: boolean;
  onAdd: (email: string, role: CourseMemberRole) => Promise<boolean>;
  onRemove: (userId: string) => void;
}) {
  const [email, setEmail] = useState("");
  const members = team.members.filter((member) => member.role === role);
  const heading = role === "coauthor" ? "course.admin.team.coauthors" : "course.admin.team.beta";
  const hint = role === "coauthor" ? "course.admin.team.coauthorsHint" : "course.admin.team.betaHint";
  async function add() {
    if (!email.trim() || busy) return;
    if (await onAdd(email, role)) setEmail("");
  }
  return (
    <section aria-label={tCourseAdmin(locale, heading)} className="space-y-2 rounded-xl border border-studio-border bg-studio-bg p-4">
      <h3 className="text-body font-semibold text-studio-fg">{tCourseAdmin(locale, heading)}</h3>
      <p className="text-caption text-studio-muted">{tCourseAdmin(locale, hint)}</p>
      {members.length === 0 ? (
        <p className="text-caption text-studio-faint">{tCourseAdmin(locale, "course.admin.team.none")}</p>
      ) : (
        <ul className="space-y-1">
          {members.map((member) => (
            <li key={member.userId} className="flex items-center gap-2 text-body text-studio-fg">
              <span className="min-w-0 flex-1 truncate">{member.email}</span>
              {team.canManage ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  aria-label={tCourseAdmin(locale, "course.admin.team.removeLabel", { email: member.email })}
                  onClick={() => onRemove(member.userId)}
                >
                  {tCourseAdmin(locale, "course.admin.team.remove")}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {team.canManage ? (
        <div className="flex flex-wrap items-end gap-2">
          <label className="block min-w-48 flex-1 text-caption text-studio-muted">
            {tCourseAdmin(locale, "course.admin.team.emailLabel")}
            <input
              type="email"
              value={email}
              maxLength={254}
              onChange={(event) => setEmail(event.target.value)}
              // Inside the editor's form: Enter adds the person instead of saving the course.
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void add();
                }
              }}
              className={INPUT_CLASS}
            />
          </label>
          <Button disabled={busy || !email.trim()} onClick={() => void add()}>
            {tCourseAdmin(locale, role === "coauthor" ? "course.admin.team.addCoauthor" : "course.admin.team.addBeta")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/**
 * SIG-1653: the editor's Team tab. Owner/admin add and remove co-authors and
 * beta testers and choose whether beta access outlives publication;
 * co-authors see the beta feedback and the activity log read-only.
 */
export function CourseTeamPanel({ courseId, locale }: { courseId: string; locale: SiteLocale }) {
  const [team, setTeam] = useState<CourseTeam | null>(null);
  const [error, setError] = useState<CourseAdminMessage | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const result = await getCourseTeamAction(courseId);
    if (result.ok) {
      setTeam(result.team);
      setError(null);
    } else {
      setError(result.error);
    }
  }, [courseId]);

  useEffect(() => {
    // Initial fetch for the tab; setState runs after the action resolves.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  async function run(action: () => Promise<{ ok: true } | { ok: false; error: CourseAdminMessage }>): Promise<boolean> {
    setBusy(true);
    try {
      const result = await action();
      if (!result.ok) {
        setError(result.error);
        return false;
      }
      await load();
      return true;
    } finally {
      setBusy(false);
    }
  }

  if (!team) {
    return error ? (
      <p role="alert" className="text-body text-studio-warning-fg">{tCourseAdmin(locale, error.key, error.vars)}</p>
    ) : (
      <p role="status" className="text-body text-studio-muted">{tCourseAdmin(locale, "course.admin.team.loading")}</p>
    );
  }
  const activity = collapseActivity(team.activity);
  return (
    <div className="space-y-4">
      {!team.canManage ? <p className="text-caption text-studio-muted">{tCourseAdmin(locale, "course.admin.team.readOnly")}</p> : null}
      {error ? (
        <p role="alert" className="text-body text-studio-warning-fg">{tCourseAdmin(locale, error.key, error.vars)}</p>
      ) : null}
      {team.canManage ? (
        <>
          <MemberSection
            role="coauthor"
            team={team}
            locale={locale}
            busy={busy}
            onAdd={(email, role) => run(() => addCourseMemberAction(courseId, email, role))}
            onRemove={(userId) => void run(() => removeCourseMemberAction(courseId, userId))}
          />
          <MemberSection
            role="beta"
            team={team}
            locale={locale}
            busy={busy}
            onAdd={(email, role) => run(() => addCourseMemberAction(courseId, email, role))}
            onRemove={(userId) => void run(() => removeCourseMemberAction(courseId, userId))}
          />
          <label className="flex items-start gap-2 text-body text-studio-fg">
            <input
              type="checkbox"
              className="mt-1"
              checked={team.keepBetaAccess}
              disabled={busy}
              onChange={(event) => void run(() => setBetaKeepAccessAction(courseId, event.target.checked))}
            />
            <span>
              {tCourseAdmin(locale, "course.admin.team.keepBeta")}
              <span className="block text-caption text-studio-muted">{tCourseAdmin(locale, "course.admin.team.keepBetaHint")}</span>
            </span>
          </label>
        </>
      ) : null}
      <section aria-label={tCourseAdmin(locale, "course.admin.team.feedback")} className="space-y-2 rounded-xl border border-studio-border bg-studio-bg p-4">
        <h3 className="text-body font-semibold text-studio-fg">{tCourseAdmin(locale, "course.admin.team.feedback")}</h3>
        {team.feedback.length === 0 ? (
          <p className="text-caption text-studio-faint">{tCourseAdmin(locale, "course.admin.team.feedbackNone")}</p>
        ) : (
          <ul className="space-y-3">
            {team.feedback.map((entry) => (
              <li key={entry.userId}>
                <p className="text-caption text-studio-muted">
                  {entry.email} · {new Date(entry.updatedAt).toLocaleString(locale)}
                </p>
                <p className="whitespace-pre-wrap text-body text-studio-fg">{entry.body}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-label={tCourseAdmin(locale, "course.admin.team.activity")} className="space-y-2 rounded-xl border border-studio-border bg-studio-bg p-4">
        <h3 className="text-body font-semibold text-studio-fg">{tCourseAdmin(locale, "course.admin.team.activity")}</h3>
        {activity.length === 0 ? (
          <p className="text-caption text-studio-faint">{tCourseAdmin(locale, "course.admin.team.activityNone")}</p>
        ) : (
          <ul className="max-h-80 space-y-1 overflow-y-auto">
            {activity.map((entry) => (
              <li key={entry.id} className="text-body text-studio-fg">
                {describeActivity(locale, entry)}
                <span className="ml-2 text-caption text-studio-muted">{new Date(entry.createdAt).toLocaleString(locale)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
