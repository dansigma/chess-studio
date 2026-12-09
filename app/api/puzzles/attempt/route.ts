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
//
// Replay farming (SIG-1734 review): in rated/streak/rush modes an attempt
// on a puzzle the account already attempted scores nothing — the stored
// history (capped at 20 entries) and the puzzle_seen ledger (written here
// on every scored attempt, so it cannot be evicted) are both checked, and
// a repeat returns the stored progress unchanged with `replay: true`.
// Daily keeps its own once-per-day rule in applyResult, and mistakes
// practice re-shows puzzles by design, so both modes are exempt.
//
// Mode/session claims are not trusted either (review): a daily claim must
// name today's daily puzzle, and rushBest can grow by at most one per
// scored attempt (see the sessionScore clamp in the write loop).
//
// SIG-1759: the opponent-move intro (`initialFen`/`lastMove`) is display
// only — the trainer animates it, then plays from `fen`. This replay still
// starts at `fen` with the solver moves, unchanged. The Streak/Rush
// hint/solution limits are likewise consistent with scoring here: a Rush
// solution claim arrives as an empty move list, which validateAttemptMoves
// scores as failed (never better than a miss), and a `hinted` claim only
// ever reduces XP through applyResult.
//
// Concurrency: the progress write is a compare-and-swap on `updated_at`
// (insert-if-absent for the first row, PK-conflict retry across tabs).
// A lost race re-reads and re-scores from the fresh row a few times
// instead of overwriting the other writer.
import { NextRequest, NextResponse } from "next/server";
import { createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { tooManyRequests } from "@/src/lib/rate-limit-response";
import { readCapped, UpstreamPayloadTooLargeError } from "@/src/lib/read-capped";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createServerSupabase } from "@/src/lib/supabase/server";
import {
  applyResult,
  compilePuzzle,
  dailyPuzzle,
  emptyProgress,
  isPuzzleMode,
  normalizeProgress,
  validateAttemptMoves,
  type CompiledPuzzle,
} from "@/src/puzzles/engine";
import type { PuzzleModeAttempt } from "@/src/puzzles/types";
import { localDayKey } from "@/src/puzzles/activity";
import { PUZZLES } from "@/src/puzzles/puzzle-data";
import { fetchPuzzleRowById } from "@/src/puzzles/puzzle-store";
import { queryTableFirst } from "@/src/puzzles/served-catalog";

const limiter = createRouteLimiter({ limit: 120, windowMs: 60_000, bindingName: "RL_60_MIN" });

const PUZZLE_ID_RE = /^[a-zA-Z0-9-]{1,80}$/;
const MAX_PLAYED_MOVES = 64;
const MAX_WRITE_ATTEMPTS = 3;
// An attempt body is a puzzle id, a mode, at most 64 short UCI strings and
// a few scalars — anything near this cap is not an attempt.
const MAX_REQUEST_BYTES = 8 * 1024;
const MAX_ATTEMPT_MS = 600_000;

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

// Best-effort: the scored progress write already landed, so a seen-ledger
// failure must not fail the attempt (the history half of the replay guard
// still covers repeats until the ledger catches up on a later attempt).
async function recordSeenAttempt(
  service: NonNullable<ReturnType<typeof createServiceSupabase>>,
  userId: string,
  puzzleId: string,
): Promise<void> {
  // puzzle_seen is an insert-only ledger with no UPDATE policy, so a plain
  // insert is the write shape (an upsert would need an update path);
  // a 23505 PK conflict just means the attempt was already recorded
  // (the client records seen too, and tabs race) — that is success here.
  const { error } = await service.from("puzzle_seen").insert({ user_id: userId, puzzle_id: puzzleId });
  if (error && error.code !== "23505") {
    console.warn("[puzzles/attempt] seen record failed", { error });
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

  let parsed: unknown;
  try {
    parsed = JSON.parse(await readCapped(request, MAX_REQUEST_BYTES));
  } catch (error) {
    return error instanceof UpstreamPayloadTooLargeError
      ? NextResponse.json({ error: "Attempt body too large." }, { status: 413 })
      : NextResponse.json({ error: "Invalid attempt." }, { status: 400 });
  }
  const body = record(parsed);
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

  // SIG-1734 review: `mode` is client-supplied, so a daily claim must name
  // the daily puzzle for the client's day, or any puzzle could be scored
  // as the daily. The expected id is resolved over the exact pool GET
  // /api/puzzles serves for the trainer's bare catalog request (shared
  // loader, so the two cannot drift when the puzzles table is populated),
  // and the date is matched tolerantly — server today ±1 day plus the
  // client's own time-zone date — so a puzzle loaded before midnight and
  // submitted after it still scores. The once-per-day scoring guard in
  // applyResult bounds this to one daily credit per day regardless.
  // Other modes need no puzzle/mode correspondence: rated/streak/rush give
  // at most a rated attempt's rating/XP, and mistakes awards none at all.
  if (mode === "daily") {
    let servedItems: CompiledPuzzle[];
    try {
      servedItems = (await queryTableFirst({})).items;
    } catch (error) {
      console.error("[puzzles/attempt] served catalog load failed", { error });
      return NextResponse.json({ error: "Puzzle attempts are unavailable right now." }, { status: 503 });
    }
    const now = Date.now();
    const candidates = new Set<string>();
    for (const offsetMs of [-86_400_000, 0, 86_400_000]) {
      const expected = dailyPuzzle(servedItems, now + offsetMs);
      if (expected) {
        candidates.add(expected.id);
      }
    }
    const clientTimeZone = validTimeZone(body.timeZone);
    if (clientTimeZone) {
      const expected = dailyPuzzle(servedItems, Date.parse(`${localDayKey(now, clientTimeZone)}T12:00:00Z`));
      if (expected) {
        candidates.add(expected.id);
      }
    }
    if (!candidates.has(puzzle.id)) {
      return NextResponse.json({ error: "Puzzle is not today's daily." }, { status: 400 });
    }
  }

  const validation = validateAttemptMoves(puzzle, moves as string[]);
  if (validation.kind === "invalid") {
    return NextResponse.json({ error: "Invalid attempt moves." }, { status: 400 });
  }
  const success = validation.kind === "solved";

  // Cap the client-reported duration before it feeds the day/motif time
  // totals: one attempt cannot honestly burn more than this, and an
  // unbounded claim would poison those counters (the XP speed factor is
  // already neutral at such values, and history display clamps separately).
  const ms =
    typeof body.ms === "number" && Number.isFinite(body.ms) && body.ms >= 0
      ? Math.min(body.ms, MAX_ATTEMPT_MS)
      : null;
  const clientSessionScore =
    typeof body.sessionScore === "number" && Number.isFinite(body.sessionScore)
      ? Math.min(10_000, Math.max(0, Math.round(body.sessionScore)))
      : 0;
  const attempt: PuzzleModeAttempt = {
    id: puzzle.id,
    mode,
    success,
    puzzleRating: puzzle.rating,
    sessionScore: clientSessionScore,
    now: Date.now(),
    themes: puzzle.themes,
    ms,
    hinted: body.hinted === true,
    solverMoves: Math.ceil(puzzle.uci.length / 2),
    unrated: body.unrated === true,
    timeZone: validTimeZone(body.timeZone),
  };

  // Replay guard (see header): rated/streak/rush attempts on an already
  // attempted puzzle score nothing. Both halves are evaluated inside the
  // write loop below against fresh state.
  const scoredMode = mode === "rated" || mode === "streak" || mode === "rush";

  const unavailable = () =>
    NextResponse.json({ error: "Puzzle attempts are unavailable right now." }, { status: 503 });

  for (let writeAttempt = 0; writeAttempt < MAX_WRITE_ATTEMPTS; writeAttempt += 1) {
    const { data: row, error: readError } = await service
      .from("puzzle_progress")
      .select("data, updated_at")
      .eq("user_id", user.id)
      .maybeSingle();
    if (readError) {
      console.error("[puzzles/attempt] progress read failed", { error: readError });
      return unavailable();
    }
    const progress = row ? normalizeProgress(row.data) : emptyProgress();

    // The seen ledger is re-queried on every iteration: a concurrent first
    // attempt from another tab that won the write race (and recorded seen)
    // turns this retry into a replay instead of a second scoring.
    let seenBefore = false;
    if (scoredMode) {
      const { data: seenRow, error: seenError } = await service
        .from("puzzle_seen")
        .select("puzzle_id")
        .eq("user_id", user.id)
        .eq("puzzle_id", puzzle.id)
        .maybeSingle();
      if (seenError) {
        console.warn("[puzzles/attempt] seen lookup failed; relying on history", { error: seenError });
      } else {
        seenBefore = seenRow !== null;
      }
    }

    if (
      scoredMode &&
      (seenBefore ||
        progress.history.some((entry) => entry.id === puzzle.id && entry.mode !== "daily"))
    ) {
      return NextResponse.json(
        { progress, success, replay: true },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    attempt.now = Date.now();
    // SIG-1734 review: sessionScore is client-supplied and applyResult
    // feeds it straight into rushBest, so one rush attempt could claim an
    // arbitrary record. Cap its growth to what one more solved puzzle in
    // the session can honestly add over the stored record — honest
    // sequential scoring tracks the claim exactly (each scored solve
    // raises the stored record by at most one), while a forged claim
    // moves the record by one attempt's worth. Streak records need no
    // such guard: bestStreak derives from the server-side streak counter.
    attempt.sessionScore =
      mode === "rush" ? Math.min(clientSessionScore, progress.rushBest + 1) : clientSessionScore;
    const next = applyResult(progress, attempt);
    if (next === progress) {
      return NextResponse.json(
        { progress, success, replay: false },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    const data = JSON.parse(JSON.stringify(next));
    const updatedAt = new Date().toISOString();
    if (row) {
      const { data: updated, error: writeError } = await service
        .from("puzzle_progress")
        .update({ data, updated_at: updatedAt })
        .eq("user_id", user.id)
        .eq("updated_at", row.updated_at)
        .select("user_id");
      if (writeError) {
        console.error("[puzzles/attempt] progress write failed", { error: writeError });
        return unavailable();
      }
      if (!updated || updated.length === 0) {
        continue;
      }
    } else {
      const { error: insertError } = await service
        .from("puzzle_progress")
        .insert({ user_id: user.id, data, updated_at: updatedAt });
      if (insertError) {
        if (insertError.code !== "23505") {
          console.error("[puzzles/attempt] progress insert failed", { error: insertError });
          return unavailable();
        }
        continue;
      }
    }

    if (scoredMode) {
      await recordSeenAttempt(service, user.id, puzzle.id);
    }
    return NextResponse.json(
      { progress: next, success, replay: false },
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  return NextResponse.json(
    { error: "Progress changed concurrently; please retry." },
    { status: 409 },
  );
}
