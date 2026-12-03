// SIG-1656: pure helpers for the admin courses overview. The server action
// feeds rows from the service-role SQL function admin_courses_overview;
// per-course numbers use the same definitions as the course dashboard
// (SIG-1655): the shared `averageProgress` / `completionRate` helpers here
// and in course-dashboard.ts, and the same SQL source (admin_course_students).

import { averageProgress, completionRate, csvCell, type MoneyTotals } from "./course-dashboard.ts";

export const OVERVIEW_PERIODS = [7, 30, 90, null] as const;
export type OverviewPeriod = (typeof OVERVIEW_PERIODS)[number];

export type OverviewSourceRow = {
  course_id: string;
  title: string;
  status: string;
  access_tier: string;
  price_cents: number | null;
  currency: string;
  author_name: string | null;
  updated_at: string;
  students: number;
  active: number;
  completed: number;
  progress_sum: number;
  paid_purchases: number;
  refunded_purchases: number;
  purchases_total: number;
  money: Array<{ currency: string; gross_cents: number; refunded_cents: number }> | null;
  rating_average: number | null;
  rating_count: number;
};

export type OverviewRow = {
  id: string;
  title: string;
  status: string;
  tier: string;
  priceCents: number | null;
  currency: string;
  author: string;
  updatedAt: string;
  students: number;
  active: number;
  completionRate: number;
  averageProgress: number;
  completed: number;
  paidPurchases: number;
  refundedPurchases: number;
  /** All-time purchase rows of any status (ignores the period); feeds the archive rule. */
  purchasesTotal: number;
  money: MoneyTotals[];
  /** Sum of gross cents over every currency; only used to sort the revenue column. */
  grossCents: number;
  ratingAverage: number | null;
  ratingCount: number;
  progressSum: number;
};

export function buildOverviewRows(rows: ReadonlyArray<OverviewSourceRow>): OverviewRow[] {
  return rows.map((row) => {
    const money = (row.money ?? []).map((m) => ({ currency: m.currency, grossCents: m.gross_cents, refundedCents: m.refunded_cents }));
    return {
      id: row.course_id,
      title: row.title,
      status: row.status,
      tier: row.access_tier,
      priceCents: row.price_cents,
      currency: row.currency,
      author: row.author_name ?? "",
      updatedAt: row.updated_at,
      students: Number(row.students),
      active: Number(row.active),
      completed: Number(row.completed),
      completionRate: completionRate(Number(row.completed), Number(row.students)),
      averageProgress: averageProgress(Number(row.progress_sum), Number(row.students)),
      paidPurchases: Number(row.paid_purchases),
      refundedPurchases: Number(row.refunded_purchases),
      purchasesTotal: Number(row.purchases_total),
      money,
      grossCents: money.reduce((sum, m) => sum + m.grossCents, 0),
      ratingAverage: row.rating_average === null ? null : Number(row.rating_average),
      ratingCount: Number(row.rating_count),
      progressSum: Number(row.progress_sum),
    };
  });
}

export type OverviewFilters = { status: string; tier: string; author: string };

export function filterOverview(rows: ReadonlyArray<OverviewRow>, filters: OverviewFilters): OverviewRow[] {
  return rows.filter(
    (row) =>
      (!filters.status || row.status === filters.status) &&
      (!filters.tier || row.tier === filters.tier) &&
      (!filters.author || row.author === filters.author),
  );
}

export function overviewAuthors(rows: ReadonlyArray<OverviewRow>): string[] {
  return [...new Set(rows.map((row) => row.author).filter((author) => author !== ""))].sort((a, b) => a.localeCompare(b));
}

export type OverviewSortKey =
  | "title"
  | "status"
  | "tier"
  | "priceCents"
  | "author"
  | "students"
  | "active"
  | "completionRate"
  | "paidPurchases"
  | "grossCents"
  | "ratingAverage"
  | "updatedAt";

/** Stable sort; nulls (no price, no rating) always last regardless of direction. */
export function sortOverview(rows: ReadonlyArray<OverviewRow>, key: OverviewSortKey, direction: "asc" | "desc"): OverviewRow[] {
  const sign = direction === "asc" ? 1 : -1;
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const av = a.row[key];
      const bv = b.row[key];
      if (av === null && bv === null) return a.index - b.index;
      if (av === null) return 1;
      if (bv === null) return -1;
      const cmp = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
      return cmp === 0 ? a.index - b.index : cmp * sign;
    })
    .map((entry) => entry.row);
}

export type OverviewTotals = {
  courses: number;
  students: number;
  active: number;
  completed: number;
  completionRate: number;
  paidPurchases: number;
  refundedPurchases: number;
  money: MoneyTotals[];
};

export function overviewTotals(rows: ReadonlyArray<OverviewRow>): OverviewTotals {
  const byCurrency = new Map<string, MoneyTotals>();
  let students = 0;
  let active = 0;
  let completed = 0;
  let paid = 0;
  let refunded = 0;
  for (const row of rows) {
    students += row.students;
    active += row.active;
    completed += row.completed;
    paid += row.paidPurchases;
    refunded += row.refundedPurchases;
    for (const m of row.money) {
      const total = byCurrency.get(m.currency) ?? { currency: m.currency, grossCents: 0, refundedCents: 0 };
      total.grossCents += m.grossCents;
      total.refundedCents += m.refundedCents;
      byCurrency.set(m.currency, total);
    }
  }
  return {
    courses: rows.length,
    students,
    active,
    completed,
    completionRate: completionRate(completed, students),
    paidPurchases: paid,
    refundedPurchases: refunded,
    money: [...byCurrency.values()].sort((a, b) => a.currency.localeCompare(b.currency)),
  };
}

export const OVERVIEW_CSV_HEADER = [
  "course_id",
  "title",
  "status",
  "tier",
  "price",
  "author",
  "students",
  "active",
  "completion_percent",
  "purchases_paid",
  "purchases_refunded",
  "revenue",
  "currency",
  "rating",
  "rating_count",
  "updated_at",
] as const;

function amounts(money: MoneyTotals[]): { revenue: string | null; currency: string | null } {
  if (money.length === 0) return { revenue: null, currency: null };
  return {
    revenue: money.map((m) => (m.grossCents / 100).toFixed(2)).join(" / "),
    currency: money.map((m) => m.currency).join(" / "),
  };
}

/** Rows plus a totals line; empty price/revenue stay blank (free launch). */
export function overviewToCsv(rows: ReadonlyArray<OverviewRow>): string {
  const lines = [OVERVIEW_CSV_HEADER.join(",")];
  for (const row of rows) {
    const { revenue, currency } = amounts(row.money);
    lines.push(
      [
        row.id,
        row.title,
        row.status,
        row.tier,
        row.priceCents === null ? null : (row.priceCents / 100).toFixed(2),
        row.author,
        row.students,
        row.active,
        row.completionRate,
        row.paidPurchases,
        row.refundedPurchases,
        revenue,
        currency,
        row.ratingAverage,
        row.ratingCount,
        row.updatedAt,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  const totals = overviewTotals(rows);
  const { revenue, currency } = amounts(totals.money);
  lines.push(
    ["", "TOTAL", "", "", null, "", totals.students, totals.active, totals.completionRate, totals.paidPurchases, totals.refundedPurchases, revenue, currency, null, null, ""]
      .map(csvCell)
      .join(","),
  );
  return `${lines.join("\r\n")}\r\n`;
}
