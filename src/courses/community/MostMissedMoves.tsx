"use client";

import { useEffect, useMemo, useState } from "react";
import { formatSanForLocale } from "@/src/chess/move-notation";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { tCommunity } from "@/src/i18n/course-community-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import type { Course, CourseVariation } from "../types";
import { missedMoveLabels, visibleMissedMoves, type MissedMoveRow } from "./missed-moves";

/** SIG-1648: anonymous "Bxb1: 22 times" list; nothing renders until a move passes the 3-student threshold. */
export function MostMissedMoves({ course, variation, locale }: { course: Course; variation: CourseVariation; locale: SiteLocale }) {
  const [rows, setRows] = useState<MissedMoveRow[]>([]);
  useEffect(() => {
    let cancel = false;
    const supabase = createBrowserSupabase();
    if (!supabase) return;
    void supabase.rpc("course_missed_moves", { p_course_id: course.id, p_variation_id: variation.id }).then(({ data, error }) => {
      if (!cancel) setRows(error ? [] : (data ?? []).map((row) => ({ ...row, mistakes: Number(row.mistakes) })));
    });
    return () => {
      cancel = true;
    };
  }, [course.id, variation.id]);
  const moves = useMemo(
    () => visibleMissedMoves(rows, missedMoveLabels(variation.pgn, course.color)),
    [rows, variation.pgn, course.color],
  );
  if (moves.length === 0) return null;
  return (
    <section aria-labelledby="missed-moves-title" data-missed-moves className="space-y-1.5">
      <h2 id="missed-moves-title" className="text-body font-semibold text-studio-fg">{tCommunity(locale, "community.missed.title")}</h2>
      <ul className="space-y-0.5 text-body text-studio-fg">
        {moves.map((move) => (
          <li key={move.key}>
            {tCommunity(locale, move.mistakes === 1 ? "community.missed.one" : "community.missed.other", {
              san: formatSanForLocale(move.san, locale), count: formatInteger(locale, move.mistakes),
            })}
          </li>
        ))}
      </ul>
      <p className="text-caption text-studio-muted">{tCommunity(locale, "community.missed.note")}</p>
    </section>
  );
}
