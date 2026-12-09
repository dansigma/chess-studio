"use client";

import { useMemo, useState } from "react";
import { Plus, X } from "lucide-react";
import { formatInteger } from "@/src/i18n/format";
import { tLibrary } from "@/src/i18n/library-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { tReport } from "@/src/i18n/player-report-strings";
import { tPanels } from "@/src/i18n/studio-panel-strings";
import { DEFAULT_OVERVIEW_FILTERS } from "@/src/lib/my-games/overview-filters";
import { bookmarkKey } from "@/src/lib/player-bookmarks";
import type { PlayerReport, ReportColor } from "@/src/lib/player-reports";
import type { PlayerHit } from "@/src/lib/player-types";
import { DOSSIER_GAME_LIMITS } from "@/src/lib/players/dossier-download";
import { loadJoinedAccounts, MAX_JOINED_ACCOUNTS, PRESENCIAL_TIME_CLASS, saveJoinedAccounts } from "@/src/lib/players/joined-players";
import { oppositeSide } from "@/src/lib/prep/repertoire-coverage";
import type { PlayerReport as ReportData } from "@/src/lib/prep/player-report";
import { MyStatsFilterBar } from "../../MyStatsOverviewHeader";
import { Button, IconButton } from "../../ui/Button";
import { ColorLabel } from "../../ui/ColorSwatch";
import { DossierAccountPicker } from "../dossier/DossierAccountPicker";
import { usePlayerReportsStore } from "../player-reports-store";
import { gameCount, percent, sampleText, useReportData, yearRange } from "./report-data";

const GAME_LIMIT = DOSSIER_GAME_LIMITS[0];
const SPEEDS = ["bullet", "blitz", "rapid", "classical", "correspondence", PRESENCIAL_TIME_CLASS] as const;

export function NewPlayerReport({ player, initialColor, locale, onCreated }: {
  player: PlayerHit;
  initialColor?: ReportColor;
  locale: SiteLocale;
  onCreated: (report: PlayerReport, data: ReportData) => void;
}) {
  const [accounts, setAccounts] = useState(() => {
    const { primary, joined } = loadJoinedAccounts(player);
    return [primary, ...joined];
  });
  const [adding, setAdding] = useState(false);
  const [myColor, setMyColor] = useState(initialColor);
  const [filters, setFilters] = useState(DEFAULT_OVERVIEW_FILTERS);
  const [retry, setRetry] = useState(0);
  const [createError, setCreateError] = useState(false);
  const whiteParams = useMemo(() => ({
    accounts, gameLimit: GAME_LIMIT, opponentColor: "white" as const, filters: { ...filters, color: "white" as const },
  }), [accounts, filters]);
  const blackParams = useMemo(() => ({
    accounts, gameLimit: GAME_LIMIT, opponentColor: "black" as const, filters: { ...filters, color: "black" as const },
  }), [accounts, filters]);
  const white = useReportData(whiteParams, retry);
  const black = useReportData(blackParams, retry);
  const selected = myColor === "white" ? black : white;
  // SIG-1755: explain the sample behind the colour cards — how many games
  // were actually analysed, over which period — instead of leaving the
  // per-colour counts to look like the player's whole history.
  const combined = (() => {
    if (!white.data || !black.data) return null;
    const summaries = [white.data.summary, black.data.summary];
    const years = summaries.flatMap((summary) => [summary.firstYear, summary.lastYear])
      .filter((year): year is number => year !== null);
    return {
      games: summaries[0].games + summaries[1].games,
      firstYear: years.length > 0 ? Math.min(...years) : null,
      lastYear: years.length > 0 ? Math.max(...years) : null,
    };
  })();

  function changeAccounts(next: PlayerHit[]) {
    setAccounts(next);
    saveJoinedAccounts(next[0], next.slice(1));
  }

  function generate() {
    if (!myColor || !selected.data) return;
    const report = usePlayerReportsStore.getState().create({
      accounts, filters: { ...filters, color: oppositeSide(myColor) }, myColor, locale, gameLimit: GAME_LIMIT,
    });
    if (report) onCreated(report, selected.data);
    else setCreateError(true);
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{accounts[0].displayName}</h3>
        {accounts.map((account, index) => (
          <span key={account.id} className="inline-flex items-center gap-1 rounded bg-studio-hover px-2 py-1 text-caption text-studio-muted">
            {tLibrary(locale, `library.dossier.source.${account.source}`)} · {account.username}
            {index > 0 && (
              <IconButton size="sm" label={tReport(locale, "removeAccount", { account: account.username })}
                onClick={() => changeAccounts(accounts.filter((item) => item !== account))}>
                <X size={12} />
              </IconButton>
            )}
          </span>
        ))}
        {!adding && accounts.length < MAX_JOINED_ACCOUNTS && (
          <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
            <Plus size={14} />{tLibrary(locale, "library.dossier.addAccount")}
          </Button>
        )}
      </div>
      {adding && <DossierAccountPicker joinedIds={new Set(accounts.map((account) => account.id))}
        onSelect={(account) => {
          if (!accounts.some((item) => bookmarkKey(item) === bookmarkKey(account))) changeAccounts([...accounts, account]);
        }} onClose={() => setAdding(false)} />}
      <div className="grid gap-2 sm:grid-cols-2">
        {(["white", "black"] as const).map((color) => {
          const preview = color === "white" ? black : white;
          const stats = preview.data?.summary;
          return (
            <button type="button" key={color} aria-pressed={myColor === color} onClick={() => setMyColor(color)}
              className={`grid content-start gap-1 rounded-lg border p-4 text-left ${myColor === color ? "border-studio-accent bg-studio-accent-soft" : "border-studio-border-subtle hover:bg-studio-hover"}`}>
              <ColorLabel
                tone={color}
                size="md"
                className="gap-2 text-base font-semibold"
                label={tReport(locale, color === "white" ? "chooseWhite" : "chooseBlack")}
              />
              {stats ? (
                <>
                  <span className="text-dense text-studio-muted">
                    {tReport(locale, color === "white" ? "gamesAsBlack" : "gamesAsWhite", { games: gameCount(locale, stats.games) })} · {yearRange(stats.firstYear, stats.lastYear)}
                  </span>
                  <span className="text-caption text-studio-muted">
                    {tReport(locale, "colorMetrics", {
                      score: stats.games ? percent(locale, stats.scorePct) : "–",
                      rating: stats.performanceRating === null ? "–" : formatInteger(locale, stats.performanceRating),
                    })}
                  </span>
                </>
              ) : (
                <span className="text-caption text-studio-muted">
                  {tReport(locale, preview.failed ? "loadError" : "loading")}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {combined && combined.games > 0 && (
        // Both previews load the same accounts with the same limit and
        // databases, so they agree on the sample cap.
        <p className="text-caption text-studio-muted">{sampleText(locale, combined, white.sampleLimit)}</p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <MyStatsFilterBar hideColor locale={locale} filters={filters} onChange={setFilters}
          timeClasses={SPEEDS} timeClassLabel={(speed) => {
            if (speed === PRESENCIAL_TIME_CLASS) return tLibrary(locale, "library.dossier.timeClass.presencial");
            if (speed === "correspondence") return tReport(locale, "correspondence");
            return tPanels(locale, `explorer.filter.${speed as "bullet" | "blitz" | "rapid" | "classical"}`);
          }} />
        <div className="flex flex-wrap items-center gap-2">
          {(white.failed || black.failed) && <Button size="sm" onClick={() => setRetry(retry + 1)}>{tReport(locale, "retry")}</Button>}
          <Button size="sm" variant="primary" disabled={!myColor || !selected.data} onClick={generate}>{tReport(locale, "generate")}</Button>
        </div>
      </div>
      {createError && <p role="alert" className="text-studio-danger">{tReport(locale, "createError")}</p>}
    </div>
  );
}
