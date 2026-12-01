import { useEffect, useMemo, useState } from "react";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { tReport } from "@/src/i18n/player-report-strings";
import type { PlayerReport } from "@/src/lib/player-reports";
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

export function useReportData(
  params: Pick<PrepPanelParams, "accounts" | "filters" | "gameLimit" | "opponentColor">,
  revision: number,
  initial?: ReportData,
  onLoaded?: (data: ReportData, refreshed: boolean) => void,
) {
  const databases = useStudioStore((state) => state.files.databases);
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
  return { data: current ? result.data : undefined, failed: current && result.failed, pending: !current || (!result.data && !result.failed) };
}
