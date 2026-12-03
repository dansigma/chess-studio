// SIG-1648: leaderboard data access. Opt-in: joining creates a pseudonym row,
// leaving deletes it. Rankings only ever contain opted-in nicknames.
import type { createBrowserSupabase } from "@/src/lib/supabase/client";
import type { LeaderboardPeriod } from "./points";

type Client = NonNullable<ReturnType<typeof createBrowserSupabase>>;

export type LeaderboardRow = { place: number; nickname: string; points: number; mine: boolean };

export async function loadLeaderboard(
  client: Client, courseId: string, chapterId: string | null, period: LeaderboardPeriod,
): Promise<LeaderboardRow[] | null> {
  const { data, error } = await client.rpc("course_leaderboard", {
    p_course_id: courseId, p_chapter_id: chapterId, p_period: period,
  });
  if (error) return null;
  return (data ?? []).map((row) => ({
    place: Number(row.place), nickname: row.nickname, points: Number(row.points), mine: row.mine,
  }));
}

/** The caller's nickname, `null` when not joined, `undefined` on error. */
export async function loadMyNickname(client: Client): Promise<string | null | undefined> {
  const { data, error } = await client.from("course_leaderboard_members").select("nickname").maybeSingle();
  if (error) return undefined;
  return data?.nickname ?? null;
}

export async function joinLeaderboard(client: Client, userId: string, nickname: string): Promise<boolean> {
  const existing = await loadMyNickname(client);
  if (existing === undefined) return false;
  if (existing === null) {
    const { error } = await client.from("course_leaderboard_members").insert({ nickname });
    return !error;
  }
  const { error } = await client.from("course_leaderboard_members").update({ nickname }).eq("user_id", userId);
  return !error;
}

export async function leaveLeaderboard(client: Client, userId: string): Promise<boolean> {
  const { error } = await client.from("course_leaderboard_members").delete().eq("user_id", userId);
  return !error;
}
