# SIG-1673 — Leningrad Dutch end-to-end test report

Comparing the AI-generated Leningrad Dutch chapter (`1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Nf3 Bg7`,
profile **prática**, playing Black) against the human-written reference chapter, for two
test courses: beginner (u1600) and advanced (2000+).

> **Status: skeleton.** Every result below is a TODO placeholder to fill after the real
> generation runs in production. Do not replace TODOs with estimates.
>
> Real inputs and outputs (reference PGN, exported report JSONs, comparison output) live in
> the gitignored `/course-chapter-data/` directory and are never committed. This file is the
> only committed artifact of the test.

## Setup

- Date of run: TODO
- Generator deployment / commit: TODO
- LLM model (provider config `COURSE_CHAPTER_MODEL` / `ASK_MASTER_MODEL`): TODO
- Root line: `1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Nf3 Bg7`
- Side taught: Black · Profile: prática (`pratica`)
- Courses used (ids are fine to record; titles optional): u1600 = TODO · 2000+ = TODO
- Budget preset used in the generator: TODO (expected: medium)
- Exported report files: `course-chapter-data/leningrad-u1600-report.json`, `course-chapter-data/leningrad-2000plus-report.json` (TODO: confirm after export)
- Reference PGN: `course-chapter-data/leningrad-reference.pgn` (TODO: record games/moves parsed by the compare script)

### How the run was produced (production, admin account)

1. Open `/courses/admin/ai-chapter` signed in as admin.
2. Select (or create) the test course — Black, level beginner for u1600 / advanced for 2000+.
3. Root line `1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Nf3 Bg7`, profile **Prática**, budget **Médio**.
4. **Gerar capítulo** and wait for "Ready for review" ("Pronto para revisão").
5. Click **Exportar relatório (JSON)** ("Export report (JSON)") and save the downloads as
   the two files above. The on-screen run-metrics summary is also recorded in each export
   (`metrics` field); the workspace keeps it after reloads.

## Coverage per level

Filled from the compare script output (`course-chapter-data/leningrad-compare.md`, generated
by the command in [Reproduce](#reproduce)). Moves only — no reference comment text.

| Level | Generated moves | Matched in reference | Reference-only | Generated-only | Root games (Base XD) |
| --- | --- | --- | --- | --- | --- |
| u1600 (beginner) | TODO | TODO | TODO | TODO | TODO |
| 2000+ (advanced) | TODO | TODO | TODO | TODO | TODO |

### White deviations

Deviations the generator found (examples to verify against reality, not results):
5.Bg5, 5.Bf4, 5.e3, 6.e3, 6.Bf4…

- u1600 found: TODO (paste the compare script's deviation list)
- 2000+ found: TODO
- In the reference but missing from both generated chapters: TODO
- Generated but absent from the reference (judge: useful or noise?): TODO

### Elo below 1800 — decision needed

Base XD only keeps games where at least one player is ≥1800 or unrated, so the u1600 tree
may rest on very few games. The export records `stats.rootGames` (games reaching the root
position) and per-move `games`/`share`, and the compare header prints the root game count.

- u1600 root games: TODO
- Thinnest position still expanded (move, games): TODO
- Decision (keep u1600 as-is / raise the band / accept thin data with the pack's
  approximate phrasing): TODO — Danilo

## Traps

Examples to verify against the generated trap list and the reference (moves only):
7.Ne5?, 11.Nxe4? …

| Level | Traps generated | …of which present in reference | Notable reference traps we miss |
| --- | --- | --- | --- |
| u1600 | TODO | TODO | TODO |
| 2000+ | TODO | TODO | TODO |

- Trap list with Maia % and eval loss per level: TODO (from the compare script's trap tables)
- Reference mistakes: the compare script lists every reference move marked `?` / `??`
  (or `$2` / `$4`) after the root, and whether we generated it as a trap. Opponent
  mistakes we miss there are the main trap-coverage gap: TODO
- Maia floor note: browser Maia starts at Elo 1800, so u1600 (and 1600–2000) trap
  probabilities are likely underestimated — see `LEVEL_MAIA_ELO` in
  `src/lib/courses/ai-chapter/types.ts`. Consider whether trap coverage at u1600 is meaningful.

## Comment quality

### Automatic validation

| Level | Passed first try | Regenerated | Still failing (`needsReview`) | Total |
| --- | --- | --- | --- | --- |
| u1600 | TODO | TODO | TODO | TODO |
| 2000+ | TODO | TODO | TODO | TODO |

(From `metrics.validation` / `validation` in each export JSON; x/y = passed+regenerated over total.)

### Human rating (Danilo, 1–5)

Fill from the rating sheets in the compare output (20 comments per level, stratified across
trunk / deviations / traps, deterministic seed). Columns: clarity, idea explained, tone.

| # | Level | Move | Role | Comment | Clarity (1–5) | Idea (1–5) | Tone (1–5) |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | TODO | TODO | TODO | TODO | | | |
| 2 | TODO | TODO | TODO | TODO | | | |
| … | | | | | | | |

- Average clarity / idea / tone per level: TODO
- Worst-scoring comments and what to fix in the style guide or prompt: TODO
- Any comment that cites numbers/moves the checker should have caught: TODO

## Cost and time per stage

From the on-screen metrics summary / `metrics` in each export. Times are wall-clock ms.
Costs are null when the provider reported no cost and no per-model price is configured
(`COURSE_CHAPTER_MODEL_PRICES`); never estimate them here.

| Stage | u1600 | 2000+ |
| --- | --- | --- |
| Tree | TODO ms | TODO ms |
| Traps | TODO ms | TODO ms |
| Writing | TODO ms | TODO ms |
| Validation | TODO ms | TODO ms |
| Regeneration | TODO ms | TODO ms |
| LLM calls | TODO | TODO |
| Prompt tokens | TODO | TODO |
| Completion tokens | TODO | TODO |
| Cost | TODO | TODO |

## Thresholds to tune

Current values at the time of writing (the export JSON repeats the exact values used, under
`thresholds`). Sources: `src/lib/courses/ai-chapter/types.ts`,
`src/lib/courses/ai-chapter/chapter-lines.ts` (budget presets),
`src/lib/courses/ai-chapter/traps.ts` (trap config resolution).

| Threshold | Meaning | Current value | Source |
| --- | --- | --- | --- |
| Minimum share (`minOpponentShare`) | Opponent moves below this share of the position's games are dropped | 0.05 (5%) | `DEFAULT_MIN_OPPONENT_SHARE` |
| Minimum games (`minGames`) | Positions with fewer Base XD games are out of theory | 20 | `DEFAULT_MIN_GAMES` |
| Minimum practical games (`minPracticalGames`) | Games a move needs for its DB result to count | 10 | `DEFAULT_MIN_PRACTICAL_GAMES` |
| Maia probability (`minMaiaProb`, pratica) | Minimum probability at the audience's Maia Elo for a trap | 0.05 (5%) | `COURSE_PROFILE_TRAP_CONFIG.pratica` |
| Trap loss (`minExpectedScoreLoss`) | Minimum opponent expected-score loss for a trap | 0.10 | `DEFAULT_TRAP_LOSS_THRESHOLD` = `ERROR_REGRET_THRESHOLD` |
| Trap caps (pratica) | Max trap branches per chapter / per position | 8 / 2 | `COURSE_PROFILE_TRAP_CONFIG.pratica` |
| Refutation length (`maxRefutationPlies`) | Max plies shown after a trap move | 6 | `DEFAULT_MAX_REFUTATION_PLIES` |
| Budget (medium preset) | Depth / nodes / exported lines cap | 12 / 180 / 20 | `CHAPTER_BUDGET_PRESETS.medium` |
| Concession (pratica) | Max centipawn loss accepted for our reply | 60 cp | `COURSE_PROFILE_CONCESSION_CP.pratica` |
| Engine settings | Stockfish depth / MultiPV, Maia candidate moves | 18 / 5, 5 | `DEFAULT_STOCKFISH_DEPTH` / `DEFAULT_STOCKFISH_LINES`, `DEFAULT_MAIA_LINES` |

Tuning decisions after seeing coverage above (which knob, which direction, why): TODO

## Decision

- Ship / iterate / block AI chapters for which audiences? TODO — Danilo
- Follow-ups (threshold changes, prompt/style-guide fixes, u1600 data question): TODO

## Reproduce

Inputs (gitignored, never committed):

```bash
mkdir -p course-chapter-data
# 1. Run the generator in production for both courses and export the reports:
#    course-chapter-data/leningrad-u1600-report.json
#    course-chapter-data/leningrad-2000plus-report.json
# 2. Place the human reference chapter at:
#    course-chapter-data/leningrad-reference.pgn
```

Comparison (moves only; reference comments are parsed and discarded, never printed):

```bash
node scripts/course-chapter/leningrad-compare.mjs \
  --report course-chapter-data/leningrad-u1600-report.json \
  --report course-chapter-data/leningrad-2000plus-report.json \
  --reference course-chapter-data/leningrad-reference.pgn \
  --out course-chapter-data/leningrad-compare.md
# Without --out the markdown goes to stdout. --seed changes the comment
# sample (default: sig-1673); --sample N changes its size (default: 20).

node --test scripts/course-chapter/leningrad-compare.test.mjs
```

Then copy the numbers into the tables above and fill the rating sheet from the
"Comment rating sheet" sections of `leningrad-compare.md`.
