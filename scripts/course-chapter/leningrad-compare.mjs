// SIG-1673 (epic SIG-1666, step 7/7): compare generated AI chapter exports
// against a human-written reference chapter, BY MOVES ONLY.
//
// Usage:
//   node scripts/course-chapter/leningrad-compare.mjs \
//     --report course-chapter-data/leningrad-u1600-report.json \
//     --report course-chapter-data/leningrad-2000plus-report.json \
//     --reference course-chapter-data/leningrad-reference.pgn \
//     [--out course-chapter-data/leningrad-compare.md] [--seed sig-1673]
//
// The reference PGN may contain many games and variations with comments.
// Comments are discarded while parsing and are NEVER printed: the output
// contains moves, positions and the generated chapters' own comments only.
// Moves are matched by position key (FEN board/turn/castling/en-passant)
// plus SAN, so transpositions between the two chapters match.
import { Chess } from "chess.js";
import { readFile, writeFile } from "node:fs/promises";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const RESULT_TOKENS = new Set(["1-0", "0-1", "1/2-1/2", "½-½", "*"]);
// "?" and "??" (not "!?" / "?!") and their NAGs $2 / $4 mark a mistake in the
// reference; a mistake by the opponent is how a human chapter flags a trap.
const MISTAKE_SUFFIX = /(^|[^!?])\?{1,2}$/;
const MISTAKE_NAGS = new Set([2, 4]);

/** Position identity: board, side to move, castling, en-passant (FEN fields 1-4). */
export function positionKey(fen) {
  return fen.trim().split(/\s+/).slice(0, 4).join(" ");
}

function plyOfFen(fen) {
  const parts = fen.trim().split(/\s+/);
  const fullmove = Number.parseInt(parts[5] ?? "1", 10) || 1;
  return (fullmove - 1) * 2 + (parts[1] === "b" ? 1 : 0);
}

/** "5.Bg5" / "5...Ne4" for `san` played from `parentFen`. */
export function moveLabel(parentFen, san) {
  const parts = parentFen.trim().split(/\s+/);
  const fullmove = Number.parseInt(parts[5] ?? "1", 10) || 1;
  return parts[1] === "b" ? `${fullmove}...${san}` : `${fullmove}.${san}`;
}

function cleanSan(san) {
  return san.replace(/[!?]+$/, "");
}

function sanKey(san) {
  return cleanSan(san).replace(/[+#]+$/, "");
}

/** Play `san` on `board` (tolerating !/? annotations); returns the canonical SAN or null. */
function playSan(board, san) {
  const cleaned = cleanSan(san);
  try {
    return board.move(cleaned).san;
  } catch {
    // Fall through to a lookup among legal moves by annotation-free SAN.
  }
  const legal = board.moves({ verbose: true }).find((m) => sanKey(m.san) === sanKey(cleaned));
  if (!legal) return null;
  try {
    return board.move(legal.lan).san;
  } catch {
    return null;
  }
}

function playUci(board, uci) {
  try {
    return board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci[4] ? { promotion: uci[4] } : {}) }).san;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Reference PGN parsing (moves only; comment text is dropped on the floor)
// ---------------------------------------------------------------------------

function tokenizePgn(text) {
  const tokens = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (ch === "%") {
      const eol = text.indexOf("\n", i);
      i = eol === -1 ? text.length : eol + 1;
      continue;
    }
    if (ch === "[") {
      const end = text.indexOf("]", i);
      if (end === -1) break;
      const inside = text.slice(i + 1, end);
      const header = /^([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\s*$/.exec(inside.trim());
      if (header) tokens.push({ type: "header", name: header[1], value: header[2].replace(/\\"/g, '"') });
      i = end + 1;
      continue;
    }
    if (ch === "{") {
      // Comment: contents are intentionally never stored or printed.
      const end = text.indexOf("}", i);
      i = end === -1 ? text.length : end + 1;
      continue;
    }
    if (ch === ";") {
      const eol = text.indexOf("\n", i);
      i = eol === -1 ? text.length : eol + 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ type: "open" });
      i += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ type: "close" });
      i += 1;
      continue;
    }
    if (ch === "$") {
      const start = i + 1;
      i += 1;
      while (i < text.length && /[0-9]/.test(text[i])) i += 1;
      tokens.push({ type: "nag", value: Number(text.slice(start, i)) });
      continue;
    }
    let end = i;
    while (end < text.length && !/[\s()\[\]{};$]/.test(text[end])) end += 1;
    const word = text.slice(i, end);
    i = end;
    if (!word) continue;
    if (RESULT_TOKENS.has(word)) {
      tokens.push({ type: "result" });
      continue;
    }
    // Strip a leading move number: "1.d4", "1.", "1...Nf6", or a bare "...".
    const numbered = /^(?:\d+\.(?:\.\.)?)?(.*)$/.exec(word);
    const san = numbered ? numbered[1] : word;
    if (!san || san === "...") continue;
    tokens.push({ type: "san", san, marked: MISTAKE_SUFFIX.test(san) });
  }
  return tokens;
}

/**
 * Parse a reference PGN into a deduplicated move map keyed by
 * `${positionKey}|${san}`. Variations replays from the position before the
 * move they replace, matching PGN semantics. Comment text is discarded.
 */
export function parseReferencePgn(text) {
  const tokens = tokenizePgn(text);
  const moves = new Map();
  let games = 0;
  let board = new Chess();
  let stack = [];
  let lastParentFen = null;
  let pendingFen = null;
  let gameTouched = false;
  let lastKey = null;

  const resetBoard = (fen) => {
    board = new Chess(fen ?? START_FEN);
    stack = [];
    lastParentFen = null;
  };

  for (const token of tokens) {
    if (token.type === "header") {
      // A header after movetext starts a new game even without a result
      // token (Lichess study exports end the movetext with no "*").
      if (gameTouched) {
        games += 1;
        gameTouched = false;
        resetBoard(null);
      }
      if (token.name === "FEN" && token.value.trim()) pendingFen = token.value.trim();
      continue;
    }
    if (pendingFen) {
      resetBoard(pendingFen);
      pendingFen = null;
      gameTouched = true;
    }
    if (token.type === "result") {
      if (gameTouched) games += 1;
      gameTouched = false;
      resetBoard(null);
      continue;
    }
    if (token.type === "nag") {
      if (lastKey && MISTAKE_NAGS.has(token.value)) moves.get(lastKey).marked = true;
      continue;
    }
    if (token.type === "open") {
      stack.push({ fen: board.fen(), lastParentFen });
      const branchFen = lastParentFen ?? board.fen();
      board = new Chess(branchFen);
      lastParentFen = null;
      continue;
    }
    if (token.type === "close") {
      const frame = stack.pop();
      if (frame) {
        board = new Chess(frame.fen);
        lastParentFen = frame.lastParentFen;
      }
      continue;
    }
    // san token
    gameTouched = true;
    const parentFen = board.fen();
    const parentKey = positionKey(parentFen);
    const played = playSan(board, token.san);
    lastKey = null;
    if (!played) continue;
    const key = `${parentKey}|${played}`;
    if (!moves.has(key)) {
      moves.set(key, {
        key,
        san: played,
        label: moveLabel(parentFen, played),
        parentKey,
        childKey: positionKey(board.fen()),
        ply: plyOfFen(parentFen),
        by: parentFen.split(" ")[1] === "b" ? "black" : "white",
        marked: false,
      });
    }
    if (token.marked) moves.get(key).marked = true;
    lastKey = key;
    lastParentFen = parentFen;
  }
  if (gameTouched) games += 1;
  return { moves, games };
}

// ---------------------------------------------------------------------------
// Generated report collection
// ---------------------------------------------------------------------------

function replayFromStart(report) {
  const context = report.context ?? {};
  const board = new Chess();
  const prefixKeys = new Set();
  if (Array.isArray(context.rootMoves) && context.rootMoves.length > 0) {
    for (const san of context.rootMoves) {
      const parentFen = board.fen();
      const played = playSan(board, san);
      if (!played) throw new Error(`Invalid report export: root move ${String(san)} is not playable`);
      prefixKeys.add(`${positionKey(parentFen)}|${played}`);
    }
  } else if (typeof context.startFen === "string" && context.startFen.trim()) {
    return { board: new Chess(context.startFen), prefixKeys };
  }
  return { board, prefixKeys };
}

/**
 * Collect every generated move (deduplicated by position+SAN) and every
 * commented node of one report export. Throws on a malformed export.
 */
export function collectGenerated(report) {
  if (
    typeof report !== "object" || report === null ||
    report.kind !== "ai-chapter-report-export" || report.version !== 1 ||
    !Array.isArray(report.lines) || typeof report.context !== "object" || report.context === null
  ) {
    throw new Error("Invalid report export: expected kind ai-chapter-report-export version 1 with context and lines");
  }
  const { board: rootBoard, prefixKeys } = replayFromStart(report);
  const rootFen = rootBoard.fen();
  const moves = new Map();
  const nodeKeys = new Map();
  const commentedNodes = new Map();
  for (const line of report.lines) {
    const board = new Chess(rootFen);
    for (const entry of line.moves ?? []) {
      if (entry && typeof entry.comment === "string" && entry.comment.trim()) {
        if (!commentedNodes.has(entry.nodeId)) {
          commentedNodes.set(entry.nodeId, {
            nodeId: entry.nodeId,
            label: entry.label ?? "root",
            role: entry.role ?? "main",
            comment: entry.comment,
          });
        }
      }
      if (!entry?.san) continue;
      const parentFen = board.fen();
      const parentKey = positionKey(parentFen);
      const played = entry.uci ? playUci(board, entry.uci) : null;
      const san = played ?? playSan(board, entry.san);
      // A skipped move would pair every later move with the wrong position.
      if (!san) throw new Error(`Invalid report export: move ${String(entry.label ?? entry.san)} (${String(entry.nodeId)}) is not playable`);
      const key = `${parentKey}|${san}`;
      if (entry.nodeId && !nodeKeys.has(entry.nodeId)) nodeKeys.set(entry.nodeId, key);
      if (!moves.has(key)) {
        moves.set(key, {
          key,
          san,
          label: entry.label ?? moveLabel(parentFen, san),
          parentKey,
          ply: plyOfFen(parentFen),
          by: entry.by === "our" ? "our" : entry.by === "opponent" ? "opponent" : null,
          role: entry.role ?? "main",
          nodeId: entry.nodeId ?? null,
          games: typeof entry.games === "number" ? entry.games : null,
          share: typeof entry.share === "number" ? entry.share : null,
        });
      }
    }
  }
  return {
    moves, nodeKeys, prefixKeys, commentedNodes,
    rootKey: positionKey(rootFen),
    side: report.context.side ?? null,
  };
}

// ---------------------------------------------------------------------------
// Deterministic stratified comment sampling
// ---------------------------------------------------------------------------

function fnv1a(text) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STRATA = [
  ["trunk", (role) => role === "main"],
  ["deviation", (role) => role === "deviation"],
  ["trap", (role) => role === "trap" || role === "refutation"],
];

/**
 * Sample up to `count` commented nodes, stratified across trunk / deviation /
 * trap roles (proportional allocation, at least one per non-empty stratum
 * when the budget allows), with a deterministic seeded shuffle per stratum.
 */
export function sampleComments(commentedNodes, { seed = "sig-1673", count = 20 } = {}) {
  const nodes = [...commentedNodes.values()].sort((a, b) => String(a.nodeId).localeCompare(String(b.nodeId)));
  const total = Math.min(Math.max(0, Math.floor(count)), nodes.length);
  if (total === 0) return [];
  const strata = STRATA.map(([name, test]) => ({
    name,
    items: nodes.filter((n) => test(n.role)),
  })).filter((s) => s.items.length > 0);

  const allocations = new Map(strata.map((s) => [s.name, 0]));
  if (strata.length > 0 && total >= strata.length) {
    for (const s of strata) allocations.set(s.name, 1);
  }
  let remaining = total - [...allocations.values()].reduce((sum, v) => sum + v, 0);
  if (remaining > 0) {
    // Largest-remainder proportional allocation of what is left.
    const ideal = strata.map((s) => ({ name: s.name, exact: (s.items.length / nodes.length) * total }));
    const base = new Map(ideal.map((s) => [s.name, Math.floor(s.exact)]));
    let distributable = total - [...base.values()].reduce((sum, v) => sum + v, 0);
    const byRemainder = [...ideal].sort((a, b) =>
      (b.exact - Math.floor(b.exact)) - (a.exact - Math.floor(a.exact)) || a.name.localeCompare(b.name));
    for (const entry of byRemainder) {
      if (distributable <= 0) break;
      base.set(entry.name, (base.get(entry.name) ?? 0) + 1);
      distributable -= 1;
    }
    for (const s of strata) {
      const floor = allocations.get(s.name) ?? 0;
      const want = Math.min(base.get(s.name) ?? 0, s.items.length);
      const take = Math.max(floor, Math.min(want, floor + remaining));
      allocations.set(s.name, take);
      remaining -= take - floor;
    }
  }

  const rows = [];
  for (const stratum of strata) {
    const take = allocations.get(stratum.name) ?? 0;
    if (take <= 0) continue;
    const rng = mulberry32(fnv1a(`${seed}|${stratum.name}`));
    const shuffled = [...stratum.items];
    for (let i = shuffled.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    rows.push(...shuffled.slice(0, take).map((node) => ({ ...node, stratum: stratum.name })));
  }
  return rows;
}

// ---------------------------------------------------------------------------
// Markdown rendering (moves only from the reference; generated comments only
// from the generated side, in the rating sheet)
// ---------------------------------------------------------------------------

const cell = (text) => String(text ?? "")
  .replace(/\r\n|\n|\r/g, " ")
  .replace(/\|/g, "\\|")
  .replace(/`/g, "'");

const table = (headers, rows) => [
  `| ${headers.map(cell).join(" | ")} |`,
  `| ${headers.map(() => "---").join(" | ")} |`,
  ...rows.map((row) => `| ${row.map(cell).join(" | ")} |`),
].join("\n");

const byPlyThenLabel = (a, b) => a.ply - b.ply || a.label.localeCompare(b.label) || a.san.localeCompare(b.san);

function formatNumber(value) {
  return value === null || value === undefined ? "—" : String(value);
}

function formatMs(value) {
  return value === null || value === undefined ? "—" : `${Math.round(value)} ms`;
}

function formatPct(value) {
  return value === null || value === undefined ? "—" : `${Math.round(value * 100)}%`;
}

function renderReportSection({ name, report, reference, seed, sampleSize }) {
  const collected = collectGenerated(report);
  const context = report.context;
  const metrics = report.metrics ?? null;
  const opponentName = collected.side === "black" ? "White" : "Black";

  const scoped = scopeReference(reference, collected.rootKey);
  const refOnly = [...scoped.values()]
    .filter((move) => !collected.moves.has(move.key) && !collected.prefixKeys.has(move.key))
    .sort(byPlyThenLabel);
  const genOnly = [...collected.moves.values()]
    .filter((move) => !reference.moves.has(move.key))
    .sort(byPlyThenLabel);
  const matched = [...collected.moves.values()].filter((move) => reference.moves.has(move.key)).length;
  const deviations = [...collected.moves.values()]
    .filter((move) => move.by === "opponent" && move.role === "deviation")
    .sort(byPlyThenLabel);

  const trapKeys = new Set(
    (Array.isArray(report.traps) ? report.traps : []).map((trap) => collected.nodeKeys.get(trap.nodeId)).filter(Boolean),
  );
  const refMistakeRows = [...scoped.values()]
    .filter((move) => move.marked)
    .sort(byPlyThenLabel)
    .map((move) => [
      move.label,
      move.by,
      trapKeys.has(move.key) ? "yes" : "no",
      collected.moves.has(move.key) ? "yes" : "no",
    ]);

  const trapRows = (Array.isArray(report.traps) ? report.traps : []).map((trap) => {
    const trapKey = collected.nodeKeys.get(trap.nodeId);
    const inReference = trapKey ? reference.moves.has(trapKey) : false;
    return [
      trap.label ?? trap.san,
      formatPct(trap.maiaProb),
      formatPct(trap.expectedScoreLoss),
      inReference ? "yes" : "no",
      trap.refutationMove?.label ?? trap.refutationMove?.san ?? "—",
      trap.popular ? "popular" : "branch",
    ];
  });

  const sample = sampleComments(collected.commentedNodes, { seed, count: sampleSize });

  const sections = [
    `## ${cell(context.eloLabel ?? name)} — ${cell(name)}`,
    table(["Field", "Value"], [
      ["Root line", context.rootLine ?? "—"],
      ["Side", context.side ?? "—"],
      ["Level", `${context.level ?? "—"} (${context.eloLabel ?? "—"})`],
      ["Profile", context.profile ?? "—"],
      ["Language", context.language ?? "—"],
      ["Course id", context.courseId ?? "—"],
      ["Root games in Base XD", formatNumber(report.stats?.rootGames)],
      ["Generated moves / matched in reference", `${collected.moves.size} / ${matched}`],
      ["Reference-only moves", refOnly.length],
      ["Generated-only moves", genOnly.length],
    ]),
  ];

  if (metrics) {
    const validation = metrics.validation ?? report.validation ?? null;
    sections.push("### Run metrics", table(["Metric", "Value"], [
      ["Time — tree", formatMs(metrics.stagesMs?.tree)],
      ["Time — traps", formatMs(metrics.stagesMs?.traps)],
      ["Time — writing", formatMs(metrics.stagesMs?.writing)],
      ["Time — validation", formatMs(metrics.stagesMs?.validation)],
      ["Time — regeneration", formatMs(metrics.stagesMs?.regeneration)],
      ["LLM calls", formatNumber(metrics.llmCalls)],
      ["Prompt tokens", formatNumber(metrics.promptTokens)],
      ["Completion tokens", formatNumber(metrics.completionTokens)],
      ["Total tokens", formatNumber(metrics.totalTokens)],
      ["Cost", metrics.cost === null || metrics.cost === undefined ? "—" : metrics.cost.toFixed(4)],
      ["Validation passed / regenerated / still failing",
        validation ? `${validation.passed} / ${validation.regenerated} / ${validation.stillFailing}` : "—"],
    ]));
  }

  if (report.thresholds) {
    const t = report.thresholds;
    sections.push("### Thresholds used", table(["Threshold", "Value"], [
      ["minOpponentShare", formatPct(t.minOpponentShare)],
      ["minGames", formatNumber(t.minGames)],
      ["minPracticalGames", formatNumber(t.minPracticalGames)],
      ["minMaiaProb", formatPct(t.minMaiaProb)],
      ["minExpectedScoreLoss", formatPct(t.minExpectedScoreLoss)],
      ["trapMaxPerChapter", formatNumber(t.trapMaxPerChapter)],
      ["trapMaxPerPosition", formatNumber(t.trapMaxPerPosition)],
      ["maxRefutationPlies", formatNumber(t.maxRefutationPlies)],
      ["concessionCp", formatNumber(t.concessionCp)],
      ["budget", t.budget ? `${t.budget.preset ?? "—"} · depth ${t.budget.maxDepth} · nodes ${t.budget.maxNodes} · lines ${t.budget.maxLines ?? "—"}` : "—"],
    ]));
  }

  sections.push(
    `### ${opponentName} deviations found (${deviations.length})`,
    deviations.length
      ? deviations.map((m) => `- ${m.label}`).join("\n")
      : "_none_",
  );

  sections.push(
    `### Traps found (${trapRows.length})`,
    trapRows.length
      ? table(["Move", "Maia %", "Eval loss", "In reference?", "Refutation", "Kind"], trapRows)
      : "_none_",
  );

  sections.push(
    `### Mistakes marked in the reference (${refMistakeRows.length})`,
    "Moves the reference annotates with ? / ?? (or $2 / $4) after the root. An opponent mistake there is usually a trap.",
    refMistakeRows.length
      ? table(["Move", "By", "Generated as trap?", "In generated chapter?"], refMistakeRows)
      : "_none_",
  );

  sections.push(
    `### In the reference only (${refOnly.length})`,
    refOnly.length ? refOnly.map((m) => `- ${m.label}`).join("\n") : "_none_",
  );

  sections.push(
    `### In the generated chapter only (${genOnly.length})`,
    genOnly.length
      ? genOnly.map((m) => `- ${m.label} (${m.role})`).join("\n")
      : "_none_",
  );

  sections.push(
    `### Comment rating sheet (${sample.length} comments, seed ${cell(seed)})`,
    "Rate each generated comment from 1 (poor) to 5 (excellent). Leave empty if not rated.",
    sample.length
      ? table(
          ["#", "Move", "Role", "Comment", "Clarity (1–5)", "Idea explained (1–5)", "Tone (1–5)"],
          sample.map((row, index) => [index + 1, row.label, row.stratum, row.comment, "", "", ""]),
        )
      : "_no comments to sample_",
  );

  return sections.join("\n\n");
}

/**
 * Reference moves reachable from the chapter root (by position, so
 * transpositions count). Falls back to the whole reference when the root
 * position never occurs in it.
 */
export function scopeReference(reference, rootKey) {
  const byParent = new Map();
  for (const move of reference.moves.values()) {
    const list = byParent.get(move.parentKey) ?? [];
    list.push(move);
    byParent.set(move.parentKey, list);
  }
  if (!byParent.has(rootKey)) return reference.moves;
  const scoped = new Map();
  const seen = new Set([rootKey]);
  const queue = [rootKey];
  while (queue.length > 0) {
    const current = queue.shift();
    for (const move of byParent.get(current) ?? []) {
      scoped.set(move.key, move);
      if (!seen.has(move.childKey)) {
        seen.add(move.childKey);
        queue.push(move.childKey);
      }
    }
  }
  return scoped;
}

/**
 * Build the full comparison markdown. `generated` is a list of
 * `{ name, report }`; `reference` is the result of `parseReferencePgn`.
 */
export function buildMarkdown({ generated, reference, referenceName = "reference.pgn", seed = "sig-1673", sampleSize = 20 }) {
  const header = [
    "# Leningrad Dutch — generated vs reference (moves only)",
    `Reference: ${cell(basename(referenceName))} · ${reference.games} game(s) · ${reference.moves.size} unique moves. ` +
      "Reference comments are never included; moves are matched by position key + SAN so transpositions count as found.",
  ];
  const sections = generated.map((entry) =>
    renderReportSection({ name: entry.name, report: entry.report, reference, seed, sampleSize }));
  return [...header, ...sections].join("\n\n") + "\n";
}

// ---------------------------------------------------------------------------
// CLI
// ---------------------------------------------------------------------------

async function main(args) {
  const { values } = parseArgs({
    args,
    options: {
      report: { type: "string", multiple: true },
      reference: { type: "string" },
      out: { type: "string" },
      seed: { type: "string", default: "sig-1673" },
      sample: { type: "string", default: "20" },
    },
  });
  if (!values.report?.length || !values.reference) {
    throw new Error(
      "Usage: node scripts/course-chapter/leningrad-compare.mjs --report <export.json> [--report <export2.json>] --reference <reference.pgn> [--out <file.md>] [--seed <seed>] [--sample <n>]",
    );
  }
  const sampleSize = Number.parseInt(values.sample, 10);
  if (!Number.isInteger(sampleSize) || sampleSize < 0) {
    throw new Error("--sample must be a non-negative integer");
  }
  const referenceText = await readFile(values.reference, "utf8");
  const reference = parseReferencePgn(referenceText);
  const generated = [];
  for (const reportPath of values.report) {
    let report;
    try {
      report = JSON.parse(await readFile(reportPath, "utf8"));
    } catch {
      throw new Error(`Could not read report export as JSON: ${basename(reportPath)}`);
    }
    generated.push({ name: basename(reportPath), report });
  }
  const markdown = buildMarkdown({
    generated,
    reference,
    referenceName: values.reference,
    seed: values.seed,
    sampleSize,
  });
  if (values.out) {
    await writeFile(values.out, markdown);
    console.error(`Comparison written to ${basename(values.out)}`);
  } else {
    process.stdout.write(markdown);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
