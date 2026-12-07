// SIG-1655: pure aggregation for the admin course dashboard. The server
// action feeds raw rows from the service-role SQL functions
// (admin_course_students / admin_course_purchases, plus the SIG-1688
// admin_course_study_milestones when its migration is applied) through
// `buildDashboard`; nothing here touches the network, so every rule is
// unit-tested.

export type OutlineChapter = { id: string; title: string; variations: Array<{ id: string; title: string }> };

export type StudentSourceRow = {
  user_id: string;
  email: string | null;
  name: string | null;
  first_opened_at: string | null;
  completed_at: string | null;
  last_activity_at: string | null;
  learned_ids: string[];
  started_ids: string[];
  access_type: string;
};

/** SIG-1688: one row per student who has any study event in the course. */
export type StudyMilestoneSourceRow = {
  user_id: string;
  first_train_at: string | null;
  first_review_at: string | null;
};

export type PurchaseSourceRow = {
  user_id: string;
  amount_cents: number;
  currency: string;
  status: string;
  purchased_at: string | null;
  refunded_at: string | null;
  created_at: string;
};

export type AccessType = "free" | "subscription" | "purchase";

export type DashboardStudent = {
  userId: string;
  name: string;
  email: string;
  firstOpenedAt: string | null;
  lastActivityAt: string | null;
  completedAt: string | null;
  progressPercent: number;
  linesLearned: number;
  accessType: AccessType;
  purchaseAmountCents: number | null;
  purchaseCurrency: string | null;
  purchaseStatus: string | null;
};

export type WeekBucket = { weekStart: string; count: number };
export type MoneyTotals = { currency: string; grossCents: number; refundedCents: number };

export type CourseDashboard = {
  totalLines: number;
  summary: {
    students: number;
    active7: number;
    active30: number;
    completed: number;
    averageProgress: number;
    paidPurchases: number;
    refundedPurchases: number;
    money: MoneyTotals[];
  };
  newStudentsPerWeek: WeekBucket[];
  purchasesPerWeek: WeekBucket[];
  students: DashboardStudent[];
  chapters: Array<{ id: string; title: string; reached: number; lines: number }>;
  funnel: {
    opened: number;
    learnedFirst: number;
    trainedFirst: number;
    reviewedFirst: number;
    half: number;
    completed: number;
    /** Trained students whose first review came 0–7 days after their first training; denominator is `trainedFirst`. */
    returnedWithin7: number;
  };
};

export const DASHBOARD_WEEKS = 12;
const DAY_MS = 86_400_000;
const REFUND_STATUSES = new Set(["refunded", "chargeback"]);

export function parseOutline(raw: unknown): OutlineChapter[] {
  if (!Array.isArray(raw)) return [];
  const chapters: OutlineChapter[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const chapter = item as Record<string, unknown>;
    const variations = Array.isArray(chapter.variations) ? chapter.variations : [];
    chapters.push({
      id: typeof chapter.id === "string" ? chapter.id : "",
      title: typeof chapter.title === "string" ? chapter.title : "",
      variations: variations
        .filter((v): v is Record<string, unknown> => Boolean(v) && typeof v === "object")
        .filter((v) => typeof v.id === "string")
        .map((v) => ({ id: v.id as string, title: typeof v.title === "string" ? v.title : "" })),
    });
  }
  return chapters;
}

export function progressPercent(learned: number, total: number): number {
  if (total <= 0 || learned <= 0) return 0;
  return Math.min(100, Math.round((learned / total) * 100));
}

/** True when `iso` falls within the last `days` days (inclusive of now, never future-dated by more than a day). */
export function isActiveWithin(iso: string | null, now: Date, days: number): boolean {
  if (!iso) return false;
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return false;
  const age = now.getTime() - time;
  return age >= -DAY_MS && age <= days * DAY_MS;
}

/** UTC Monday 00:00 of the week containing `date`, as YYYY-MM-DD. */
export function weekStart(date: Date): string {
  const day = (date.getUTCDay() + 6) % 7;
  const monday = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - day));
  return monday.toISOString().slice(0, 10);
}

/** Oldest-first buckets for the last `weeks` weeks (current week included); older dates are ignored. */
export function weeklyBuckets(isoDates: ReadonlyArray<string | null>, now: Date, weeks = DASHBOARD_WEEKS): WeekBucket[] {
  const current = Date.parse(`${weekStart(now)}T00:00:00Z`);
  const buckets: WeekBucket[] = [];
  for (let i = weeks - 1; i >= 0; i -= 1) {
    buckets.push({ weekStart: new Date(current - i * 7 * DAY_MS).toISOString().slice(0, 10), count: 0 });
  }
  const index = new Map(buckets.map((bucket, i) => [bucket.weekStart, i]));
  for (const iso of isoDates) {
    if (!iso) continue;
    const time = Date.parse(iso);
    if (Number.isNaN(time)) continue;
    const at = index.get(weekStart(new Date(time)));
    if (at !== undefined) buckets[at].count += 1;
  }
  return buckets;
}

/** Mean of per-student progress percents, rounded; shared with the courses overview (SIG-1656). */
export function averageProgress(progressSum: number, students: number): number {
  return students <= 0 ? 0 : Math.round(progressSum / students);
}

/** Completed / students as a whole percent; shared with the courses overview (SIG-1656). */
export function completionRate(completed: number, students: number): number {
  return students <= 0 ? 0 : Math.round((completed / students) * 100);
}

function toAccessType(value: string): AccessType {
  return value === "purchase" || value === "subscription" ? value : "free";
}

function purchaseRank(status: string): number {
  return status === "paid" ? 3 : status === "pending" ? 1 : 2;
}

export function buildDashboard(
  rows: ReadonlyArray<StudentSourceRow>,
  purchases: ReadonlyArray<PurchaseSourceRow>,
  outlineRaw: unknown,
  now: Date,
  milestones: ReadonlyArray<StudyMilestoneSourceRow> = [],
): CourseDashboard {
  const outline = parseOutline(outlineRaw);
  const lineIds = new Set(outline.flatMap((chapter) => chapter.variations.map((v) => v.id)));
  const totalLines = lineIds.size;

  const bestPurchase = new Map<string, PurchaseSourceRow>();
  for (const purchase of purchases) {
    const current = bestPurchase.get(purchase.user_id);
    if (!current || purchaseRank(purchase.status) > purchaseRank(current.status)) {
      bestPurchase.set(purchase.user_id, purchase);
    }
  }

  const students: DashboardStudent[] = rows.map((row) => {
    const learned = row.learned_ids.filter((id) => lineIds.has(id)).length;
    const purchase = bestPurchase.get(row.user_id);
    const percent = row.completed_at ? 100 : progressPercent(learned, totalLines);
    return {
      userId: row.user_id,
      name: row.name ?? "",
      email: row.email ?? "",
      firstOpenedAt: row.first_opened_at,
      lastActivityAt: row.last_activity_at,
      completedAt: row.completed_at,
      progressPercent: percent,
      linesLearned: learned,
      accessType: toAccessType(row.access_type),
      purchaseAmountCents: purchase ? purchase.amount_cents : null,
      purchaseCurrency: purchase ? purchase.currency : null,
      purchaseStatus: purchase ? purchase.status : null,
    };
  });

  // "Student" = opened the course at least once.
  const enrolled = students.filter((student) => student.firstOpenedAt !== null);
  const progressSum = enrolled.reduce((sum, student) => sum + student.progressPercent, 0);

  const moneyByCurrency = new Map<string, MoneyTotals>();
  let paidPurchases = 0;
  let refundedPurchases = 0;
  for (const purchase of purchases) {
    const refunded = REFUND_STATUSES.has(purchase.status);
    if (purchase.status !== "paid" && !refunded) continue;
    if (refunded) refundedPurchases += 1;
    else paidPurchases += 1;
    const totals = moneyByCurrency.get(purchase.currency) ?? { currency: purchase.currency, grossCents: 0, refundedCents: 0 };
    totals.grossCents += purchase.amount_cents;
    if (refunded) totals.refundedCents += purchase.amount_cents;
    moneyByCurrency.set(purchase.currency, totals);
  }

  // SIG-1688: study milestones only count for students in the opened
  // (enrolled) set, so every funnel step stays <= 100% of "opened". Invalid
  // timestamps count as absent; duplicate rows keep the earliest time.
  // reviewedFirst does not require a training: Learn already schedules moves
  // for review, so a student can review without ever opening Train. Each
  // step is a share of "opened", not of the previous step.
  const enrolledIds = new Set(enrolled.map((student) => student.userId));
  const milestoneByUser = new Map<string, { train: number | null; review: number | null }>();
  for (const milestone of milestones) {
    if (!enrolledIds.has(milestone.user_id)) continue;
    const parse = (iso: string | null): number | null => {
      if (!iso) return null;
      const time = Date.parse(iso);
      return Number.isNaN(time) ? null : time;
    };
    const train = parse(milestone.first_train_at);
    const review = parse(milestone.first_review_at);
    const current = milestoneByUser.get(milestone.user_id) ?? { train: null, review: null };
    milestoneByUser.set(milestone.user_id, {
      train: train === null ? current.train : current.train === null ? train : Math.min(current.train, train),
      review: review === null ? current.review : current.review === null ? review : Math.min(current.review, review),
    });
  }
  let trainedFirst = 0;
  let reviewedFirst = 0;
  let returnedWithin7 = 0;
  for (const milestone of milestoneByUser.values()) {
    if (milestone.train !== null) trainedFirst += 1;
    if (milestone.review !== null) reviewedFirst += 1;
    if (
      milestone.train !== null &&
      milestone.review !== null &&
      milestone.review - milestone.train >= 0 &&
      milestone.review - milestone.train <= 7 * DAY_MS
    ) {
      returnedWithin7 += 1;
    }
  }

  const startedBy = rows.map((row) => new Set(row.started_ids.concat(row.learned_ids)));
  const chapters = outline.map((chapter) => {
    const ids = chapter.variations.map((v) => v.id);
    const reached = startedBy.filter((started) => ids.some((id) => started.has(id))).length;
    return { id: chapter.id, title: chapter.title, reached, lines: ids.length };
  });

  return {
    totalLines,
    summary: {
      students: enrolled.length,
      active7: enrolled.filter((s) => isActiveWithin(s.lastActivityAt ?? s.firstOpenedAt, now, 7)).length,
      active30: enrolled.filter((s) => isActiveWithin(s.lastActivityAt ?? s.firstOpenedAt, now, 30)).length,
      completed: enrolled.filter((s) => s.completedAt !== null).length,
      averageProgress: averageProgress(progressSum, enrolled.length),
      paidPurchases,
      refundedPurchases,
      money: [...moneyByCurrency.values()],
    },
    newStudentsPerWeek: weeklyBuckets(enrolled.map((s) => s.firstOpenedAt), now),
    purchasesPerWeek: weeklyBuckets(
      purchases.filter((p) => p.status === "paid" || REFUND_STATUSES.has(p.status)).map((p) => p.purchased_at ?? p.created_at),
      now,
    ),
    students,
    chapters,
    funnel: {
      opened: enrolled.length,
      learnedFirst: enrolled.filter((s) => s.linesLearned >= 1 || s.completedAt !== null).length,
      trainedFirst,
      reviewedFirst,
      half: enrolled.filter((s) => s.progressPercent >= 50).length,
      completed: enrolled.filter((s) => s.completedAt !== null).length,
      returnedWithin7,
    },
  };
}

export type StudentSortKey = "name" | "email" | "firstOpenedAt" | "lastActivityAt" | "progressPercent" | "linesLearned" | "completedAt" | "accessType" | "purchaseAmountCents";

export function filterStudents(students: ReadonlyArray<DashboardStudent>, query: string): DashboardStudent[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...students];
  return students.filter((s) => s.name.toLowerCase().includes(needle) || s.email.toLowerCase().includes(needle));
}

/** Stable sort; nulls always last regardless of direction. */
export function sortStudents(students: ReadonlyArray<DashboardStudent>, key: StudentSortKey, direction: "asc" | "desc"): DashboardStudent[] {
  const sign = direction === "asc" ? 1 : -1;
  return students
    .map((student, index) => ({ student, index }))
    .sort((a, b) => {
      const av = a.student[key];
      const bv = b.student[key];
      if (av === null && bv === null) return a.index - b.index;
      if (av === null) return 1;
      if (bv === null) return -1;
      const cmp = typeof av === "number" && typeof bv === "number" ? av - bv : String(av).localeCompare(String(bv));
      return cmp === 0 ? a.index - b.index : cmp * sign;
    })
    .map((entry) => entry.student);
}

export function csvCell(value: string | number | null): string {
  if (value === null) return "";
  let text = String(value);
  // Spreadsheet formula injection: names and e-mails are user-controlled.
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export const CSV_HEADER = [
  "name",
  "email",
  "first_opened_at",
  "last_activity_at",
  "progress_percent",
  "lines_learned",
  "completed_at",
  "access_type",
  "purchase_amount",
  "purchase_currency",
  "purchase_status",
] as const;

export function studentsToCsv(students: ReadonlyArray<DashboardStudent>): string {
  const lines = [CSV_HEADER.join(",")];
  for (const s of students) {
    lines.push(
      [
        s.name,
        s.email,
        s.firstOpenedAt,
        s.lastActivityAt,
        s.progressPercent,
        s.linesLearned,
        s.completedAt,
        s.accessType,
        s.purchaseAmountCents === null ? null : (s.purchaseAmountCents / 100).toFixed(2),
        s.purchaseCurrency,
        s.purchaseStatus,
      ]
        .map(csvCell)
        .join(","),
    );
  }
  return `${lines.join("\r\n")}\r\n`;
}
