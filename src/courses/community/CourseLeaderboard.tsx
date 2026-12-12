"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { tCommunity } from "@/src/i18n/course-community-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";
import { Segmented } from "@/src/studio/ui/Controls";
import type { CourseMoveData } from "../move-progress";
import {
  coursePoints, LEADERBOARD_PERIODS, type LeaderboardPeriod,
} from "./points";
import {
  joinLeaderboard, leaveLeaderboard, loadLeaderboard, loadMyLeaderboardState,
  type LeaderboardRow, type MyLeaderboardState,
} from "./leaderboard";
import {
  cleanPublicDisplayName, loadPublicProfile, PUBLIC_DISPLAY_NAME_MAX, savePublicProfile,
} from "./public-profile";

/**
 * SIG-1648: opt-in leaderboard for a course or one chapter. Only students who
 * joined (with a nickname they chose) are ranked, and joining is never
 * automatic. Rankings come from a security-definer function; this component
 * never sees user ids.
 */
export function CourseLeaderboard({ courseId, chapterId = null, lineIds = [], userId, moveData, locale, fixedScope }: {
  courseId: string;
  chapterId?: string | null;
  /** Lines of `chapterId`, to show the student's own chapter points. */
  lineIds?: readonly string[];
  userId: string;
  moveData: CourseMoveData | undefined;
  locale: SiteLocale;
  /**
   * SIG-1789: the course page rail locks the board to the whole course —
   * no scope toggle, and the lesson page keeps the course/chapter choice.
   */
  fixedScope?: "course";
}) {
  const [scope, setScope] = useState<"course" | "chapter">("course");
  const effectiveScope = fixedScope ?? scope;
  const [period, setPeriod] = useState<LeaderboardPeriod>("week");
  const [rows, setRows] = useState<LeaderboardRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [myState, setMyState] = useState<MyLeaderboardState | undefined>(undefined);
  const [draft, setDraft] = useState("");
  const [saveError, setSaveError] = useState<"rejected" | "error" | null>(null);

  const chapter = effectiveScope === "chapter" ? chapterId : null;
  useEffect(() => {
    let cancel = false;
    const supabase = createBrowserSupabase();
    if (!supabase) return;
    void Promise.all([loadLeaderboard(supabase, courseId, chapter, period), loadMyLeaderboardState(supabase)]).then(([next, mine]) => {
      if (cancel) return;
      setFailed(next === null);
      setRows(next);
      setMyState(mine);
      if (mine && !mine.joined && !mine.displayName) {
        void loadPublicProfile().then((profile) => {
          if (!cancel && profile?.suggestion) {
            setDraft((prev) => (prev ? prev : profile.suggestion));
          }
        });
      }
    });
    return () => {
      cancel = true;
    };
  }, [courseId, chapter, period]);

  const own = useMemo(
    () => coursePoints(moveData, period, new Date(), effectiveScope === "chapter" ? lineIds : undefined),
    [moveData, period, effectiveScope, lineIds],
  );

  const reload = useCallback(async () => {
    const supabase = createBrowserSupabase();
    if (!supabase) return;
    setRows(await loadLeaderboard(supabase, courseId, chapter, period));
    setMyState(await loadMyLeaderboardState(supabase));
  }, [courseId, chapter, period]);

  async function save(action: "join" | "leave") {
    const supabase = createBrowserSupabase();
    if (!supabase || !myState) return;
    setSaveError(null);

    if (action === "leave") {
      const ok = await leaveLeaderboard(supabase, userId);
      setSaveError(ok ? null : "error");
      if (ok) await reload();
      return;
    }

    if (!myState.displayName) {
      const name = cleanPublicDisplayName(draft);
      if (!name) return;
      const saved = await savePublicProfile(name);
      if (!saved.ok) {
        setSaveError(saved.reason === "rejected" ? "rejected" : "error");
        return;
      }
    }

    const ok = await joinLeaderboard(supabase, userId);
    setSaveError(ok ? null : "error");
    if (ok) {
      setDraft("");
      await reload();
    }
  }

  return (
    <section aria-labelledby="leaderboard-title" data-leaderboard className="space-y-2">
      <h2 id="leaderboard-title" className="text-body font-semibold text-studio-fg">{tCommunity(locale, "community.leaderboard.title")}</h2>
      <div className="flex flex-wrap items-center gap-2">
        {fixedScope ? null : (
          <>
            <Segmented
              compact
              ariaLabel={tCommunity(locale, "community.leaderboard.scope.label")}
              value={scope}
              options={(["course", "chapter"] as const).map((value) => ({
                value,
                label: tCommunity(locale, `community.leaderboard.scope.${value}`),
              }))}
              onChange={setScope}
            />
            <span className="h-5 w-px bg-studio-border" aria-hidden />
          </>
        )}
        <Segmented
          compact
          ariaLabel={tCommunity(locale, "community.leaderboard.period.label")}
          value={period}
          options={LEADERBOARD_PERIODS.map((value) => ({
            value,
            label: tCommunity(locale, `community.leaderboard.period.${value}`),
          }))}
          onChange={setPeriod}
        />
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
      {myState === undefined ? null : myState.joined ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-caption text-studio-muted">
            {tCommunity(locale, "community.leaderboard.joinedAs", { nickname: myState.displayName ?? "" })}
          </span>
          <Button size="sm" onClick={() => void save("leave")}>{tCommunity(locale, "community.leaderboard.leave")}</Button>
        </div>
      ) : myState.displayName ? (
        <div className="space-y-1.5">
          <p className="text-caption text-studio-muted">{tCommunity(locale, "community.leaderboard.joinHelp")}</p>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-caption text-studio-muted">
              {tCommunity(locale, "community.leaderboard.joinedAs", { nickname: myState.displayName })}
            </span>
            <Button type="button" variant="primary" size="sm" onClick={() => void save("join")}>
              {tCommunity(locale, "community.leaderboard.join")}
            </Button>
          </div>
        </div>
      ) : (
        <form className="space-y-1.5" onSubmit={(event) => { event.preventDefault(); void save("join"); }}>
          <p className="text-caption text-studio-muted">{tCommunity(locale, "community.leaderboard.joinHelp")}</p>
          <div className="flex gap-2">
            <input
              aria-label={tCommunity(locale, "community.leaderboard.nickname")}
              placeholder={tCommunity(locale, "community.leaderboard.nickname")}
              value={draft}
              maxLength={PUBLIC_DISPLAY_NAME_MAX}
              onChange={(event) => {
                setDraft(event.target.value);
                setSaveError(null);
              }}
              className="min-w-0 flex-1 rounded-lg border border-studio-border bg-studio-bg px-3 py-1.5 text-body text-studio-fg"
            />
            <Button type="submit" variant="primary" size="sm" disabled={!cleanPublicDisplayName(draft)}>{tCommunity(locale, "community.leaderboard.join")}</Button>
          </div>
        </form>
      )}
      {saveError ? (
        <p role="alert" className="text-caption text-studio-warning-fg">
          {tCommunity(locale, saveError === "rejected" ? "community.comments.nameRejected" : "community.leaderboard.saveError")}
        </p>
      ) : null}
    </section>
  );
}
