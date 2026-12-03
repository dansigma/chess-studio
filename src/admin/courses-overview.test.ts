import test from "node:test";
import assert from "node:assert/strict";
import { buildDashboard, type StudentSourceRow } from "./course-dashboard.ts";
import {
  buildOverviewRows,
  filterOverview,
  overviewAuthors,
  overviewToCsv,
  overviewTotals,
  sortOverview,
  type OverviewSourceRow,
} from "./courses-overview.ts";

const NOW = new Date("2026-12-03T12:00:00Z");
const OUTLINE = [{ id: "c1", title: "One", variations: [{ id: "a", title: "A" }, { id: "b", title: "B" }, { id: "c", title: "C" }] }];

function student(over: Partial<StudentSourceRow>): StudentSourceRow {
  return {
    user_id: "u", email: "u@x.com", name: null, first_opened_at: "2026-11-01T00:00:00Z", completed_at: null,
    last_activity_at: "2026-12-01T00:00:00Z", learned_ids: [], started_ids: [], access_type: "free", ...over,
  };
}

function source(over: Partial<OverviewSourceRow>): OverviewSourceRow {
  return {
    course_id: "c", title: "T", status: "published", access_tier: "free", price_cents: null, currency: "BRL",
    author_name: null, updated_at: "2026-12-01T00:00:00Z", students: 0, active: 0, completed: 0, progress_sum: 0,
    paid_purchases: 0, refunded_purchases: 0, purchases_total: 0, money: [], rating_average: null, rating_count: 0, ...over,
  };
}

test("overview averages and completion match the course dashboard for the same students", () => {
  const rows = [
    student({ user_id: "1", learned_ids: ["a"], started_ids: ["a"] }),
    student({ user_id: "2", learned_ids: ["a", "b"], started_ids: ["a", "b"] }),
    student({ user_id: "3", completed_at: "2026-11-20T00:00:00Z" }),
    student({ user_id: "4", first_opened_at: null, last_activity_at: "2026-12-02T00:00:00Z", learned_ids: ["c"], started_ids: ["c"] }),
  ];
  const dash = buildDashboard(rows, [], OUTLINE, NOW);
  // What the SQL function returns for the same data: enrolled students only, per-student percent summed.
  const percents = dash.students.filter((s) => s.firstOpenedAt !== null).map((s) => s.progressPercent);
  const [overview] = buildOverviewRows([
    source({
      students: dash.summary.students,
      active: dash.summary.active30,
      completed: dash.summary.completed,
      progress_sum: percents.reduce((a, b) => a + b, 0),
    }),
  ]);
  assert.equal(overview.students, dash.summary.students);
  assert.equal(overview.active, dash.summary.active30);
  assert.equal(overview.completed, dash.summary.completed);
  assert.equal(overview.averageProgress, dash.summary.averageProgress);
  assert.equal(overview.completionRate, Math.round((dash.summary.completed / dash.summary.students) * 100));
});

test("rows keep money per currency and null ratings", () => {
  const [row] = buildOverviewRows([
    source({ money: [{ currency: "BRL", gross_cents: 3000, refunded_cents: 1000 }], paid_purchases: 2, refunded_purchases: 1, rating_average: 4.5 as number, rating_count: 3 }),
  ]);
  assert.deepEqual(row.money, [{ currency: "BRL", grossCents: 3000, refundedCents: 1000 }]);
  assert.equal(row.grossCents, 3000);
  assert.equal(row.ratingAverage, 4.5);
});

test("filter, sort (nulls last) and authors", () => {
  const rows = buildOverviewRows([
    source({ course_id: "1", title: "B", author_name: "Ann", students: 5, rating_average: 4 }),
    source({ course_id: "2", title: "A", author_name: "Bob", students: 9, status: "draft", access_tier: "paid", price_cents: 1000 }),
    source({ course_id: "3", title: "C", author_name: "Ann", students: 1 }),
  ]);
  assert.deepEqual(filterOverview(rows, { status: "draft", tier: "", author: "" }).map((r) => r.id), ["2"]);
  assert.deepEqual(filterOverview(rows, { status: "", tier: "", author: "Ann" }).map((r) => r.id), ["1", "3"]);
  assert.deepEqual(sortOverview(rows, "students", "desc").map((r) => r.id), ["2", "1", "3"]);
  assert.deepEqual(sortOverview(rows, "ratingAverage", "asc").map((r) => r.id), ["1", "2", "3"]);
  assert.deepEqual(sortOverview(rows, "ratingAverage", "desc").map((r) => r.id), ["1", "2", "3"]);
  assert.deepEqual(sortOverview(rows, "title", "asc").map((r) => r.id), ["2", "1", "3"]);
  assert.deepEqual(overviewAuthors(rows), ["Ann", "Bob"]);
});

test("totals add up and CSV ends with a total line; free launch keeps price and revenue empty", () => {
  const rows = buildOverviewRows([
    source({ course_id: "1", students: 4, active: 2, completed: 1, paid_purchases: 1, money: [{ currency: "BRL", gross_cents: 1000, refunded_cents: 0 }] }),
    source({ course_id: "2", title: "=cmd", students: 6, active: 3, completed: 3 }),
  ]);
  const totals = overviewTotals(rows);
  assert.equal(totals.students, 10);
  assert.equal(totals.active, 5);
  assert.equal(totals.completionRate, 40);
  assert.deepEqual(totals.money, [{ currency: "BRL", grossCents: 1000, refundedCents: 0 }]);
  const lines = overviewToCsv(rows).trim().split("\r\n");
  assert.equal(lines.length, 4);
  assert.ok(lines[2].includes("'=cmd"));
  assert.ok(lines[3].startsWith(",TOTAL"));
  const free = overviewToCsv(buildOverviewRows([source({})])).split("\r\n")[1].split(",");
  assert.equal(free[4], "");
  assert.equal(free[11], "");
});
