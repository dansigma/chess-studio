// SIG-1674 (epic SIG-1666): style example types, deterministic per-part
// selection (~1.5 KB budget), and resilient Supabase loader for the
// admin-only `course_comment_examples` table.

import type { CourseColor, CourseLanguage } from "@/src/courses/types";
import type { ChapterPackContext, ChapterPackNode } from "./chapter-pack";

export const COMMENT_EXAMPLE_KINDS = [
  "study_welcome",
  "our_move",
  "opponent_move",
  "deviation",
  "trap",
  "refutation",
  "end_of_line",
] as const;

export type CommentExampleKind = (typeof COMMENT_EXAMPLE_KINDS)[number];

export type CourseCommentExample = {
  id?: string;
  language: CourseLanguage;
  kind: CommentExampleKind;
  side: CourseColor;
  text: string;
  sourceCourse?: string;
  sourceRef?: string;
};

/** Compact payload sent to the LLM inside `<style-examples>`. */
export type PromptStyleExample = {
  kind: CommentExampleKind;
  side: CourseColor;
  text: string;
};

/** Copy check threshold: a run of this many consecutive words copied from an example is rejected. */
export const DEFAULT_COPY_NGRAM_WORDS = 8;
export const DEFAULT_STYLE_EXAMPLES_MAX = 5;
export const DEFAULT_STYLE_EXAMPLES_MAX_BYTES = 1536;

const KIND_PRIORITY: Readonly<Record<CommentExampleKind, number>> = {
  study_welcome: 0,
  trap: 1,
  refutation: 2,
  end_of_line: 3,
  deviation: 4,
  our_move: 5,
  opponent_move: 6,
};

function isCommentExampleKind(value: unknown): value is CommentExampleKind {
  return typeof value === "string" && (COMMENT_EXAMPLE_KINDS as readonly string[]).includes(value);
}

function fnv1a32(input: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

function serializedBytes(value: unknown): number {
  return Buffer.byteLength(JSON.stringify(value).replaceAll("<", "\\u003c"), "utf8");
}

/**
 * Count how many nodes in a part correspond to each `CommentExampleKind`.
 * Leaf nodes (excluding root, traps, and refutations) contribute to `end_of_line`.
 */
export function classifyPackNodeExampleKinds(
  nodes: readonly ChapterPackNode[],
): Map<CommentExampleKind, number> {
  const counts = new Map<CommentExampleKind, number>();
  const bump = (kind: CommentExampleKind) => {
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  };

  const parentIds = new Set<string>();
  for (const node of nodes) {
    if (node.parentId !== null) parentIds.add(node.parentId);
  }

  for (const node of nodes) {
    if (node.parentId === null) {
      bump("study_welcome");
      continue;
    }
    if (node.role === "trap") {
      bump(node.isRefutation ? "refutation" : "trap");
      continue;
    }
    const isLeaf = !parentIds.has(node.id);
    if (isLeaf) {
      bump("end_of_line");
    }
    if (node.role === "alternative") {
      bump("deviation");
    } else if (node.move?.by === "our") {
      bump("our_move");
    } else if (node.move?.by === "opponent") {
      bump("opponent_move");
    }
  }

  return counts;
}

export type SelectStyleExamplesInput = {
  partId: string;
  context: Pick<ChapterPackContext, "language" | "side" | "rootLine">;
  nodes: readonly ChapterPackNode[];
  examples: readonly CourseCommentExample[];
  maxExamples?: number;
  maxBytes?: number;
};

/**
 * Deterministically select up to 5 style examples in `context.language` whose mix
 * of kinds mirrors the nodes in this part, respecting a UTF-8 byte budget
 * (~1.5 KB by default). The same part input always produces the exact same
 * selection so A/B runs can be compared reliably.
 */
export function selectStyleExamplesForPart(
  input: SelectStyleExamplesInput,
): PromptStyleExample[] {
  const {
    partId,
    context,
    nodes,
    examples,
    maxExamples = DEFAULT_STYLE_EXAMPLES_MAX,
    maxBytes = DEFAULT_STYLE_EXAMPLES_MAX_BYTES,
  } = input;

  if (maxExamples <= 0 || maxBytes <= 0 || examples.length === 0) return [];

  const languageMatches = examples.filter(
    (ex) => ex.language === context.language && ex.text.trim().length > 0,
  );
  if (languageMatches.length === 0) return [];

  const seed = `${context.language}|${context.side}|${context.rootLine}|${partId}|${nodes.map((n) => n.id).join(",")}`;

  // Group by kind and sort deterministically within each kind: same side first,
  // then deterministic hash keyed by this part's seed + stable example key.
  const byKind = new Map<CommentExampleKind, CourseCommentExample[]>();
  for (const ex of languageMatches) {
    const list = byKind.get(ex.kind) ?? [];
    list.push(ex);
    byKind.set(ex.kind, list);
  }

  const sortKey = (ex: CourseCommentExample) => ex.sourceRef ?? ex.id ?? ex.text;
  const hashes = new Map<CourseCommentExample, number>(
    languageMatches.map((ex) => [ex, fnv1a32(`${seed}|${sortKey(ex)}`)]),
  );
  const sortBucket = (bucket: CourseCommentExample[]) => {
    bucket.sort((a, b) => {
      const aSide = a.side === context.side ? 0 : 1;
      const bSide = b.side === context.side ? 0 : 1;
      if (aSide !== bSide) return aSide - bSide;
      const aKey = sortKey(a);
      const bKey = sortKey(b);
      const aHash = hashes.get(a)!;
      const bHash = hashes.get(b)!;
      if (aHash !== bHash) return aHash - bHash;
      return aKey.localeCompare(bKey);
    });
  };
  for (const bucket of byKind.values()) {
    sortBucket(bucket);
  }

  const kindCounts = classifyPackNodeExampleKinds(nodes);
  const presentKinds = [...kindCounts.entries()]
    .filter(([kind]) => (byKind.get(kind)?.length ?? 0) > 0)
    .sort((a, b) => {
      const prioDiff = KIND_PRIORITY[a[0]] - KIND_PRIORITY[b[0]];
      if (prioDiff !== 0) return prioDiff;
      return b[1] - a[1];
    })
    .map(([kind]) => kind);

  const selected: PromptStyleExample[] = [];
  const usedKeys = new Set<string>();
  const cursors = new Map<CommentExampleKind, number>();

  const exampleKey = (ex: CourseCommentExample): string =>
    `${ex.kind}|${ex.side}|${ex.sourceRef ?? ex.text}`;

  const tryPickFromKind = (kind: CommentExampleKind): boolean => {
    const bucket = byKind.get(kind);
    if (!bucket) return false;
    let cursor = cursors.get(kind) ?? 0;
    while (cursor < bucket.length) {
      const candidate = bucket[cursor];
      cursor += 1;
      const key = exampleKey(candidate);
      if (usedKeys.has(key)) continue;
      const entry: PromptStyleExample = {
        kind: candidate.kind,
        side: candidate.side,
        text: candidate.text.trim(),
      };
      const next = [...selected, entry];
      if (serializedBytes(next) <= maxBytes) {
        selected.push(entry);
        usedKeys.add(key);
        cursors.set(kind, cursor);
        return true;
      }
    }
    cursors.set(kind, cursor);
    return false;
  };

  // Pass 1: one example from each kind present in this part (priority order).
  for (const kind of presentKinds) {
    if (selected.length >= maxExamples) break;
    tryPickFromKind(kind);
  }

  // Pass 2: fill up to `maxExamples` from present kinds ordered by frequency.
  const byFrequency = [...presentKinds].sort(
    (a, b) => (kindCounts.get(b) ?? 0) - (kindCounts.get(a) ?? 0) || KIND_PRIORITY[a] - KIND_PRIORITY[b],
  );
  let madeProgress = true;
  while (selected.length < maxExamples && madeProgress) {
    madeProgress = false;
    for (const kind of byFrequency) {
      if (selected.length >= maxExamples) break;
      if (tryPickFromKind(kind)) {
        madeProgress = true;
      }
    }
  }

  // Pass 3: if still below `maxExamples`, top up from any other kind in the
  // same language so sparse banks still supply 3–5 voice examples.
  if (selected.length < maxExamples) {
    const fallbackKinds = COMMENT_EXAMPLE_KINDS.filter(
      (kind) => !presentKinds.includes(kind) && (byKind.get(kind)?.length ?? 0) > 0,
    );
    let fallbackProgress = true;
    while (selected.length < maxExamples && fallbackProgress) {
      fallbackProgress = false;
      for (const kind of fallbackKinds) {
        if (selected.length >= maxExamples) break;
        if (tryPickFromKind(kind)) {
          fallbackProgress = true;
        }
      }
    }
  }

  return selected;
}

export type SelectStyleExamplesForPositionInput = {
  /** Full FEN of the position being explained; only its first four fields seed the selection. */
  fen: string;
  language: CourseLanguage;
  examples: readonly CourseCommentExample[];
  maxExamples?: number;
  maxBytes?: number;
};

/**
 * Deterministically select style examples for an Ask the Master "explain"
 * answer about one position (SIG-1675). Delegates to
 * `selectStyleExamplesForPart` with a minimal synthetic part whose node mix
 * covers every example kind an explanation may touch (welcome, trap,
 * refutation, end of line, deviation, and either side's move), keyed by the
 * position itself — the same position always selects the same examples,
 * regardless of example bank order.
 */
export function selectStyleExamplesForPosition(input: SelectStyleExamplesForPositionInput): PromptStyleExample[] {
  const positionKey = input.fen.trim().split(/\s+/).slice(0, 4).join(" ");
  const side: CourseColor = positionKey.split(" ")[1] === "b" ? "black" : "white";
  const move = (san: string, uci: string, by: "our" | "opponent"): ChapterPackNode["move"] => ({
    san,
    uci,
    moveNumber: 1,
    by,
    label: by === "our" ? `1.${san}` : `1...${san}`,
  });
  const nodes: ChapterPackNode[] = [
    { id: "root", parentId: null, ply: 0, role: "main", move: null },
    { id: "e2e4", parentId: "root", ply: 1, role: "main", move: move("e4", "e2e4", "our") },
    { id: "e2e4/e7e5", parentId: "e2e4", ply: 2, role: "main", move: move("e5", "e7e5", "opponent") },
    { id: "e2e4/c7c5", parentId: "e2e4", ply: 2, role: "alternative", move: move("c5", "c7c5", "opponent") },
    { id: "e2e4/f7f6", parentId: "e2e4", ply: 2, role: "trap", move: move("f6", "f7f6", "opponent") },
    { id: "e2e4/f7f6/d1h5", parentId: "e2e4/f7f6", ply: 3, role: "trap", isRefutation: true, move: move("Qh5+", "d1h5", "our") },
  ];
  return selectStyleExamplesForPart({
    partId: positionKey,
    context: { language: input.language, side, rootLine: positionKey },
    nodes,
    examples: input.examples,
    ...(input.maxExamples !== undefined ? { maxExamples: input.maxExamples } : {}),
    ...(input.maxBytes !== undefined ? { maxBytes: input.maxBytes } : {}),
  });
}

type SupabaseSelectResult = PromiseLike<{
  data: unknown[] | null;
  error: unknown;
}>;

export type StyleExamplesSupabaseLike = {
  from: (table: string) => {
    select: (columns: string) => {
      eq: (column: string, value: string) => SupabaseSelectResult;
    };
  };
};

/**
 * Load style examples for `language` from the admin-only
 * `course_comment_examples` table. Any query error or exception returns `[]`
 * so chapter comment generation never breaks when the table is empty or
 * unavailable.
 */
export async function loadCourseCommentExamples(
  supabase: unknown,
  language: CourseLanguage,
): Promise<CourseCommentExample[]> {
  try {
    const client = supabase as StyleExamplesSupabaseLike;
    const { data, error } = await client
      .from("course_comment_examples")
      .select("id, language, kind, side, text, source_course, source_ref")
      .eq("language", language);

    if (error || !Array.isArray(data)) {
      return [];
    }

    const out: CourseCommentExample[] = [];
    for (const row of data) {
      if (typeof row !== "object" || row === null) continue;
      const r = row as Record<string, unknown>;
      if (r.language !== "pt-br" && r.language !== "en") continue;
      if (!isCommentExampleKind(r.kind)) continue;
      if (r.side !== "white" && r.side !== "black") continue;
      if (typeof r.text !== "string" || r.text.trim().length === 0) continue;
      out.push({
        ...(typeof r.id === "string" ? { id: r.id } : {}),
        language: r.language,
        kind: r.kind,
        side: r.side,
        text: r.text.trim(),
        ...(typeof r.source_course === "string" ? { sourceCourse: r.source_course } : {}),
        ...(typeof r.source_ref === "string" ? { sourceRef: r.source_ref } : {}),
      });
    }
    return out;
  } catch {
    return [];
  }
}
