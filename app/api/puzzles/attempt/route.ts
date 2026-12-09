// SIG-1734: server-side puzzle attempts. The signed-in client sends the
// puzzle id and the solver moves it played; this route derives the outcome
// itself — it recompiles the puzzle (table row first, built-in catalog
// second, mirroring GET /api/puzzles), replays the moves with the same
// judgeMove the trainer uses, and scores the attempt with the same
// applyResult the client uses, against the stored server progress. Rating
// and XP are never accepted from the client, and the only writer of
// `puzzle_progress` rows is this route (service role): direct authenticated
// inserts/updates are revoked by
// supabase/migrations/20261209173400_sig1734_puzzle_progress_server_owned.sql.
//
// Why a route and not a Postgres RPC: validation needs chess move
// generation — SAN→UCI conversion of the stored solution and alternative-
// mate detection both live in chess.js (engine.compilePuzzle/judgeMove).
// SQL has no move generator, so an RPC could not check the move sequence;
// it would have to trust a client-claimed success flag.
import { NextRequest, NextResponse } from "next/server";
import { createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { tooManyRequests } from "@/src/lib/rate-limit-response";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createServerSupabase } from "@/src/lib/supabase/server";
import {
  applyResult,
  compilePuzzle,
  emptyProgress,
  isPuzzleMode,
  normalizeProgress,
  validateAttemptMoves,
  type CompiledPuzzle,
} from "@/src/puzzles/engine";
import type { PuzzleModeAttempt } from "@/src/puzzles/types";
import { PUZZLES } from "@/src/puzzles/puzzle-data";
import { fetchPuzzleRowById } from "@/src/puzzles/puzzle-store";

const limiter = createRouteLimiter({ limit: 120, windowMs: 60_000, bindingName: "RL_60_MIN" });

const PUZZLE_ID_RE = /^[a-zA-Z0-9-]{1,80}$/;
const MAX_PLAYED_MOVES = 64;

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function validTimeZone(value: unknown): string | undefined {
  if (typeof value !== "string" || value.length === 0 || value.length > 64) {
    return undefined;
  }
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: value });
    return value;
  } catch {
    return undefined;
  }
}

async function loadPuzzle(id: string): Promise<{ puzzle: CompiledPuzzle | null; storeError: boolean }> {
  let storeError = false;
  try {
    const row = await fetchPuzzleRowById(id);
    if (row) {
      try {
        return { puzzle: compilePuzzle(row), storeError: false };
      } catch {
        console.warn(`[puzzles/attempt] skipping table row ${row.id} that failed to compile`);
      }
    }
  } catch (error) {
    storeError = true;
    console.error(`[puzzles/attempt] failed to read puzzle ${id}:`, error);
  }
  const puzzle = PUZZLES.find((item) => item.id === id) ?? null;
  return { puzzle, storeError };
}

export async function POST(request: NextRequest) {
  const supabase = await createServerSupabase();
  if (!supabase) {
    return NextResponse.json({ error: "Puzzle attempts are unavailable right now." }, { status: 503 });
  }
  const { data } = await supabase.auth.getUser();
  const user = data?.user;
  if (!user) {
    return NextResponse.json({ error: "Sign in to score puzzle attempts." }, { status: 401 });
  }

  const verdict = await limiter.checkAsync(rateLimitKey("puzzles-attempt", user.id));
  if (!verdict.ok) {
    return tooManyRequests(verdict);
  }

  const body = record(await request.json().catch(() => null));
  if (!body) {
    return NextResponse.json({ error: "Invalid attempt." }, { status: 400 });
  }
  const puzzleId = body.puzzleId;
  const mode = body.mode;
  const moves = body.moves;
  if (
    typeof puzzleId !== "string" ||
    !PUZZLE_ID_RE.test(puzzleId) ||
    typeof mode !== "string" ||
    !isPuzzleMode(mode) ||
    !Array.isArray(moves) ||
    moves.length > MAX_PLAYED_MOVES ||
    moves.some((move) => typeof move !== "string")
  ) {
    return NextResponse.json({ error: "Invalid attempt." }, { status: 400 });
  }

  const service = createServiceSupabase();
  if (!service) {
    return NextResponse.json({ error: "Puzzle attempts are unavailable right now." }, { status: 503 });
  }

  const { puzzle, storeError } = await loadPuzzle(puzzleId);
  if (!puzzle) {
    return NextResponse.json(
      { error: storeError ? "Failed to load puzzle" : "Puzzle not found" },
      { status: storeError ? 503 : 404 },
    );
  }

  const validation = validateAttemptMoves(puzzle, moves as string[]);
  if (validation.kind === "invalid") {
    return NextResponse.json({ error: "Invalid attempt moves." }, { status: 400 });
  }

  const { data: row, error: readError } = await service
    .from("puzzle_progress")
    .select("data")
    .eq("user_id", user.id)
    .maybeSingle();
  if (readError) {
    console.error("[puzzles/attempt] progress read failed", { error: readError });
    return NextResponse.json({ error: "Puzzle attempts are unavailable right now." }, { status: 503 });
  }
  const progress = row ? normalizeProgress(row.data) : emptyProgress();

  const ms =
    typeof body.ms === "number" && Number.isFinite(body.ms) && body.ms >= 0 ? body.ms : null;
  const sessionScore =
    typeof body.sessionScore === "number" && Number.isFinite(body.sessionScore)
      ? Math.min(10_000, Math.max(0, Math.round(body.sessionScore)))
      : 0;
  const attempt: PuzzleModeAttempt = {
    id: puzzle.id,
    mode,
    success: validation.kind === "solved",
    puzzleRating: puzzle.rating,
    sessionScore,
    now: Date.now(),
    themes: puzzle.themes,
    ms,
    hinted: body.hinted === true,
    solverMoves: Math.ceil(puzzle.uci.length / 2),
    unrated: body.unrated === true,
    timeZone: validTimeZone(body.timeZone),
  };
  const next = applyResult(progress, attempt);
  if (next !== progress) {
    const { error: writeError } = await service.from("puzzle_progress").upsert({
      user_id: user.id,
      data: JSON.parse(JSON.stringify(next)),
      updated_at: new Date().toISOString(),
    });
    if (writeError) {
      console.error("[puzzles/attempt] progress write failed", { error: writeError });
      return NextResponse.json({ error: "Puzzle attempts are unavailable right now." }, { status: 503 });
    }
  }
  return NextResponse.json(
    { progress: next, success: attempt.success },
    { headers: { "Cache-Control": "no-store" } },
  );
}
