"use client";

import { useState, type ReactNode } from "react";
import { ArrowLeft, Plus, Trash2 } from "lucide-react";
import { formatInteger } from "@/src/i18n/format";
import { tLibrary } from "@/src/i18n/library-strings";
import { tReport } from "@/src/i18n/player-report-strings";
import { bookmarkKey } from "@/src/lib/player-bookmarks";
import type { PlayerReport, ReportColor } from "@/src/lib/player-reports";
import type { PlayerHit, PlayerSource } from "@/src/lib/player-types";
import { loadJoinedAccounts } from "@/src/lib/players/joined-players";
import type { PlayerReport as ReportData } from "@/src/lib/prep/player-report";
import { useStudioStore } from "@/src/store/studio-store";
import { Button, IconButton } from "../../ui/Button";
import { ColorLabel } from "../../ui/ColorSwatch";
import { Dialog } from "../../ui/Dialog";
import { Panel } from "../../ui/Panel";
import { PreparationSignInInvite } from "../../PreparationSignInInvite";
import { LibraryPlayers } from "../LibraryPlayers";
import { usePlayerReportsStore } from "../player-reports-store";
import { NewPlayerReport } from "./NewPlayerReport";
import { PlayerReportScreen } from "./PlayerReportScreen";
import { gameCount } from "./report-data";
import { ReportTitle } from "./ReportTitle";

export type ReportRoute =
  | { screen: "list" }
  | { screen: "new" }
  | { screen: "player"; player: PlayerHit; myColor?: ReportColor; reuse: boolean }
  | { screen: "report"; id: string; initial?: ReportData };

export function LibraryReports(props: {
  route: ReportRoute;
  navigate: (route: ReportRoute) => void;
  tabs: ReactNode;
}) {
  const locale = useStudioStore((state) => state.settings.locale);
  const userId = useStudioStore((state) => state.user?.id);
  const ownerId = usePlayerReportsStore((state) => state.ownerId);
  return userId && userId === ownerId ? (
    <AccountReports key={userId} locale={locale} {...props} />
  ) : (
    <>
      {props.tabs}
      {userId ? <p role="status" className="p-3 text-studio-muted">{tReport(locale, "loadingReports")}</p> : <PreparationSignInInvite locale={locale} />}
    </>
  );
}

function AccountReports({ route, navigate, tabs, locale }: Parameters<typeof LibraryReports>[0] & {
  locale: Parameters<typeof tReport>[0];
}) {
  const reports = usePlayerReportsStore((state) => state.reports);
  const hydrating = usePlayerReportsStore((state) => state.hydrating);
  const counts = usePlayerReportsStore((state) => state.gameCounts);
  const rememberGameCount = usePlayerReportsStore((state) => state.rememberGameCount);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const deleting = reports.find((report) => report.id === deleteId);
  const primary = route.screen === "player" && route.reuse ? loadJoinedAccounts(route.player).primary : null;
  const report = route.screen === "report"
    ? reports.find((item) => item.id === route.id)
    : primary ? reports.find((item) => bookmarkKey(item.accounts[0]) === bookmarkKey(primary)) : undefined;
  const showList = route.screen === "list" || (route.screen === "report" && !report);
  const waitingForMatch = hydrating && route.screen === "player" && route.reuse;
  const date = new Intl.DateTimeFormat(locale, { dateStyle: "short" });

  function onCreated(created: PlayerReport, initial: ReportData) {
    rememberGameCount(created.id, initial.summary.games);
    navigate({ screen: "report", id: created.id, initial });
  }

  return (
    <>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2" data-testid="library-header">
        {tabs}
        {showList && <Button size="sm" variant="primary" onClick={() => navigate({ screen: "new" })}>
          <Plus size={14} />{tReport(locale, "newReport")}
        </Button>}
      </div>
      <Panel as="section" className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3 text-dense text-studio-fg">
        {!showList && <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => navigate({ screen: "list" })}>
            <ArrowLeft size={14} />{tReport(locale, "back")}
          </Button>
          {!report && <h2 className="font-semibold">{tReport(locale, "newReport")}</h2>}
        </div>}
        {showList ? (
          <ul className="grid gap-1.5">
            {reports.length === 0 && <li className="text-studio-muted">{tReport(locale, hydrating ? "loadingReports" : "empty")}</li>}
            {reports.map((item) => {
              const sources = new Map<PlayerSource, number>();
              for (const { source } of item.accounts) sources.set(source, (sources.get(source) ?? 0) + 1);
              const labels = [...sources].map(([source, count]) => {
                const label = tLibrary(locale, `library.dossier.source.${source}`);
                return count === 1 ? label : `${label} (${tReport(locale, "accountCount", { count: formatInteger(locale, count) })})`;
              });
              if (counts[item.id] !== undefined) labels.push(gameCount(locale, counts[item.id]));
              labels.push(tReport(locale, "updated", { date: date.format(item.updatedAt) }));
              return (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-studio-border-subtle px-2.5 py-1.5">
                  <div className="min-w-0">
                    <ReportTitle report={item} locale={locale} onOpen={() => navigate({ screen: "report", id: item.id })} />
                    <p className="text-caption text-studio-muted">{labels.join(" · ")}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-studio-hover px-2 py-0.5 text-caption text-studio-muted">
                      <ColorLabel tone={item.myColor} label={tReport(locale, item.myColor === "white" ? "myWhite" : "myBlack")} />
                    </span>
                    <IconButton size="sm" label={tReport(locale, "delete")} onClick={() => setDeleteId(item.id)}><Trash2 size={14} /></IconButton>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : waitingForMatch ? (
          <p role="status" className="text-studio-muted">{tReport(locale, "loadingReports")}</p>
        ) : report ? (
          <PlayerReportScreen key={report.id} report={report} locale={locale}
            initial={route.screen === "report" ? route.initial : undefined} />
        ) : route.screen === "player" ? (
          <NewPlayerReport key={route.player.id} player={route.player} initialColor={route.myColor}
            locale={locale} onCreated={onCreated} />
        ) : (
          <>
            <h3 className="font-medium">{tReport(locale, "pickPlayer")}</h3>
            <LibraryPlayers selecting onOpen={(player) => navigate({ screen: "player", player, reuse: false })} />
          </>
        )}
      </Panel>
      {deleting && <Dialog title={tReport(locale, "delete")} onClose={() => setDeleteId(null)}
        footer={<>
          <Button onClick={() => setDeleteId(null)}>{tReport(locale, "cancel")}</Button>
          <Button variant="danger" onClick={() => {
            usePlayerReportsStore.getState().delete(deleting.id);
            setDeleteId(null);
          }}>{tReport(locale, "delete")}</Button>
        </>}>
        {tReport(locale, "confirmDelete", { name: deleting.name })}
      </Dialog>}
    </>
  );
}
