import type { SiteLocale } from "@/src/i18n/locale";
import type { OverviewFilters } from "@/src/lib/my-games/overview-filters";
import type { PlayerHit, PlayerSource } from "@/src/lib/player-types";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { toJson } from "@/src/lib/supabase/database.types";
import { PLAYER_REPORTS_KEY, PLAYER_REPORTS_OWNER_KEY } from "@/src/lib/local-cache";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type ReportColor = "white" | "black";

export type PlayerReport = {
  id: string;
  name: string;
  accounts: PlayerHit[];
  myColor: ReportColor;
  filters: OverviewFilters;
  gameLimit: number;
  createdAt: number;
  updatedAt: number;
};

export function defaultReportName(
  player: Pick<PlayerHit, "displayName">,
  myColor: ReportColor,
  locale: SiteLocale,
): string {
  const opponentIsWhite = myColor === "black";
  const suffix = locale === "en"
    ? (opponentIsWhite ? "as White" : "as Black")
    : (opponentIsWhite ? "de Brancas" : "de Pretas");
  return `${player.displayName} — ${suffix}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isPlayerSource(value: unknown): value is PlayerSource {
  return value === "lichess" || value === "chesscom" || value === "xadrez-digital" || value === "studio";
}

function readAccount(value: unknown): PlayerHit | null {
  if (
    !isRecord(value) ||
    !isPlayerSource(value.source) ||
    typeof value.id !== "string" || !value.id.trim() ||
    typeof value.username !== "string" || !value.username.trim() ||
    typeof value.displayName !== "string" ||
    typeof value.subtitle !== "string"
  ) {
    return null;
  }
  const { id, source, username, displayName, subtitle, title, inDatabases } = value;
  return {
    id, source, username, displayName, subtitle,
    ...(typeof title === "string" && { title }),
    ...(typeof inDatabases === "boolean" && { inDatabases }),
  };
}

function readFilters(value: unknown): OverviewFilters | null {
  if (!isRecord(value)) {
    return null;
  }
  const { preset, timeClass, color } = value;
  if (
    (preset !== "all" && preset !== "m1" && preset !== "m3" && preset !== "m6" && preset !== "m12") ||
    typeof timeClass !== "string" ||
    (color !== "all" && color !== "white" && color !== "black")
  ) {
    return null;
  }
  return { preset, timeClass, color };
}

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && Number.isFinite(new Date(value).getTime());
}

export function readPlayerReport(value: unknown): PlayerReport | null {
  if (!isRecord(value)) {
    return null;
  }
  const { id, name, accounts, myColor, filters, gameLimit, createdAt, updatedAt } = value;
  if (
    typeof id !== "string" || !UUID.test(id) ||
    typeof name !== "string" || !name.trim() ||
    !Array.isArray(accounts) || accounts.length === 0 ||
    (myColor !== "white" && myColor !== "black") ||
    typeof gameLimit !== "number" || !Number.isInteger(gameLimit) || gameLimit <= 0 || gameLimit > 2_147_483_647 ||
    !isTimestamp(createdAt) || !isTimestamp(updatedAt) || updatedAt < createdAt
  ) {
    return null;
  }
  const validFilters = readFilters(filters);
  if (!validFilters) {
    return null;
  }
  const validAccounts: PlayerHit[] = [];
  for (const account of accounts) {
    const validAccount = readAccount(account);
    if (!validAccount) {
      return null;
    }
    validAccounts.push(validAccount);
  }
  return {
    id: id.toLowerCase(), name: name.trim(), accounts: validAccounts, myColor,
    filters: validFilters, gameLimit, createdAt, updatedAt,
  };
}

export function mergeReports(local: PlayerReport[], remote: PlayerReport[]): PlayerReport[] {
  const byId = new Map<string, PlayerReport>();
  for (const report of [...local, ...remote]) {
    const existing = byId.get(report.id);
    if (!existing || report.updatedAt > existing.updatedAt) {
      byId.set(report.id, report);
    }
  }
  return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}

/**
 * Reports are an account feature: the browser keeps only a cached copy of the
 * signed-in account's list, marked with its owner, so another account (or a
 * guest) on the same browser never reads it.
 */
export function loadLocalReports(owner: string): PlayerReport[] {
  if (typeof window === "undefined") {
    return [];
  }
  try {
    if (window.localStorage.getItem(PLAYER_REPORTS_OWNER_KEY) !== owner) {
      return [];
    }
    const parsed: unknown = JSON.parse(window.localStorage.getItem(PLAYER_REPORTS_KEY) ?? "[]");
    if (!Array.isArray(parsed)) {
      return [];
    }
    return mergeReports(parsed.flatMap((item) => readPlayerReport(item) ?? []), []);
  } catch {
    return [];
  }
}

export function saveLocalReports(reports: PlayerReport[], owner: string): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    window.localStorage.setItem(PLAYER_REPORTS_KEY, JSON.stringify(reports));
    window.localStorage.setItem(PLAYER_REPORTS_OWNER_KEY, owner);
  } catch {
    // The account copy is the source of truth; a full or blocked cache only costs the instant first paint.
  }
}

export async function persistRemoteReport(report: PlayerReport, userId: string): Promise<void> {
  const supabase = createBrowserSupabase();
  if (!supabase) {
    return;
  }
  const { error } = await supabase.from("player_reports").upsert({
    id: report.id,
    user_id: userId,
    name: report.name,
    accounts: toJson(report.accounts),
    my_color: report.myColor,
    filters: toJson(report.filters),
    game_limit: report.gameLimit,
    created_at: new Date(report.createdAt).toISOString(),
    updated_at: new Date(report.updatedAt).toISOString(),
  }, { onConflict: "user_id,id" });
  if (error) throw new Error(`player_reports upsert failed: ${error.message}`);
}

export async function deleteRemoteReport(id: string, userId: string): Promise<void> {
  const supabase = createBrowserSupabase();
  if (supabase) {
    const { error } = await supabase.from("player_reports").delete().eq("user_id", userId).eq("id", id);
    if (error) throw new Error(`player_reports delete failed: ${error.message}`);
  }
}

export async function loadRemoteReports(userId: string): Promise<PlayerReport[]> {
  const supabase = createBrowserSupabase();
  if (!supabase) {
    return [];
  }
  const { data, error } = await supabase.from("player_reports")
    .select("id, name, accounts, my_color, filters, game_limit, created_at, updated_at")
    .eq("user_id", userId)
    .order("updated_at", { ascending: false });
  // A failed read must not look like an empty account: the caller keeps its cached copy.
  if (error || !data) {
    throw new Error(`player_reports list failed: ${error?.message ?? "no data"}`);
  }
  return data.flatMap((row) => readPlayerReport({
    id: row.id,
    name: row.name,
    accounts: row.accounts,
    myColor: row.my_color,
    filters: row.filters,
    gameLimit: row.game_limit,
    createdAt: Date.parse(row.created_at),
    updatedAt: Date.parse(row.updated_at),
  }) ?? []);
}
