// SIG-1670 (epic SIG-1666, step 4/7): admin-only route that takes a ChapterPack
// (or a single ChapterPackPart, or a checker regeneration batch), calls the
// configured LLM, and returns one validated comment per requested node.
// Does NOT write to the database.

import { getRole, isAdmin } from "@/src/lib/auth/roles";
import {
  CHAPTER_PACK_VERSION,
  type ChapterPack,
  type ChapterPackContext,
  type ChapterPackNode,
  type ChapterPackPart,
} from "@/src/lib/courses/ai-chapter/chapter-pack";
import type { RegenerationTarget } from "@/src/lib/courses/ai-chapter/comments-prompt";
import {
  courseChapterProviderConfig,
  regenerateNodeComments,
  writeChapterComments,
  writePartComments,
} from "@/src/lib/courses/ai-chapter/comments-writer";
import { readCapped, UpstreamPayloadTooLargeError } from "@/src/lib/read-capped";
import { createServerSupabase } from "@/src/lib/supabase/server";

const MAX_BODY_BYTES = 512 * 1024;
const MAX_TARGET_ERROR_CHARS = 2_000;

type ParsedRequest =
  | {
      mode: "chapter";
      pack: ChapterPack;
      maxPartBytes?: number;
      maxParts?: number;
    }
  | {
      mode: "part";
      part: ChapterPackPart;
      trunkComments?: Record<string, string>;
    }
  | {
      mode: "regenerate";
      pack: ChapterPack;
      targets: RegenerationTarget[];
      existingComments?: Record<string, string>;
    };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (!isRecord(value)) return false;
  for (const val of Object.values(value)) {
    if (typeof val !== "string") return false;
  }
  return true;
}

function isValidContext(value: unknown): value is ChapterPackContext {
  if (!isRecord(value)) return false;
  if (typeof value.rootLine !== "string" || typeof value.startFen !== "string") return false;
  if (value.side !== "white" && value.side !== "black") return false;
  if (value.level !== "beginner" && value.level !== "intermediate" && value.level !== "advanced") return false;
  if (value.language !== "pt-br" && value.language !== "en") return false;
  if (typeof value.eloLabel !== "string") return false;
  return true;
}

function isValidNodes(value: unknown): value is ChapterPackNode[] {
  if (!Array.isArray(value) || value.length === 0) return false;
  const seen = new Set<string>();
  for (const item of value) {
    if (!isRecord(item)) return false;
    if (typeof item.id !== "string" || item.id.trim().length === 0) return false;
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    if (item.parentId !== null && typeof item.parentId !== "string") return false;
    if (item.role !== "main" && item.role !== "alternative" && item.role !== "trap") return false;
  }
  return true;
}

function isValidChapterPack(value: unknown): value is ChapterPack {
  if (!isRecord(value)) return false;
  if (value.kind !== "ai-chapter-pack" || value.version !== CHAPTER_PACK_VERSION) return false;
  if (!isValidContext(value.context)) return false;
  if (!isValidNodes(value.nodes)) return false;
  // A chapter pack must contain a root node so `splitChapterPack` can always walk the spine.
  if (!value.nodes.some((n) => n.parentId === null)) return false;
  if (!isRecord(value.meta) || !isRecord(value.meta.budget) || typeof value.meta.budget.maxBytes !== "number") {
    return false;
  }
  return true;
}

function isValidChapterPackPart(value: unknown): value is ChapterPackPart {
  if (!isRecord(value)) return false;
  if (value.kind !== "trunk" && value.kind !== "branch") return false;
  if (typeof value.partId !== "string" || value.partId.trim().length === 0) return false;
  if (!isValidContext(value.context)) return false;
  if (!isValidNodes(value.nodes)) return false;
  return true;
}

function parseBody(raw: unknown): { ok: true; value: ParsedRequest } | { ok: false; message: string } {
  if (!isRecord(raw)) {
    return { ok: false, message: "Request body must be a JSON object" };
  }

  const mode = raw.mode ?? "chapter";
  if (mode === "chapter") {
    if (!isValidChapterPack(raw.pack)) {
      return { ok: false, message: "Invalid or missing chapter pack" };
    }
    if (
      raw.maxPartBytes !== undefined &&
      (!Number.isInteger(raw.maxPartBytes) || (raw.maxPartBytes as number) < 512)
    ) {
      return { ok: false, message: "maxPartBytes must be an integer >= 512" };
    }
    if (
      raw.maxParts !== undefined &&
      (!Number.isInteger(raw.maxParts) || (raw.maxParts as number) < 2)
    ) {
      return { ok: false, message: "maxParts must be an integer >= 2" };
    }
    return {
      ok: true,
      value: {
        mode: "chapter",
        pack: raw.pack,
        ...(raw.maxPartBytes !== undefined ? { maxPartBytes: raw.maxPartBytes as number } : {}),
        ...(raw.maxParts !== undefined ? { maxParts: raw.maxParts as number } : {}),
      },
    };
  }

  if (mode === "part") {
    if (!isValidChapterPackPart(raw.part)) {
      return { ok: false, message: "Invalid or missing chapter pack part" };
    }
    if (raw.trunkComments !== undefined && !isStringRecord(raw.trunkComments)) {
      return { ok: false, message: "trunkComments must be an object mapping nodeId to string" };
    }
    return {
      ok: true,
      value: {
        mode: "part",
        part: raw.part,
        ...(raw.trunkComments !== undefined ? { trunkComments: raw.trunkComments } : {}),
      },
    };
  }

  if (mode === "regenerate") {
    if (!isValidChapterPack(raw.pack)) {
      return { ok: false, message: "Invalid or missing chapter pack" };
    }
    if (!Array.isArray(raw.targets) || raw.targets.length === 0) {
      return { ok: false, message: "targets must be a non-empty array" };
    }
    const packIds = new Set(raw.pack.nodes.map((n) => n.id));
    const seenTargets = new Set<string>();
    const targets: RegenerationTarget[] = [];
    for (const item of raw.targets) {
      if (!isRecord(item) || typeof item.nodeId !== "string" || typeof item.error !== "string") {
        return { ok: false, message: "Each target must have string nodeId and error fields" };
      }
      const trimmedError = item.error.trim();
      if (!trimmedError || trimmedError.length > MAX_TARGET_ERROR_CHARS) {
        return { ok: false, message: "Each target error must be a non-empty string" };
      }
      if (!packIds.has(item.nodeId)) {
        return { ok: false, message: `Unknown target nodeId: ${item.nodeId}` };
      }
      if (seenTargets.has(item.nodeId)) {
        return { ok: false, message: `Duplicate target nodeId: ${item.nodeId}` };
      }
      seenTargets.add(item.nodeId);
      targets.push({ nodeId: item.nodeId, error: trimmedError });
    }
    if (raw.existingComments !== undefined && !isStringRecord(raw.existingComments)) {
      return { ok: false, message: "existingComments must be an object mapping nodeId to string" };
    }
    return {
      ok: true,
      value: {
        mode: "regenerate",
        pack: raw.pack,
        targets,
        ...(raw.existingComments !== undefined ? { existingComments: raw.existingComments } : {}),
      },
    };
  }

  return { ok: false, message: 'mode must be "chapter", "part", or "regenerate"' };
}

export async function POST(request: Request): Promise<Response> {
  const supabase = await createServerSupabase();
  if (!supabase) {
    return Response.json({ error: "unavailable" }, { status: 503 });
  }
  const { data, error } = await supabase.auth.getUser();
  if (error || !data?.user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!isAdmin(await getRole(supabase, data.user))) {
    return Response.json({ error: "forbidden" }, { status: 403 });
  }

  const config = courseChapterProviderConfig();
  if (!config) {
    return Response.json({ error: "unavailable" }, { status: 503 });
  }

  let rawText: string;
  try {
    rawText = await readCapped(request, MAX_BODY_BYTES);
  } catch (cause) {
    if (cause instanceof UpstreamPayloadTooLargeError) {
      return Response.json({ error: "payload_too_large" }, { status: 413 });
    }
    return Response.json({ error: "invalid_body" }, { status: 400 });
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(rawText);
  } catch {
    return Response.json({ error: "invalid_body", message: "Body must be valid JSON" }, { status: 400 });
  }

  const parsed = parseBody(rawJson);
  if (!parsed.ok) {
    return Response.json({ error: "invalid_body", message: parsed.message }, { status: 400 });
  }

  const input = parsed.value;
  if (input.mode === "chapter") {
    const result = await writeChapterComments(input.pack, {
      config,
      signal: request.signal,
      ...(input.maxPartBytes !== undefined ? { maxPartBytes: input.maxPartBytes } : {}),
      ...(input.maxParts !== undefined ? { maxParts: input.maxParts } : {}),
    });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  }

  if (input.mode === "part") {
    const result = await writePartComments(input.part, {
      config,
      signal: request.signal,
      trunkComments: input.trunkComments,
    });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  }

  const result = await regenerateNodeComments(
    {
      pack: input.pack,
      targets: input.targets,
      existingComments: input.existingComments,
    },
    {
      config,
      signal: request.signal,
    },
  );
  return Response.json(result, { headers: { "Cache-Control": "no-store" } });
}
