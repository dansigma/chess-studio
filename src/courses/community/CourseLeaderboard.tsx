"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { tCommunity } from "@/src/i18n/course-community-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";
import type { CourseMoveData } from "../move-progress";
import {
  cleanNickname, coursePoints, LEADERBOARD_PERIODS, NICKNAME_MAX, type LeaderboardPeriod,
} from "./points";
import { joinLeaderboard, leaveLeaderboard, loadLeaderboard, loadMyNickname, type LeaderboardRow } from "./leaderboard";

/**
 * SIG-1648: opt-in leaderboard for a course or one chapter. Only students who
 * joined (with a nickname they chose) are ranked, and joining is never
 * automatic. Rankings come from a security-definer function; this component
 * never sees user ids.
 */
export function CourseLeaderboard({ courseId, chapterId, lineIds, userId, moveData, locale }: {
  courseId: string;
  chapterId: string;
  /** Lines of `chapterId`, to show the student's own chapter points. */
  lineIds: readonly string[];
  userId: string;
  moveData: CourseMoveData | undefined;
  locale: SiteLocale;
}) {
  const [scope, setScope] = useState<"course" | "chapter">("course");
  const [period, setPeriod] = useState<LeaderboardPeriod>("week");
  const [rows, setRows] = useState<LeaderboardRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [nickname, setNickname] = useState<string | null | undefined>(undefined);
  const [draft, setDraft] = useState("");
  const [saveFailed, setSaveFailed] = useState(false);

  const chapter = scope === "chapter" ? chapterId : null;
  useEffect(() => {
    let cancel = false;
    const supabase = createBrowserSupabase();
    if (!supabase) return;
    void Promise.all([loadLeaderboard(supabase, courseId, chapter, period), loadMyNickname(supabase)]).then(([next, mine]) => {
      if (cancel) return;
      setFailed(next === null);
      setRows(next);
      setNickname(mine);
    });
    return () => {
      cancel = true;
    };
  }, [courseId, chapter, period]);

  const own = useMemo(
    () => coursePoints(moveData, period, new Date(), scope === "chapter" ? lineIds : undefined),
    [moveData, period, scope, lineIds],
  );

  const reload = useCallback(async () => {
    const supabase = createBrowserSupabase();
    if (!supabase) return;
    setRows(await loadLeaderboard(supabase, courseId, chapter, period));
    setNickname(await loadMyNickname(supabase));
  }, [courseId, chapter, period]);

  async function save(action: "join" | "leave") {
    const supabase = createBrowserSupabase();
    const name = cleanNickname(draft);
    if (!supabase || (action === "join" && !name)) return;
    const ok = action === "join" ? await joinLeaderboard(supabase, userId, name!) : await leaveLeaderboard(supabase, userId);
    setSaveFailed(!ok);
    if (ok) {
      setDraft("");
      await reload();
    }
  }

  const tab = (active: boolean) =>
    `rounded-md px-2 py-1 text-caption ${active ? "bg-studio-accent-soft font-medium text-studio-fg" : "text-studio-muted hover:bg-studio-hover"}`;

  return (
    <section aria-labelledby="leaderboard-title" data-leaderboard className="space-y-2">
      <h3 id="leaderboard-title" className="text-body font-semibold text-studio-fg">{tCommunity(locale, "community.leaderboard.title")}</h3>
      <div className="flex flex-wrap gap-1" role="group">
        {(["course", "chapter"] as const).map((value) => (
          <button key={value} type="button" aria-pressed={scope === value} className={tab(scope === value)} onClick={() => setScope(value)}>
            {tCommunity(locale, `community.leaderboard.scope.${value}`)}
          </button>
        ))}
        <span className="mx-1 w-px bg-studio-border" aria-hidden />
        {LEADERBOARD_PERIODS.map((value) => (
          <button key={value} type="button" aria-pressed={period === value} className={tab(period === value)} onClick={() => setPeriod(value)}>
            {tCommunity(locale, `community.leaderboard.period.${value}`)}
          </button>
        ))}
      </div>
      <p className="text-caption text-studio-muted">{tCommunity(locale, "community.leaderboard.yourPoints", { count: formatInteger(locale, own) })}</p>
      {failed ? <p role="alert" className="text-caption text-studio-warning-fg">{tCommunity(locale, "community.leaderboard.error")}</p> : null}
      {rows && rows.length === 0 && !failed ? (
        <p className="text-caption text-studio-muted">{tCommunity(locale, "community.leaderboard.empty")}</p>
      ) : null}
      <ol className="space-y-0.5 text-body">
        {(rows ?? []).map((row) => (
          <li key={`${row.place}-${row.nickname}`} className={`flex gap-2 ${row.mine ? "font-semibold text-studio-fg" : "text-studio-fg"}`}>
            <span className="w-6 tabular-nums text-studio-muted">{row.place}</span>
            <span className="min-w-0 flex-1 truncate">
              {row.nickname}{row.mine ? ` (${tCommunity(locale, "community.leaderboard.you")})` : ""}
            </span>
            <span className="tabular-nums">{tCommunity(locale, "community.leaderboard.points", { count: formatInteger(locale, row.points) })}</span>
          </li>
        ))}
      </ol>
      <p className="text-caption text-studio-muted">{tCommunity(locale, "community.leaderboard.rule")}</p>
      {nickname === undefined ? null : nickname ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-caption text-studio-muted">{tCommunity(locale, "community.leaderboard.joinedAs", { nickname })}</span>
          <Button size="sm" onClick={() => void save("leave")}>{tCommunity(locale, "community.leaderboard.leave")}</Button>
        </div>
      ) : (
        <form className="space-y-1.5" onSubmit={(event) => { event.preventDefault(); void save("join"); }}>
          <p className="text-caption text-studio-muted">{tCommunity(locale, "community.leaderboard.joinHelp")}</p>
          <div className="flex gap-2">
            <input
              aria-label={tCommunity(locale, "community.leaderboard.nickname")}
              placeholder={tCommunity(locale, "community.leaderboard.nickname")}
              value={draft}
              maxLength={NICKNAME_MAX}
              onChange={(event) => setDraft(event.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-studio-border bg-studio-bg px-3 py-1.5 text-body text-studio-fg"
            />
            <Button type="submit" variant="primary" size="sm" disabled={!cleanNickname(draft)}>{tCommunity(locale, "community.leaderboard.join")}</Button>
          </div>
        </form>
      )}
      {saveFailed ? <p role="alert" className="text-caption text-studio-warning-fg">{tCommunity(locale, "community.leaderboard.saveError")}</p> : null}
    </section>
  );
}
