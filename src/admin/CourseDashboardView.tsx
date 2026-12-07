"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import type { SiteLocale } from "@/src/i18n/locale";
import { useStudioStore } from "@/src/store/studio-store";
import { Panel } from "@/src/studio/ui/Panel";
import type { ReactNode } from "react";
import {
  filterStudents,
  sortStudents,
  studentsToCsv,
  type CourseDashboard,
  type DashboardStudent,
  type MoneyTotals,
  type StudentSortKey,
  type WeekBucket,
} from "./course-dashboard";
import { tAdminDashboard, type AdminDashboardStringKey } from "./dashboard-strings";

const TAG = { en: "en-US", "pt-br": "pt-BR" } as const;

function money(locale: SiteLocale, cents: number, currency: string): string {
  try {
    return new Intl.NumberFormat(TAG[locale], { style: "currency", currency }).format(cents / 100);
  } catch {
    return `${(cents / 100).toFixed(2)} ${currency}`;
  }
}

function moneyList(locale: SiteLocale, totals: MoneyTotals[], pick: (t: MoneyTotals) => number): string {
  // Free courses have no purchases: show a dash, never a zero price.
  if (totals.length === 0) return "—";
  return totals.map((t) => money(locale, pick(t), t.currency)).join(" · ");
}

function dateText(locale: SiteLocale, iso: string | null): string {
  if (!iso) return "—";
  const time = Date.parse(iso);
  return Number.isNaN(time) ? "—" : new Intl.DateTimeFormat(TAG[locale], { dateStyle: "short", timeZone: "UTC" }).format(time);
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Panel as="section" className="border border-studio-border">
      <h2 className="px-3 pt-3 text-body font-semibold">{title}</h2>
      {children}
    </Panel>
  );
}

function Card({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-studio-border bg-studio-chrome px-3 py-2.5">
      <div className="text-dense text-studio-muted">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums">{value}</div>
    </div>
  );
}

function WeeklyChart({ title, buckets, empty }: { title: string; buckets: WeekBucket[]; empty: string }) {
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const total = buckets.reduce((sum, b) => sum + b.count, 0);
  const W = 480;
  const H = 120;
  const slot = W / buckets.length;
  return (
    <Section title={title}>
      <div className="p-3">
        {total === 0 ? (
          <p className="text-dense text-studio-muted">{empty}</p>
        ) : (
          <svg viewBox={`0 0 ${W} ${H + 16}`} role="img" aria-label={title} className="w-full">
            {buckets.map((bucket, i) => {
              const h = (bucket.count / max) * H;
              return (
                <g key={bucket.weekStart}>
                  <rect x={i * slot + 3} y={H - h} width={slot - 6} height={h} rx={2} className="fill-studio-accent">
                    <title>{`${bucket.weekStart}: ${bucket.count}`}</title>
                  </rect>
                  {bucket.count > 0 ? (
                    <text x={i * slot + slot / 2} y={H - h - 3} textAnchor="middle" fontSize="10" className="fill-studio-fg">
                      {bucket.count}
                    </text>
                  ) : null}
                  {i % 3 === 0 ? (
                    <text x={i * slot + slot / 2} y={H + 12} textAnchor="middle" fontSize="9" className="fill-studio-muted">
                      {bucket.weekStart.slice(5)}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        )}
      </div>
    </Section>
  );
}

function Bar({ label, value, max }: { label: string; value: number; max: number }) {
  const pct = max > 0 ? Math.round((value / max) * 100) : 0;
  return (
    <div className="space-y-1">
      <div className="flex justify-between gap-2 text-dense">
        <span className="truncate">{label}</span>
        <span className="tabular-nums text-studio-muted">{value}</span>
      </div>
      <div className="h-2 rounded bg-studio-border">
        <div className="h-2 rounded bg-studio-accent" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

const COLUMNS: StudentSortKey[] = [
  "name",
  "email",
  "firstOpenedAt",
  "lastActivityAt",
  "progressPercent",
  "linesLearned",
  "completedAt",
  "accessType",
  "purchaseAmountCents",
];

function downloadCsv(students: DashboardStudent[], courseId: string) {
  const blob = new Blob([studentsToCsv(students)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `course-${courseId}-students.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function CourseDashboardView({ courseId, title, dashboard }: { courseId: string; title: string; dashboard: CourseDashboard | null }) {
  const locale = useStudioStore((state) => state.settings.locale);
  const t = (key: AdminDashboardStringKey, vars?: Record<string, string | number>) => tAdminDashboard(locale, key, vars);
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState<StudentSortKey>("lastActivityAt");
  const [direction, setDirection] = useState<"asc" | "desc">("desc");

  const students = dashboard?.students;
  const rows = useMemo(() => sortStudents(filterStudents(students ?? [], query), sortKey, direction), [students, query, sortKey, direction]);

  if (!dashboard) {
    return <p className="rounded-lg border border-studio-danger/30 bg-studio-danger/10 px-3 py-2 text-dense text-studio-danger">{t("admin.dashboard.unavailable")}</p>;
  }
  const { summary, funnel } = dashboard;
  const maxChapter = Math.max(1, ...dashboard.chapters.map((c) => c.reached));

  function toggleSort(key: StudentSortKey) {
    if (key === sortKey) setDirection(direction === "asc" ? "desc" : "asc");
    else {
      setSortKey(key);
      setDirection(key === "name" || key === "email" ? "asc" : "desc");
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <h1 className="text-lg font-semibold">{t("admin.dashboard.title")}</h1>
          <p className="text-dense text-studio-muted">{title}</p>
        </div>
        <Link href="/admin/courses" className="text-dense text-studio-accent hover:underline">
          {t("admin.dashboard.back")}
        </Link>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card label={t("admin.dashboard.card.students")} value={String(summary.students)} />
        <Card label={t("admin.dashboard.card.active7")} value={String(summary.active7)} />
        <Card label={t("admin.dashboard.card.active30")} value={String(summary.active30)} />
        <Card label={t("admin.dashboard.card.completed")} value={String(summary.completed)} />
        <Card label={t("admin.dashboard.card.averageProgress")} value={`${summary.averageProgress}%`} />
        <Card
          label={t("admin.dashboard.card.purchases")}
          value={summary.paidPurchases + summary.refundedPurchases === 0 ? "—" : `${summary.paidPurchases} / ${summary.refundedPurchases}`}
        />
        <Card label={t("admin.dashboard.card.gross")} value={moneyList(locale, summary.money, (m) => m.grossCents)} />
        <Card label={t("admin.dashboard.card.refunds")} value={moneyList(locale, summary.money, (m) => m.refundedCents)} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <WeeklyChart title={t("admin.dashboard.chart.students")} buckets={dashboard.newStudentsPerWeek} empty={t("admin.dashboard.chart.empty")} />
        <WeeklyChart title={t("admin.dashboard.chart.purchases")} buckets={dashboard.purchasesPerWeek} empty={t("admin.dashboard.chart.empty")} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Section title={t("admin.dashboard.funnel.title")}>
          <div className="space-y-3 p-3">
            <Bar label={t("admin.dashboard.funnel.opened")} value={funnel.opened} max={funnel.opened} />
            <Bar label={t("admin.dashboard.funnel.learnedFirst")} value={funnel.learnedFirst} max={funnel.opened} />
            <Bar label={t("admin.dashboard.funnel.trainedFirst")} value={funnel.trainedFirst} max={funnel.opened} />
            <Bar label={t("admin.dashboard.funnel.reviewedFirst")} value={funnel.reviewedFirst} max={funnel.opened} />
            <Bar label={t("admin.dashboard.funnel.half")} value={funnel.half} max={funnel.opened} />
            <Bar label={t("admin.dashboard.funnel.completed")} value={funnel.completed} max={funnel.opened} />
            <p className="text-dense text-studio-muted">
              {t("admin.dashboard.funnel.returnedWithin7", { returned: funnel.returnedWithin7, trained: funnel.trainedFirst })}
            </p>
          </div>
        </Section>
        <Section title={t("admin.dashboard.chapters.title")}>
          <div className="space-y-3 p-3">
            {dashboard.chapters.length === 0 ? (
              <p className="text-dense text-studio-muted">{t("admin.dashboard.chapters.empty")}</p>
            ) : (
              dashboard.chapters.map((chapter, i) => (
                <Bar key={`${chapter.id}-${i}`} label={`${i + 1}. ${chapter.title}`} value={chapter.reached} max={maxChapter} />
              ))
            )}
          </div>
        </Section>
      </div>

      <Section title={t("admin.dashboard.table.title")}>
        <div className="space-y-3 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("admin.dashboard.table.search")}
              aria-label={t("admin.dashboard.table.search")}
              className="h-9 min-w-0 flex-1 rounded-lg border border-studio-border-strong bg-studio-chrome px-3 text-body text-studio-fg outline-none placeholder:text-studio-faint focus:border-studio-accent"
            />
            <span className="text-dense text-studio-muted">{t("admin.dashboard.table.count", { shown: rows.length, total: dashboard.students.length })}</span>
            <button
              type="button"
              onClick={() => downloadCsv(rows, courseId)}
              className="h-9 rounded-lg border border-studio-border-strong px-3 text-dense hover:bg-studio-chrome"
            >
              {t("admin.dashboard.table.export")}
            </button>
          </div>
          {rows.length === 0 ? (
            <p className="text-dense text-studio-muted">{t("admin.dashboard.table.empty")}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-dense">
                <thead>
                  <tr className="border-b border-studio-border text-studio-muted">
                    {COLUMNS.map((key) => (
                      <th
                        key={key}
                        className="whitespace-nowrap px-3 py-2 font-medium"
                        aria-sort={key === sortKey ? (direction === "asc" ? "ascending" : "descending") : "none"}
                      >
                        <button type="button" onClick={() => toggleSort(key)} className="hover:text-studio-fg">
                          {t(`admin.dashboard.col.${key}` as AdminDashboardStringKey)}
                          {key === sortKey ? (direction === "asc" ? " ↑" : " ↓") : ""}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.userId} className="border-b border-studio-border/50">
                      <td className="px-3 py-2">{s.name || "—"}</td>
                      <td className="px-3 py-2">{s.email || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2">{dateText(locale, s.firstOpenedAt)}</td>
                      <td className="whitespace-nowrap px-3 py-2">{dateText(locale, s.lastActivityAt)}</td>
                      <td className="px-3 py-2 tabular-nums">{s.progressPercent}%</td>
                      <td className="px-3 py-2 tabular-nums">{s.linesLearned}</td>
                      <td className="whitespace-nowrap px-3 py-2">{dateText(locale, s.completedAt)}</td>
                      <td className="px-3 py-2">{t(`admin.dashboard.access.${s.accessType}` as AdminDashboardStringKey)}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {s.purchaseAmountCents === null || !s.purchaseCurrency
                          ? "—"
                          : `${money(locale, s.purchaseAmountCents, s.purchaseCurrency)} · ${
                              ["paid", "refunded", "chargeback", "pending"].includes(s.purchaseStatus ?? "")
                                ? t(`admin.dashboard.status.${s.purchaseStatus}` as AdminDashboardStringKey)
                                : s.purchaseStatus
                            }`}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Section>
    </div>
  );
}
