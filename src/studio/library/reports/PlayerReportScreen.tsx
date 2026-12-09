"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { tReport } from "@/src/i18n/player-report-strings";
import { indexCatalogOpenings, resolveSanLineOpening } from "@/src/lib/line-opening";
import { loadCatalog } from "@/src/lib/openings-catalog";
import { localizeOpeningName } from "@/src/lib/opening-names";
import type { PlayerReport } from "@/src/lib/player-reports";
import type { PlayerReport as ReportData, PlayerReportLine } from "@/src/lib/prep/player-report";
import { openPreparationLayout } from "../../open-preparation-layout";
import { Button } from "../../ui/Button";
import { usePlayerReportsStore } from "../player-reports-store";
import { gameCount, percent, reportParams, reportSampleLimit, sampleText, useReportData, yearRange } from "./report-data";
import { ReportTitle } from "./ReportTitle";

const CELL = "whitespace-nowrap border-b border-studio-border-subtle px-2 py-1.5";

function Delta({ value, locale }: { value: number | null; locale: SiteLocale }) {
  const formatted = value === null ? "–" : new Intl.NumberFormat(locale, {
    style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 0,
  }).format(value / 100);
  return (
    <span className={value && value > 0 ? "font-semibold text-studio-success" : value && value < 0 ? "font-semibold text-studio-danger" : ""}>
      {formatted}
    </span>
  );
}

function LineCard({ kind, lines, locale, open, openingIndex }: {
  kind: "best" | "worst";
  lines: PlayerReportLine[];
  locale: SiteLocale;
  open: (path: string[]) => void;
  openingIndex?: ReturnType<typeof indexCatalogOpenings>;
}) {
  return (
    <section className="min-w-0 rounded-lg border border-studio-border-subtle p-2.5">
      <h3 className={`font-semibold ${kind === "best" ? "text-studio-success" : "text-studio-danger"}`}>{tReport(locale, kind)}</h3>
      {lines.length === 0 && <p className="mt-1 text-studio-muted">{tReport(locale, "noLines")}</p>}
      <ul className="divide-y divide-studio-border-subtle">
        {lines.map((line) => {
          const notation = line.line.map((san, ply) => ply % 2 === 0 ? `${ply / 2 + 1}.${san}` : san).join(" ");
          // SIG-1723: name the line by its catalog opening, not the final
          // opening of the games that reached it.
          const resolved = openingIndex ? resolveSanLineOpening(line.line, openingIndex) : null;
          const displayOpening = resolved?.name ?? line.opening;
          return (
            <li key={notation}>
              <button type="button" className="grid w-full grid-cols-[1fr_auto] gap-x-2 py-1.5 text-left hover:bg-studio-hover" onClick={() => open(line.line)}>
                <span className="font-mono">{notation}</span>
                <Delta value={line.performancePct} locale={locale} />
                <span className="col-span-2 text-caption text-studio-muted">
                  {[
                    displayOpening ? localizeOpeningName(displayOpening, locale, resolved?.eco) : null,
                    gameCount(locale, line.games),
                    percent(locale, line.scorePct),
                    line.lastYear === null ? null : tReport(locale, "lastPlayed", { year: line.lastYear }),
                  ].filter(Boolean).join(" · ")}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ReportStatistics({ data, locale, againstWhite, open, openingIndex, sampleLimit }: {
  data: ReportData;
  locale: SiteLocale;
  againstWhite: boolean;
  open: (path: string[]) => void;
  openingIndex?: ReturnType<typeof indexCatalogOpenings>;
  sampleLimit: number | null;
}) {
  const { summary, firstMoves, bestLines, worstLines } = data;
  const number = (value: number | null) => value === null ? "–" : formatInteger(locale, value);
  const stats = [
    ["games", number(summary.games)],
    ["score", summary.games ? percent(locale, summary.scorePct) : "–"],
    ["rating", number(summary.performanceRating)],
    ["draws", summary.games ? percent(locale, summary.drawPct) : "–"],
    ["opponentElo", number(summary.averageOpponentElo)],
    ["period", yearRange(summary.firstYear, summary.lastYear)],
  ] as const;
  const columns = ["move", "games", "results", "delta", ...(againstWhite ? ["replies" as const] : []), "played", "trend"] as const;

  return (
    <>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
        {stats.map(([label, value]) => (
          <div key={label} className="rounded-lg border border-studio-border-subtle p-2">
            <dt className="text-caption text-studio-muted">{tReport(locale, label)}</dt>
            <dd className="text-base font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {summary.games > 0 && (
        <p className="text-caption text-studio-muted">{sampleText(locale, summary, sampleLimit)}</p>
      )}
      <section>
        <h3 className="mb-1 text-dense font-medium text-studio-muted">{tReport(locale, againstWhite ? "blackMoves" : "whiteMoves")}</h3>
        {firstMoves.length === 0 ? <p className="text-studio-muted">{tReport(locale, "noMoves")}</p> : (
          <div className="overflow-x-auto">
            <table className="w-full text-left tabular-nums">
              <thead className="text-caption text-studio-muted">
                <tr>{columns.map((column) => <th scope="col" key={column} className={CELL}>{tReport(locale, column)}</th>)}</tr>
              </thead>
              <tbody>
                {firstMoves.map((row) => {
                  const counts = tReport(locale, "resultCounts", { wins: row.wins, draws: row.draws, losses: row.losses });
                  const max = Math.max(...row.trend.map((entry) => entry.games), 1);
                  return (
                    <tr key={row.san}>
                      <td className={CELL}><button type="button" className="font-mono font-semibold hover:underline" onClick={() => open([row.san])}>1.{row.san}</button></td>
                      <td className={CELL}>{number(row.games)}</td>
                      <td className={CELL}>
                        <span role="img" aria-label={counts} title={counts} className="flex h-3 min-w-20 overflow-hidden rounded bg-studio-hover">
                          <span className="bg-studio-success" style={{ width: `${row.wins / row.games * 100}%` }} />
                          <span className="bg-studio-draw" style={{ width: `${row.draws / row.games * 100}%` }} />
                          <span className="bg-studio-danger" style={{ width: `${row.losses / row.games * 100}%` }} />
                        </span>
                      </td>
                      <td className={CELL}><Delta locale={locale} value={row.performancePct} /></td>
                      {againstWhite && <td className={`${CELL} font-mono`}>{row.replies.slice(0, 3).map((reply) => `1…${reply.san} (${percent(locale, reply.sharePct)})`).join(" · ") || "–"}</td>}
                      <td className={CELL}>{yearRange(row.firstYear, row.lastYear)}</td>
                      <td className={CELL}>
                        {row.trend.length > 0 ? (
                          <span className="inline-flex h-4 items-end gap-px" role="img"
                            aria-label={row.trend.map(({ year, games }) => tReport(locale, "trendYear", { year, games: gameCount(locale, games) })).join(", ")}>
                            {row.trend.map(({ year, games }) => (
                              <span key={year} className="w-1 rounded-t-sm bg-studio-accent"
                                title={tReport(locale, "trendYear", { year, games: gameCount(locale, games) })}
                                style={{ height: `${Math.max(12, 100 * games / max)}%` }} />
                            ))}
                          </span>
                        ) : "–"}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <div className="grid gap-2 lg:grid-cols-2">
        <LineCard kind="best" lines={bestLines} locale={locale} open={open} openingIndex={openingIndex} />
        <LineCard kind="worst" lines={worstLines} locale={locale} open={open} openingIndex={openingIndex} />
      </div>
      <p className="border-l-2 border-studio-accent pl-2 text-caption text-studio-muted">{tReport(locale, "note")}</p>
    </>
  );
}

export function PlayerReportScreen({ report, locale, initial }: {
  report: PlayerReport;
  locale: SiteLocale;
  initial?: ReportData;
}) {
  // Renaming a report keeps its current data. Only changes to the query reload it.
  const settings = JSON.stringify(reportParams(report));
  const params = useMemo(() => JSON.parse(settings) as ReturnType<typeof reportParams>, [settings]);
  const [revision, setRevision] = useState(0);
  const onLoaded = useCallback((data: ReportData, refreshed: boolean) => {
    const store = usePlayerReportsStore.getState();
    store.rememberGameCount(report.id, data.summary.games);
    if (refreshed) store.touch(report.id);
  }, [report.id]);
  const { data, failed, pending } = useReportData(params, revision, initial, onLoaded);
  // SIG-1723: catalog names for the ranked lines, loaded like the Explorer's.
  const [openingIndex, setOpeningIndex] = useState<ReturnType<typeof indexCatalogOpenings>>();
  useEffect(() => {
    let active = true;
    void loadCatalog().then((entries) => {
      if (active) setOpeningIndex(indexCatalogOpenings(entries));
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const open = (path: string[]) => openPreparationLayout({ ...params, path });

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-studio-border-subtle pb-2">
        <ReportTitle report={report} locale={locale} />
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={pending} onClick={() => setRevision(revision + 1)}>{tReport(locale, "refresh")}</Button>
          <Button size="sm" variant="primary" onClick={() => open([])}>{tReport(locale, "openTree")}</Button>
        </div>
      </div>
      {pending && <p role="status" className="text-studio-muted">{tReport(locale, "loading")}</p>}
      {failed && <p role="alert" className="text-studio-danger">{tReport(locale, "loadError")}</p>}
      {data && <ReportStatistics data={data} locale={locale} againstWhite={params.opponentColor === "black"} open={open} openingIndex={openingIndex} sampleLimit={reportSampleLimit(params.accounts, params.gameLimit)} />}
    </div>
  );
}
