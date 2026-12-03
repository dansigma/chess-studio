"use client";

// SIG-1656: "Overview" tab of /admin/courses. One row per course, loaded
// through the admin-checked action (period → SQL function). Sorting,
// filtering, totals and CSV are pure helpers in ./courses-overview.
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { loadCoursesOverviewAction } from "@/app/admin/courses/overview-actions";
import { STATUS_BADGE_KEY } from "@/src/courses/AdminCourseTable";
import { courseRemovalAction } from "@/src/courses/course-removal";
import { archiveCourse } from "@/src/courses/publish";
import { CourseEditLink } from "@/src/courses/ui/CourseEditLink";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { useStudioStore } from "@/src/store/studio-store";
import { Button } from "@/src/studio/ui/Button";
import type { MoneyTotals } from "./course-dashboard";
import {
  filterOverview,
  overviewAuthors,
  overviewToCsv,
  overviewTotals,
  sortOverview,
  type OverviewPeriod,
  type OverviewRow,
  type OverviewSortKey,
} from "./courses-overview";
import { tAdminDashboard, type AdminDashboardStringKey } from "./dashboard-strings";

const TAG = { en: "en-US", "pt-br": "pt-BR" } as const;
const SELECT_CLASS = "h-9 rounded-lg border border-studio-border-strong bg-studio-chrome px-2 text-dense text-studio-fg";
const COLUMNS: OverviewSortKey[] = [
  "title",
  "status",
  "tier",
  "priceCents",
  "author",
  "students",
  "active",
  "completionRate",
  "paidPurchases",
  "grossCents",
  "ratingAverage",
  "updatedAt",
];
const TEXT_COLUMNS = new Set<OverviewSortKey>(["title", "status", "tier", "author"]);
const PERIOD_KEY = { 7: "admin.overview.period.7", 30: "admin.overview.period.30", 90: "admin.overview.period.90" } as const;

function money(locale: SiteLocale, cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat(TAG[locale], { style: "currency", currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

/** Free launch: no purchases means a dash, never a zero price. */
function revenueText(locale: SiteLocale, totals: MoneyTotals[]): string {
  return totals.length === 0 ? "—" : totals.map((m) => money(locale, m.grossCents, m.currency)).join(" · ");
}

function dateText(locale: SiteLocale, iso: string): string {
  const time = Date.parse(iso);
  return Number.isNaN(time) ? "—" : new Intl.DateTimeFormat(TAG[locale], { dateStyle: "short", timeZone: "UTC" }).format(time);
}

function downloadCsv(rows: OverviewRow[]) {
  const blob = new Blob([overviewToCsv(rows)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "courses-overview.csv";
  a.click();
  URL.revokeObjectURL(url);
}

export function CoursesOverviewView() {
  const locale = useStudioStore((state) => state.settings.locale);
  const t = (key: AdminDashboardStringKey, vars?: Record<string, string | number>) => tAdminDashboard(locale, key, vars);
  const [period, setPeriod] = useState<OverviewPeriod>(30);
  const [rows, setRows] = useState<OverviewRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [status, setStatus] = useState("");
  const [tier, setTier] = useState("");
  const [author, setAuthor] = useState("");
  const [sortKey, setSortKey] = useState<OverviewSortKey>("updatedAt");
  const [direction, setDirection] = useState<"asc" | "desc">("desc");
  const [archiving, setArchiving] = useState<string | null>(null);
  const [archiveError, setArchiveError] = useState(false);
  const [archivedIds, setArchivedIds] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    void loadCoursesOverviewAction(period).then((result) => {
      if (cancelled) return;
      setFailed(!result.ok);
      if (result.ok) setRows(result.rows);
    });
    return () => {
      cancelled = true;
    };
  }, [period]);

  const effective = useMemo(
    () => (rows ?? []).map((row) => (archivedIds.has(row.id) ? { ...row, status: "archived" } : row)),
    [rows, archivedIds],
  );
  const authors = useMemo(() => overviewAuthors(effective), [effective]);
  const shown = useMemo(
    () => sortOverview(filterOverview(effective, { status, tier, author }), sortKey, direction),
    [effective, status, tier, author, sortKey, direction],
  );
  const totals = useMemo(() => overviewTotals(shown), [shown]);

  const periodLabel = period === null ? t("admin.overview.period.all") : t(PERIOD_KEY[period]);

  function toggleSort(key: OverviewSortKey) {
    if (key === sortKey) setDirection(direction === "asc" ? "desc" : "asc");
    else {
      setSortKey(key);
      setDirection(TEXT_COLUMNS.has(key) ? "asc" : "desc");
    }
  }

  async function archive(id: string) {
    setArchiving(id);
    setArchiveError(false);
    const result = await archiveCourse(id);
    setArchiving(null);
    if (result.ok) setArchivedIds((current) => new Set(current).add(id));
    else setArchiveError(true);
  }

  return (
    <section className="space-y-4" aria-labelledby="admin-overview-title">
      <div>
        <h1 id="admin-overview-title" className="text-xl font-semibold tracking-tight text-studio-fg">
          {t("admin.overview.title")}
        </h1>
        <p className="mt-1 text-body text-studio-muted">{t("admin.overview.intro")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <select
          className={SELECT_CLASS}
          aria-label={t("admin.overview.period")}
          value={period === null ? "all" : String(period)}
          onChange={(event) => setPeriod(event.target.value === "all" ? null : (Number(event.target.value) as OverviewPeriod))}
        >
          <option value="7">{t("admin.overview.period.7")}</option>
          <option value="30">{t("admin.overview.period.30")}</option>
          <option value="90">{t("admin.overview.period.90")}</option>
          <option value="all">{t("admin.overview.period.all")}</option>
        </select>
        <select className={SELECT_CLASS} aria-label={t("admin.overview.filter.status")} value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">{t("admin.overview.filter.allStatuses")}</option>
          {Object.entries(STATUS_BADGE_KEY).map(([value, key]) => (
            <option key={value} value={value}>{tCourseAdmin(locale, key)}</option>
          ))}
        </select>
        <select className={SELECT_CLASS} aria-label={t("admin.overview.filter.tier")} value={tier} onChange={(event) => setTier(event.target.value)}>
          <option value="">{t("admin.overview.filter.allTiers")}</option>
          {(["free", "premium", "paid"] as const).map((value) => (
            <option key={value} value={value}>{t(`admin.overview.tier.${value}`)}</option>
          ))}
        </select>
        <select className={SELECT_CLASS} aria-label={t("admin.overview.filter.author")} value={author} onChange={(event) => setAuthor(event.target.value)}>
          <option value="">{t("admin.overview.filter.allAuthors")}</option>
          {authors.map((name) => (
            <option key={name} value={name}>{name}</option>
          ))}
        </select>
        <Button type="button" className="ml-auto" disabled={shown.length === 0} onClick={() => downloadCsv(shown)}>
          {t("admin.overview.export")}
        </Button>
      </div>
      {failed ? (
        <p role="alert" className="rounded-lg border border-studio-danger/30 bg-studio-danger/10 px-3 py-2 text-dense text-studio-danger">
          {t("admin.overview.unavailable")}
        </p>
      ) : null}
      {archiveError ? (
        <p role="alert" className="rounded-lg border border-studio-danger/30 bg-studio-danger/10 px-3 py-2 text-dense text-studio-danger">
          {t("admin.overview.archiveFailed")}
        </p>
      ) : null}
      <div className="overflow-x-auto rounded-lg border border-studio-border">
        <table className="w-full text-left text-dense text-studio-fg" aria-busy={rows === null && !failed}>
          <thead className="bg-studio-chrome text-studio-muted">
            <tr>
              {COLUMNS.map((key) => (
                <th
                  key={key}
                  scope="col"
                  className="whitespace-nowrap px-3 py-2 font-medium"
                  aria-sort={key === sortKey ? (direction === "asc" ? "ascending" : "descending") : "none"}
                >
                  <button type="button" onClick={() => toggleSort(key)} className="hover:text-studio-fg">
                    {t(`admin.overview.col.${key}` as AdminDashboardStringKey, { period: periodLabel })}
                    {key === sortKey ? (direction === "asc" ? " ↑" : " ↓") : ""}
                  </button>
                </th>
              ))}
              <th scope="col" className="whitespace-nowrap px-3 py-2 font-medium">{t("admin.overview.col.actions")}</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((row) => {
              const removal = courseRemovalAction({ students: row.students, purchases: row.purchasesTotal }, row.status === "archived");
              return (
                <tr key={row.id} className="border-t border-studio-border">
                  <td className="px-3 py-2">
                    <Link href={`/admin/courses/${row.id}/painel`} className="font-semibold text-studio-accent-text hover:underline">
                      {row.title}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">{tCourseAdmin(locale, STATUS_BADGE_KEY[row.status as keyof typeof STATUS_BADGE_KEY] ?? STATUS_BADGE_KEY.draft)}</td>
                  <td className="px-3 py-2">{t(`admin.overview.tier.${row.tier}` as AdminDashboardStringKey)}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{row.priceCents === null ? "—" : money(locale, row.priceCents, row.currency)}</td>
                  <td className="px-3 py-2">{row.author || "—"}</td>
                  <td className="px-3 py-2 tabular-nums">{row.students}</td>
                  <td className="px-3 py-2 tabular-nums">{row.active}</td>
                  <td className="px-3 py-2 tabular-nums">{row.students === 0 ? "—" : `${row.completionRate}%`}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                    {row.paidPurchases + row.refundedPurchases === 0 ? "—" : `${row.paidPurchases} / ${row.refundedPurchases}`}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">{revenueText(locale, row.money)}</td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                    {row.ratingAverage === null ? "—" : `${row.ratingAverage.toFixed(1)} (${row.ratingCount})`}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2">{dateText(locale, row.updatedAt)}</td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <CourseEditLink id={row.id} locale={locale} />
                      <Link
                        href={`/admin/courses/${row.id}/painel`}
                        className="inline-flex h-7 items-center rounded-lg px-2.5 text-dense font-medium text-studio-muted hover:bg-studio-hover hover:text-studio-fg"
                      >
                        {t("admin.dashboard.link")}
                      </Link>
                      {removal === "archive" ? (
                        <Button type="button" variant="danger" size="sm" disabled={archiving !== null} onClick={() => void archive(row.id)}>
                          {archiving === row.id ? t("admin.overview.archiving") : t("admin.overview.archive")}
                        </Button>
                      ) : null}
                    </div>
                  </td>
                </tr>
              );
            })}
            {rows !== null && shown.length === 0 ? (
              <tr><td colSpan={COLUMNS.length + 1} className="px-3 py-3 text-studio-muted">{t("admin.overview.empty")}</td></tr>
            ) : null}
            {rows === null && !failed ? (
              <tr><td colSpan={COLUMNS.length + 1} className="px-3 py-3 text-studio-muted">{t("admin.overview.loading")}</td></tr>
            ) : null}
          </tbody>
          {rows !== null && shown.length > 0 ? (
            <tfoot className="border-t-2 border-studio-border bg-studio-chrome font-semibold">
              <tr>
                <td className="px-3 py-2" colSpan={5}>{t("admin.overview.totals", { n: totals.courses })}</td>
                <td className="px-3 py-2 tabular-nums">{totals.students}</td>
                <td className="px-3 py-2 tabular-nums">{totals.active}</td>
                <td className="px-3 py-2 tabular-nums">{totals.students === 0 ? "—" : `${totals.completionRate}%`}</td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                  {totals.paidPurchases + totals.refundedPurchases === 0 ? "—" : `${totals.paidPurchases} / ${totals.refundedPurchases}`}
                </td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">{revenueText(locale, totals.money)}</td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          ) : null}
        </table>
      </div>
    </section>
  );
}
