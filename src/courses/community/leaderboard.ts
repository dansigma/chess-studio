// SIG-1648 / SIG-1665: leaderboard data access. Opt-in: joining creates a row
// in course_leaderboard_members, leaving deletes it. Display names come from
// public_profiles.
import type { createBrowserSupabase } from "@/src/lib/supabase/client";
import type { LeaderboardPeriod } from "./points";

type Client = NonNullable<ReturnType<typeof createBrowserSupabase>>;

export type LeaderboardRow = { place: number; nickname: string; points: number; mine: boolean };

export type MyLeaderboardState = {
  joined: boolean;
  displayName: string | null;
};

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

/** Caller's opt-in status and public display name, or `undefined` on error. */
export async function loadMyLeaderboardState(client: Client): Promise<MyLeaderboardState | undefined> {
  const [memberRes, profileRes] = await Promise.all([
    client.from("course_leaderboard_members").select("user_id").maybeSingle(),
    client.from("public_profiles").select("display_name").maybeSingle(),
  ]);
  if (memberRes.error || profileRes.error) return undefined;
  return {
    joined: Boolean(memberRes.data),
    displayName: profileRes.data?.display_name ?? null,
  };
}

export async function joinLeaderboard(client: Client, userId: string): Promise<boolean> {
  const { error } = await client.from("course_leaderboard_members").insert({ user_id: userId });
  return !error;
}

export async function leaveLeaderboard(client: Client, userId: string): Promise<boolean> {
  const { error } = await client.from("course_leaderboard_members").delete().eq("user_id", userId);
  return !error;
}
