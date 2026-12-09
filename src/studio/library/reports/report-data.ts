import { useEffect, useMemo, useState } from "react";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { tReport } from "@/src/i18n/player-report-strings";
import type { PlayerHit } from "@/src/lib/player-types";
import type { PlayerReport } from "@/src/lib/player-reports";
import { localPlayerGames } from "@/src/lib/players/local-files";
import { MAX_PLAYER_GAMES } from "@/src/lib/players/shared";
import type { FileDatabase } from "@/src/lib/user-files";
import { XD_LINES_GAMES } from "@/src/lib/xd-database/players";
import { buildPlayerReport, type PlayerReport as ReportData } from "@/src/lib/prep/player-report";
import { oppositeSide } from "@/src/lib/prep/repertoire-coverage";
import { useStudioStore } from "@/src/store/studio-store";
import type { PrepPanelParams } from "../../prep-panel-params";
import { loadPreparationGames } from "../prep-refresh-loader";

export function reportParams(report: PlayerReport): PrepPanelParams {
  const opponentColor = oppositeSide(report.myColor);
  return {
    accounts: report.accounts,
    opponentColor,
    displayName: report.accounts[0].displayName,
    filters: { ...report.filters, color: opponentColor },
    gameLimit: report.gameLimit,
  };
}

export function gameCount(locale: SiteLocale, count: number): string {
  return tReport(locale, count === 1 ? "oneGame" : "manyGames", { count: formatInteger(locale, count) });
}

export function percent(locale: SiteLocale, value: number): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 0 }).format(value / 100);
}

export function yearRange(first: number | null, last: number | null): string {
  if (first === null || last === null) return "–";
  return first === last ? String(first) : `${first}–${last}`;
}

export type ReportSampleSummary = {
  games: number;
  firstYear: number | null;
  lastYear: number | null;
};

/**
 * SIG-1755: how many of the player's most recent games the loader can return
 * before the report's own filters are applied, when that is known. Base
 * Xadrez Digital lines come from the endpoint's newest-games cut; Lichess
 * and Chess.com downloads stop at the report's game limit. Studio accounts
 * are served from the loaded PGN files when the player is in them (no cap —
 * the files themselves are the sample), and otherwise from
 * `/api/players/games`, which keeps only the most recent
 * `MAX_PLAYER_GAMES`. Mixed accounts have no single cap to state.
 */
export function reportSampleLimit(
  accounts: readonly PlayerHit[],
  gameLimit: number,
  databases: readonly FileDatabase[] = [],
): number | null {
  if (accounts.length === 0) return null;
  if (accounts.every((account) => account.source === "xadrez-digital")) return XD_LINES_GAMES;
  if (accounts.every((account) => account.source === "lichess" || account.source === "chesscom")) return gameLimit;
  if (accounts.every((account) => account.source === "studio")) {
    return accounts.every((account) => localPlayerGames([...databases], account.username).length > 0)
      ? null
      : MAX_PLAYER_GAMES;
  }
  return null;
}

/** The analysed sample size and period, taken from the games actually in the report. */
export function sampleText(locale: SiteLocale, summary: ReportSampleSummary, limit: number | null): string {
  const games = gameCount(locale, summary.games);
  const period = yearRange(summary.firstYear, summary.lastYear);
  return limit === null
    ? tReport(locale, "sample", { games, period })
    : tReport(locale, "sampleCapped", { games, period, limit: formatInteger(locale, limit) });
}

export function useReportData(
  params: Pick<PrepPanelParams, "accounts" | "filters" | "gameLimit" | "opponentColor">,
  revision: number,
  initial?: ReportData,
  onLoaded?: (data: ReportData, refreshed: boolean) => void,
) {
  const databases = useStudioStore((state) => state.files.databases);
  const sampleLimit = useMemo(
    () => reportSampleLimit(params.accounts, params.gameLimit, databases),
    [params.accounts, params.gameLimit, databases],
  );
  const request = useMemo(() => ({ params, revision, databases }), [params, revision, databases]);
  const [firstRequest] = useState(request);
  const [result, setResult] = useState<{
    request: typeof request;
    data?: ReportData;
    failed?: boolean;
  }>(() => ({ request, data: initial }));

  useEffect(() => {
    if (request === firstRequest && initial) return;
    const controller = new AbortController();
    const { accounts, filters, gameLimit, opponentColor } = request.params;
    void loadPreparationGames(accounts, filters, gameLimit, request.databases, controller.signal)
      .then((games) => {
        if (controller.signal.aborted) return;
        const data = buildPlayerReport(games, opponentColor, Date.now());
        setResult({ request, data });
        onLoaded?.(data, revision > 0);
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult({ request, failed: true });
      });
    return () => controller.abort();
  }, [request, firstRequest, revision, initial, onLoaded]);

  const current = result.request === request;
  return { data: current ? result.data : undefined, failed: current && result.failed, pending: !current || (!result.data && !result.failed), sampleLimit };
}
