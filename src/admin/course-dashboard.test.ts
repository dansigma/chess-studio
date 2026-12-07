import test from "node:test";
import assert from "node:assert/strict";
import {
  buildDashboard,
  filterStudents,
  isActiveWithin,
  progressPercent,
  sortStudents,
  studentsToCsv,
  weekStart,
  weeklyBuckets,
  type PurchaseSourceRow,
  type StudentSourceRow,
  type StudyMilestoneSourceRow,
} from "./course-dashboard.ts";

const NOW = new Date("2026-12-03T12:00:00Z"); // Thursday
const OUTLINE = [
  { id: "c1", title: "One", variations: [{ id: "a", title: "A" }, { id: "b", title: "B" }] },
  { id: "c2", title: "Two", variations: [{ id: "c", title: "C" }, { id: "d", title: "D" }] },
];

function row(over: Partial<StudentSourceRow>): StudentSourceRow {
  return {
    user_id: "u",
    email: "u@x.com",
    name: null,
    first_opened_at: "2026-12-01T10:00:00Z",
    completed_at: null,
    last_activity_at: "2026-12-02T10:00:00Z",
    learned_ids: [],
    started_ids: [],
    access_type: "free",
    ...over,
  };
}

test("progressPercent rounds and clamps", () => {
  assert.equal(progressPercent(0, 4), 0);
  assert.equal(progressPercent(1, 3), 33);
  assert.equal(progressPercent(5, 4), 100);
  assert.equal(progressPercent(2, 0), 0);
});

test("isActiveWithin windows", () => {
  assert.equal(isActiveWithin("2026-11-27T12:00:00Z", NOW, 7), true);
  assert.equal(isActiveWithin("2026-11-26T11:00:00Z", NOW, 7), false);
  assert.equal(isActiveWithin("2026-11-10T12:00:00Z", NOW, 30), true);
  assert.equal(isActiveWithin(null, NOW, 7), false);
  assert.equal(isActiveWithin("garbage", NOW, 7), false);
});

test("weekStart is the UTC Monday", () => {
  assert.equal(weekStart(new Date("2026-12-03T12:00:00Z")), "2026-11-30");
  assert.equal(weekStart(new Date("2026-11-29T23:59:00Z")), "2026-11-23"); // Sunday
  assert.equal(weekStart(new Date("2026-11-30T00:00:00Z")), "2026-11-30");
});

test("weeklyBuckets fills empty weeks, ignores old and null dates", () => {
  const buckets = weeklyBuckets(["2026-12-01T00:00:00Z", "2026-12-02T00:00:00Z", "2026-11-24T00:00:00Z", "2020-01-01T00:00:00Z", null], NOW, 3);
  assert.deepEqual(buckets, [
    { weekStart: "2026-11-16", count: 0 },
    { weekStart: "2026-11-23", count: 1 },
    { weekStart: "2026-11-30", count: 2 },
  ]);
});

test("buildDashboard summary, funnel, chapters, money", () => {
  const rows = [
    row({ user_id: "1", learned_ids: ["a", "b", "c", "d"], started_ids: ["a", "b", "c", "d"], completed_at: "2026-12-02T00:00:00Z", access_type: "purchase" }),
    row({ user_id: "2", learned_ids: ["a"], started_ids: ["a", "b"], last_activity_at: "2026-10-01T00:00:00Z" }),
    row({ user_id: "3", first_opened_at: null, last_activity_at: null, access_type: "purchase" }),
    row({ user_id: "4", learned_ids: ["zzz"], started_ids: ["c"] }),
  ];
  const purchases: PurchaseSourceRow[] = [
    { user_id: "1", amount_cents: 5000, currency: "BRL", status: "paid", purchased_at: "2026-12-01T00:00:00Z", refunded_at: null, created_at: "2026-12-01T00:00:00Z" },
    { user_id: "3", amount_cents: 3000, currency: "BRL", status: "refunded", purchased_at: null, refunded_at: "2026-12-02T00:00:00Z", created_at: "2026-11-30T00:00:00Z" },
    { user_id: "9", amount_cents: 100, currency: "BRL", status: "pending", purchased_at: null, refunded_at: null, created_at: "2026-11-30T00:00:00Z" },
  ];
  const d = buildDashboard(rows, purchases, OUTLINE, NOW);
  assert.equal(d.totalLines, 4);
  assert.equal(d.summary.students, 3);
  assert.equal(d.summary.active7, 2);
  assert.equal(d.summary.active30, 2);
  assert.equal(d.summary.completed, 1);
  assert.equal(d.summary.averageProgress, Math.round((100 + 25 + 0) / 3));
  assert.equal(d.summary.paidPurchases, 1);
  assert.equal(d.summary.refundedPurchases, 1);
  assert.deepEqual(d.summary.money, [{ currency: "BRL", grossCents: 8000, refundedCents: 3000 }]);
  assert.deepEqual(d.funnel, { opened: 3, learnedFirst: 2, trainedFirst: 0, reviewedFirst: 0, half: 1, completed: 1, returnedWithin7: 0 });
  assert.deepEqual(d.chapters.map((c) => c.reached), [2, 2]);
  assert.equal(d.students[0].purchaseStatus, "paid");
  assert.equal(d.students[3].linesLearned, 0);
  assert.equal(d.purchasesPerWeek.at(-1)?.count, 2);
});

test("buildDashboard study milestones: trained, reviewed and returned within 7 days (SIG-1688)", () => {
  const rows = [
    row({ user_id: "1", learned_ids: ["a"] }), // trained, reviewed next day -> returned
    row({ user_id: "2", learned_ids: ["a"] }), // trained, reviewed after 8 days -> not returned
    row({ user_id: "3" }), // review before train -> reviewed, not returned
    row({ user_id: "4" }), // learn-only milestones (nulls) -> neither
    row({ user_id: "5", first_opened_at: null, last_activity_at: null }), // not enrolled -> ignored
    row({ user_id: "6" }), // trained exactly 7 days later -> returned (boundary)
    row({ user_id: "7" }), // no milestone row at all -> neither
  ];
  const milestones: StudyMilestoneSourceRow[] = [
    { user_id: "1", first_train_at: "2026-12-01T10:00:00Z", first_review_at: "2026-12-02T10:00:00Z" },
    { user_id: "2", first_train_at: "2026-12-01T10:00:00Z", first_review_at: "2026-12-09T10:00:01Z" },
    { user_id: "3", first_train_at: "2026-12-02T10:00:00Z", first_review_at: "2026-12-01T10:00:00Z" },
    { user_id: "4", first_train_at: null, first_review_at: null },
    { user_id: "5", first_train_at: "2026-12-01T10:00:00Z", first_review_at: "2026-12-02T10:00:00Z" },
    { user_id: "6", first_train_at: "2026-12-01T10:00:00Z", first_review_at: "2026-12-08T10:00:00Z" },
    { user_id: "ghost", first_train_at: "2026-12-01T10:00:00Z", first_review_at: "2026-12-02T10:00:00Z" },
  ];
  const d = buildDashboard(rows, [], OUTLINE, NOW, milestones);
  assert.equal(d.funnel.opened, 6);
  assert.equal(d.funnel.trainedFirst, 4); // 1, 2, 3, 6
  assert.equal(d.funnel.reviewedFirst, 4); // 1, 2, 3, 6
  assert.equal(d.funnel.returnedWithin7, 2); // 1 (next day) and 6 (exactly 7 days)
});

test("buildDashboard without milestones keeps the new funnel steps at zero (SIG-1688 fallback)", () => {
  const d = buildDashboard([row({ user_id: "1", learned_ids: ["a"] })], [], OUTLINE, NOW);
  assert.deepEqual(
    { trainedFirst: d.funnel.trainedFirst, reviewedFirst: d.funnel.reviewedFirst, returnedWithin7: d.funnel.returnedWithin7 },
    { trainedFirst: 0, reviewedFirst: 0, returnedWithin7: 0 },
  );
});

test("buildDashboard ignores invalid milestone timestamps (SIG-1688)", () => {
  const d = buildDashboard(
    [row({ user_id: "1" })],
    [],
    OUTLINE,
    NOW,
    [{ user_id: "1", first_train_at: "garbage", first_review_at: "2026-12-02T10:00:00Z" }],
  );
  assert.equal(d.funnel.trainedFirst, 0);
  assert.equal(d.funnel.reviewedFirst, 1);
  assert.equal(d.funnel.returnedWithin7, 0);
});

test("free course without purchases has no money", () => {
  const d = buildDashboard([row({})], [], OUTLINE, NOW);
  assert.deepEqual(d.summary.money, []);
  assert.equal(d.summary.paidPurchases, 0);
});

test("filter and sort", () => {
  const d = buildDashboard(
    [row({ user_id: "1", name: "Zed", email: "z@x.com", learned_ids: ["a"] }), row({ user_id: "2", name: "Ana", email: "ana@x.com" }), row({ user_id: "3", name: null, email: "m@x.com", completed_at: null })],
    [],
    OUTLINE,
    NOW,
  );
  assert.deepEqual(filterStudents(d.students, " ANA ").map((s) => s.userId), ["2"]);
  assert.deepEqual(sortStudents(d.students, "name", "asc").map((s) => s.userId), ["3", "2", "1"]);
  assert.deepEqual(sortStudents(d.students, "progressPercent", "desc").map((s) => s.userId), ["1", "2", "3"]);
});

test("sortStudents keeps nulls last in both directions", () => {
  const d = buildDashboard([row({ user_id: "1", completed_at: "2026-12-01T00:00:00Z" }), row({ user_id: "2" })], [], OUTLINE, NOW);
  assert.deepEqual(sortStudents(d.students, "completedAt", "asc").map((s) => s.userId), ["1", "2"]);
  assert.deepEqual(sortStudents(d.students, "completedAt", "desc").map((s) => s.userId), ["1", "2"]);
});

test("CSV escapes quotes, commas, newlines and formulas", () => {
  const d = buildDashboard([row({ user_id: "1", name: 'Ana "A", Jr', email: "=cmd@x.com" })], [], OUTLINE, NOW);
  const csv = studentsToCsv(d.students);
  const [header, line] = csv.split("\r\n");
  assert.ok(header.startsWith("name,email,"));
  assert.ok(line.startsWith('"Ana ""A"", Jr","\'=cmd@x.com"') || line.startsWith('"Ana ""A"", Jr",\'=cmd@x.com'));
  assert.ok(csv.endsWith("\r\n"));
});

test("CSV prints purchase amount in units", () => {
  const purchases: PurchaseSourceRow[] = [{ user_id: "1", amount_cents: 4990, currency: "BRL", status: "paid", purchased_at: null, refunded_at: null, created_at: "2026-12-01T00:00:00Z" }];
  const csv = studentsToCsv(buildDashboard([row({ user_id: "1" })], purchases, OUTLINE, NOW).students);
  assert.ok(csv.includes(",49.90,BRL,paid"));
});
