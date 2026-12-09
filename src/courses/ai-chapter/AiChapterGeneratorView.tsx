"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { CourseChrome } from "@/src/courses/CourseChrome";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { STATUS_BADGE_KEY } from "@/src/courses/AdminCourseTable";
import { emptyCourse, previewChapterPgn } from "@/src/courses/admin-draft";
import { COURSE_LEVELS, isCourseLanguage, isCourseLevel } from "@/src/courses/catalog-fields";
import { isCourseColor, slugify } from "@/src/courses/catalog";
import { pgnFileName } from "@/src/courses/export-pgn";
import { saveCourseDraft } from "@/src/courses/publish";
import type { Course, CourseChapter, CourseColor, CourseLanguage, CourseLevel } from "@/src/courses/types";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import { formatInteger } from "@/src/i18n/format";
import { downloadTextFile } from "@/src/lib/download-file";
import { loadCatalog } from "@/src/lib/openings-catalog";
import { buildBrowserChapterTree } from "@/src/lib/courses/ai-chapter/browser";
import {
  CHAPTER_BUDGET_PRESETS,
  CHAPTER_BUDGET_PRESET_IDS,
  buildChapterLines,
  chapterLinesToPgn,
  isBudgetPresetId,
  pruneChapterTreeBranch,
  type ChapterBudgetPresetId,
} from "@/src/lib/courses/ai-chapter/chapter-lines";
import {
  buildChapterPack,
  splitChapterPack,
  type ChapterPack,
  type ChapterPackPart,
} from "@/src/lib/courses/ai-chapter/chapter-pack";
import {
  createRouteRegenerator,
  validateAndRepairChapterComments,
  type ChapterValidationReport,
} from "@/src/lib/courses/ai-chapter/comments-checker";
import { buildChapterReportExport } from "@/src/lib/courses/ai-chapter/report-export";
import {
  emptyChapterRunMetrics,
  finishChapterRunMetrics,
  isChapterRunMetrics,
  nowMs,
  recordLlmCall,
  recordStageMs,
  recordValidationSummary,
  type ChapterRunMetrics,
  type LlmUsageInput,
} from "@/src/lib/courses/ai-chapter/run-metrics";
import type { ChapterProfile, ChapterTree } from "@/src/lib/courses/ai-chapter/types";
import {
  AI_CHAPTER_WORKSPACE_VERSION,
  clearWorkspace,
  loadLatestWorkspaceKey,
  loadWorkspace,
  saveWorkspace,
  workspaceStorageKey,
  type AiChapterCourseConfig,
  type AiChapterPartState,
  type AiChapterPipelineStage,
  type AiChapterWorkspace,
} from "@/src/lib/courses/ai-chapter/workspace";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { Button } from "@/src/studio/ui/Button";
import { Dialog } from "@/src/studio/ui/Dialog";
import { AiChapterPreview } from "./AiChapterPreview";
import { RootLineBoardInput } from "./RootLineBoardInput";

const LEVEL_KEYS: Record<CourseLevel, Parameters<typeof tCourseAdmin>[1]> = {
  beginner: "course.admin.field.levelBeginner",
  intermediate: "course.admin.field.levelIntermediate",
  advanced: "course.admin.field.levelAdvanced",
};

const PROFILE_IDS: readonly ChapterProfile[] = ["solida", "pratica", "armadilha"];

const PROFILE_KEYS: Record<ChapterProfile, Parameters<typeof tCourseAdmin>[1]> = {
  solida: "course.admin.ai.profile.solida",
  pratica: "course.admin.ai.profile.pratica",
  armadilha: "course.admin.ai.profile.armadilha",
};

const BUDGET_KEYS: Record<ChapterBudgetPresetId, Parameters<typeof tCourseAdmin>[1]> = {
  small: "course.admin.ai.budget.small",
  medium: "course.admin.ai.budget.medium",
  large: "course.admin.ai.budget.large",
};

const STAGE_KEYS: Record<AiChapterPipelineStage, Parameters<typeof tCourseAdmin>[1]> = {
  idle: "course.admin.ai.stage.idle",
  tree: "course.admin.ai.stage.tree",
  traps: "course.admin.ai.stage.traps",
  writing: "course.admin.ai.stage.writing",
  validation: "course.admin.ai.stage.validation",
  regeneration: "course.admin.ai.stage.regeneration",
  ready: "course.admin.ai.stage.ready",
  cancelled: "course.admin.ai.stage.cancelled",
  error: "course.admin.ai.stage.error",
};

const PART_STATUS_KEYS: Record<AiChapterPartState["status"], Parameters<typeof tCourseAdmin>[1]> = {
  pending: "course.admin.ai.part.status.pending",
  running: "course.admin.ai.part.status.running",
  ok: "course.admin.ai.part.status.ok",
  error: "course.admin.ai.part.status.error",
};

const RUNNING_STAGES = new Set<AiChapterPipelineStage>(["tree", "traps", "writing", "validation", "regeneration"]);

type PartApiResponse = {
  ok?: boolean;
  comments?: Record<string, string>;
  model?: string;
  usage?: LlmUsageInput;
  part?: { status?: string; error?: { message?: string }; styleExamples?: string[]; usage?: LlmUsageInput };
  error?: string;
  message?: string;
};

async function requestPartComments(
  part: ChapterPackPart,
  trunkComments: Record<string, string> | undefined,
  signal: AbortSignal,
  fetchFn: typeof fetch,
): Promise<
  | { ok: true; comments: Record<string, string>; styleExamples?: string[]; usage?: LlmUsageInput }
  | { ok: false; error: string; usage?: LlmUsageInput }
> {
  try {
    const response = await fetchFn("/api/admin/courses/ai-chapter/comments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "part",
        part,
        ...(trunkComments ? { trunkComments } : {}),
      }),
      signal,
    });
    if (!response.ok) {
      return { ok: false, error: `HTTP ${response.status}`, usage: null };
    }
    const data = (await response.json()) as PartApiResponse;
    const usage = data.usage ?? data.part?.usage ?? null;
    if (!data.ok || !data.comments) {
      return { ok: false, error: data.part?.error?.message ?? data.message ?? data.error ?? "Part failed", usage };
    }
    return {
      ok: true,
      comments: data.comments,
      usage,
      ...(data.part?.styleExamples?.length ? { styleExamples: data.part.styleExamples } : {}),
    };
  } catch (err) {
    if (signal.aborted) throw err;
    return { ok: false, error: err instanceof Error ? err.message : "Network error" };
  }
}

/**
 * The style examples each part was written with, keyed by node, so the copy
 * check compares every comment with exactly the examples its writer saw.
 */
export function styleExamplesByNode(parts: readonly AiChapterPartState[]): Record<string, string[]> {
  const byNode: Record<string, string[]> = {};
  for (const part of parts) {
    if (part.status !== "ok" || !part.styleExamples?.length) continue;
    for (const nodeId of part.nodeIds) byNode[nodeId] = part.styleExamples;
  }
  return byNode;
}

function mergePartComments(parts: readonly AiChapterPartState[]): Record<string, string> {
  const merged: Record<string, string> = {};
  for (const part of parts) {
    if (part.status === "ok" && part.comments) {
      Object.assign(merged, part.comments);
    }
  }
  return merged;
}

/** First course that still exists: the saved workspace's, then the requested one, then the first. */
function pickInitialCourseId(
  courses: readonly Course[],
  requestedId: string | undefined,
  workspace: AiChapterWorkspace | null | undefined,
): string {
  const exists = (id: string | undefined): id is string =>
    Boolean(id) && courses.some((c) => c.id === id);
  const savedId = workspace?.course.mode === "existing" ? workspace.course.courseId : undefined;
  if (exists(savedId)) return savedId;
  if (exists(requestedId)) return requestedId;
  return courses[0]?.id ?? "";
}

export function AiChapterGeneratorView({
  initialCourses,
  initialCourseId,
  initialWorkspace,
  saveCourseDraftFn = saveCourseDraft,
  fetchFn = fetch,
}: {
  initialCourses: Course[];
  initialCourseId?: string;
  initialWorkspace?: AiChapterWorkspace | null;
  saveCourseDraftFn?: typeof saveCourseDraft;
  fetchFn?: typeof fetch;
}) {
  const locale = usePreferencesStore((state) => state.locale);
  const [courses, setCourses] = useState<Course[]>(initialCourses);

  const defaultExistingId = pickInitialCourseId(initialCourses, initialCourseId, initialWorkspace);

  const [courseMode, setCourseMode] = useState<"existing" | "new">(
    initialWorkspace?.course.mode ?? (initialCourses.length > 0 ? "existing" : "new"),
  );
  const [selectedCourseId, setSelectedCourseId] = useState<string>(defaultExistingId);
  const [newTitle, setNewTitle] = useState<string>(
    initialWorkspace?.course.mode === "new" ? initialWorkspace.course.title : "",
  );
  const [newColor, setNewColor] = useState<CourseColor>(
    initialWorkspace?.course.mode === "new" ? initialWorkspace.course.color : "white",
  );
  const [newLevel, setNewLevel] = useState<CourseLevel>(
    initialWorkspace?.course.mode === "new" ? initialWorkspace.course.level : "intermediate",
  );
  const [newLanguage, setNewLanguage] = useState<CourseLanguage>(
    initialWorkspace?.course.mode === "new" ? initialWorkspace.course.language : "pt-br",
  );

  const [rootLine, setRootLine] = useState<string>(initialWorkspace?.rootLine ?? "");
  const [profile, setProfile] = useState<ChapterProfile>(initialWorkspace?.profile ?? "pratica");
  const [budget, setBudget] = useState<ChapterBudgetPresetId>(initialWorkspace?.budget ?? "medium");

  const [stage, setStage] = useState<AiChapterPipelineStage>(initialWorkspace?.stage ?? "idle");
  const [positionsEvaluated, setPositionsEvaluated] = useState<number>(
    initialWorkspace?.tree?.stats.stockfishEvaluations ?? 0,
  );
  const [trapsFound, setTrapsFound] = useState<number>(initialWorkspace?.tree?.stats.traps ?? 0);
  const [tree, setTree] = useState<ChapterTree | null>(initialWorkspace?.tree ?? null);
  const [pack, setPack] = useState<ChapterPack | null>(initialWorkspace?.pack ?? null);
  const [parts, setParts] = useState<AiChapterPartState[]>(initialWorkspace?.parts ?? []);
  const [comments, setComments] = useState<Record<string, string>>(initialWorkspace?.comments ?? {});
  const [validationReport, setValidationReport] = useState<ChapterValidationReport | null>(
    initialWorkspace?.validationReport ?? null,
  );
  const [chapterTitle, setChapterTitle] = useState<string>(initialWorkspace?.chapterTitle ?? "");
  const [selectedPackId, setSelectedPackId] = useState<string>("root");
  const [runMetrics, setRunMetrics] = useState<ChapterRunMetrics | null>(
    initialWorkspace?.runMetrics && isChapterRunMetrics(initialWorkspace.runMetrics)
      ? initialWorkspace.runMetrics
      : null,
  );
  const runMetricsRef = useRef<ChapterRunMetrics | null>(
    initialWorkspace?.runMetrics && isChapterRunMetrics(initialWorkspace.runMetrics)
      ? initialWorkspace.runMetrics
      : null,
  );

  function applyMetrics(next: ChapterRunMetrics | null) {
    runMetricsRef.current = next;
    setRunMetrics(next);
  }

  function updateMetrics(update: (current: ChapterRunMetrics) => ChapterRunMetrics) {
    const next = update(runMetricsRef.current ?? emptyChapterRunMetrics(null));
    runMetricsRef.current = next;
    setRunMetrics(next);
  }

  const [restoredNotice, setRestoredNotice] = useState<boolean>(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [saving, setSaving] = useState<boolean>(false);
  const [confirmPublished, setConfirmPublished] = useState<boolean>(false);
  const [savedCourse, setSavedCourse] = useState<{ id: string; title: string } | null>(null);

  const abortRef = useRef<AbortController | null>(null);
  const hydratedRef = useRef<boolean>(Boolean(initialWorkspace));

  const selectedExistingCourse = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) ?? null,
    [courses, selectedCourseId],
  );

  const activeCourseConfig: AiChapterCourseConfig | null = useMemo(() => {
    if (courseMode === "existing") {
      if (!selectedExistingCourse) return null;
      return {
        mode: "existing",
        courseId: selectedExistingCourse.id,
        title: selectedExistingCourse.title,
        color: selectedExistingCourse.color,
        level: selectedExistingCourse.level,
        language: selectedExistingCourse.language,
      };
    }
    return {
      mode: "new",
      title: newTitle,
      color: newColor,
      level: newLevel,
      language: newLanguage,
    };
  }, [courseMode, selectedExistingCourse, newTitle, newColor, newLevel, newLanguage]);

  const effectiveColor: CourseColor = activeCourseConfig?.color ?? "white";
  const effectiveLevel: CourseLevel = activeCourseConfig?.level ?? "intermediate";
  const effectiveLanguage: CourseLanguage = activeCourseConfig?.language ?? "pt-br";
  const budgetConfig = CHAPTER_BUDGET_PRESETS[budget];
  const isRunning = RUNNING_STAGES.has(stage);

  const currentWorkspaceKey = useMemo(
    () =>
      workspaceStorageKey({
        courseKey: courseMode === "existing" ? selectedCourseId : `new:${newTitle.trim() || "draft"}`,
        rootLine,
        profile,
        budget,
      }),
    [courseMode, selectedCourseId, newTitle, rootLine, profile, budget],
  );

  // Restore latest saved workspace on initial client mount (when no test workspace was passed).
  useEffect(() => {
    if (hydratedRef.current) return;
    hydratedRef.current = true;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      const latestKey = loadLatestWorkspaceKey();
      if (!latestKey) return;
      const saved = loadWorkspace(latestKey);
      if (!saved) return;
      const savedCourseConfig = saved.course;
      if (savedCourseConfig.mode === "existing" && courses.some((c) => c.id === savedCourseConfig.courseId)) {
        setCourseMode("existing");
        setSelectedCourseId(savedCourseConfig.courseId);
      } else if (savedCourseConfig.mode === "new") {
        setCourseMode("new");
        setNewTitle(savedCourseConfig.title);
        setNewColor(savedCourseConfig.color);
        setNewLevel(savedCourseConfig.level);
        setNewLanguage(savedCourseConfig.language);
      }
      setRootLine(saved.rootLine);
      setProfile(saved.profile);
      setBudget(saved.budget);
      setChapterTitle(saved.chapterTitle);
      setTree(saved.tree);
      setPack(saved.pack);
      setParts(saved.parts);
      setComments(saved.comments);
      setValidationReport(saved.validationReport);
      applyMetrics(isChapterRunMetrics(saved.runMetrics) ? saved.runMetrics : null);
      setPositionsEvaluated(saved.tree?.stats.stockfishEvaluations ?? 0);
      setTrapsFound(saved.tree?.stats.traps ?? 0);
      setStage(RUNNING_STAGES.has(saved.stage) ? "cancelled" : saved.stage);
      setRestoredNotice(true);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Persist workspace to browser storage whenever meaningful state changes.
  useEffect(() => {
    if (!activeCourseConfig || (!tree && parts.length === 0)) return;
    const ws: AiChapterWorkspace = {
      version: AI_CHAPTER_WORKSPACE_VERSION,
      key: currentWorkspaceKey,
      updatedAt: new Date().toISOString(),
      course: activeCourseConfig,
      rootLine,
      profile,
      budget,
      chapterTitle,
      stage,
      tree,
      pack,
      parts,
      comments,
      validationReport,
      runMetrics,
    };
    saveWorkspace(ws);
  }, [
    activeCourseConfig,
    currentWorkspaceKey,
    rootLine,
    profile,
    budget,
    chapterTitle,
    stage,
    tree,
    pack,
    parts,
    comments,
    validationReport,
    runMetrics,
  ]);

  // Cleanup any in-flight generation on unmount.
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const generatedLines = useMemo(() => {
    if (!tree) return [];
    return buildChapterLines(tree, comments, {
      language: effectiveLanguage,
      maxLines: budgetConfig.maxLines,
      chapterTitle: chapterTitle.trim() || rootLine.trim() || "Chapter",
    });
  }, [tree, comments, effectiveLanguage, budgetConfig.maxLines, chapterTitle, rootLine]);

  const partsWrittenCount = useMemo(
    () => parts.filter((p) => p.status === "ok").length,
    [parts],
  );

  async function runValidation(
    activePack: ChapterPack,
    currentComments: Record<string, string>,
    signal: AbortSignal,
    writtenParts: readonly AiChapterPartState[],
  ) {
    setStage("validation");
    const validationStart = nowMs();
    let regenerationMs = 0;
    let regenerationAttempted = false;
    const abortableFetch: typeof fetch = (input, init) => {
      const mergedSignal = init?.signal
        ? AbortSignal.any([init.signal, signal])
        : signal;
      return fetchFn(input, { ...init, signal: mergedSignal });
    };
    const routeRegenerator = createRouteRegenerator("/api/admin/courses/ai-chapter/comments", abortableFetch);
    const wrappedRegenerator: typeof routeRegenerator = async (input) => {
      signal.throwIfAborted();
      setStage("regeneration");
      regenerationAttempted = true;
      const regenerationStart = nowMs();
      const result = await routeRegenerator(input);
      regenerationMs += nowMs() - regenerationStart;
      updateMetrics((m) => recordLlmCall(m, result.usage ?? null));
      return result;
    };
    const validated = await validateAndRepairChapterComments(activePack, currentComments, wrappedRegenerator, {
      styleExamplesByNode: styleExamplesByNode(writtenParts),
    });
    signal.throwIfAborted();
    const totalValidationMs = nowMs() - validationStart;
    updateMetrics((m) => {
      let next = recordStageMs(m, "validation", Math.max(0, totalValidationMs - regenerationMs));
      if (regenerationAttempted) next = recordStageMs(next, "regeneration", regenerationMs);
      next = recordValidationSummary(next, validated.report);
      return finishChapterRunMetrics(next, new Date().toISOString());
    });
    setComments(validated.comments);
    setValidationReport(validated.report);
    setStage("ready");
  }

  async function handleGenerate() {
    setErrorText(null);
    setSavedCourse(null);
    setRestoredNotice(false);

    if (courseMode === "existing" && !selectedExistingCourse) {
      setErrorText(tCourseAdmin(locale, "course.admin.ai.error.courseRequired"));
      return;
    }
    if (courseMode === "new" && !newTitle.trim()) {
      setErrorText(tCourseAdmin(locale, "course.admin.ai.error.newCourseTitleRequired"));
      return;
    }
    if (!rootLine.trim()) {
      setErrorText(tCourseAdmin(locale, "course.admin.ai.error.rootLineRequired"));
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;

    setStage("tree");
    setPositionsEvaluated(0);
    setTrapsFound(0);
    setTree(null);
    setPack(null);
    setParts([]);
    setComments({});
    setValidationReport(null);
    setSelectedPackId("root");
    applyMetrics(emptyChapterRunMetrics(new Date().toISOString()));

    const buildStart = nowMs();
    let trapsStartAt: number | null = null;

    try {
      // 1 & 2. Move tree + traps (browser workers + Base XD + persistent eval cache)
      const builtTree = await buildBrowserChapterTree(
        {
          rootLine: rootLine.trim(),
          side: effectiveColor,
          level: effectiveLevel,
          profile,
          budget: { maxDepth: budgetConfig.maxDepth, maxNodes: budgetConfig.maxNodes },
          signal,
          onProgress: (progress) => {
            if (progress.stage === "traps" && trapsStartAt === null) {
              trapsStartAt = nowMs();
            }
            setStage(progress.stage);
            setPositionsEvaluated(progress.positionsEvaluated);
            setTrapsFound(progress.trapsFound);
          },
        },
        { fetchImpl: fetchFn },
      );
      signal.throwIfAborted();
      const buildEnd = nowMs();
      const trapsStart = trapsStartAt ?? buildEnd;
      updateMetrics((m) =>
        recordStageMs(recordStageMs(m, "tree", trapsStart - buildStart, "set"), "traps", buildEnd - trapsStart, "set"),
      );
      setTree(builtTree);
      setPositionsEvaluated(builtTree.stats.stockfishEvaluations);
      setTrapsFound(builtTree.stats.traps);

      // 3. Chapter pack + split into trunk and branches (counted as writing time)
      const writingStart = nowMs();
      let catalog: Awaited<ReturnType<typeof loadCatalog>> | undefined;
      try {
        catalog = await loadCatalog();
      } catch {
        catalog = undefined;
      }
      signal.throwIfAborted();

      const builtPack = await buildChapterPack(builtTree, {
        language: effectiveLanguage,
        catalog,
      });
      signal.throwIfAborted();
      setPack(builtPack);
      if (!chapterTitle.trim()) {
        setChapterTitle(builtPack.context.opening?.name || builtTree.rootLine);
      }

      const split = splitChapterPack(builtPack);
      const initialParts: AiChapterPartState[] = [
        {
          partId: split.trunk.partId,
          kind: "trunk",
          label: tCourseAdmin(locale, "course.admin.ai.part.trunk"),
          nodeIds: split.trunk.nodes.map((n) => n.id),
          part: split.trunk,
          status: "running",
        },
        ...split.branches.map((branch) => ({
          partId: branch.partId,
          kind: "branch" as const,
          label: branch.branchLabel || branch.partId,
          nodeIds: branch.nodes.map((n) => n.id),
          part: branch,
          status: "pending" as const,
        })),
      ];
      setParts(initialParts);
      setStage("writing");

      // 4a. Send trunk first
      const trunkRes = await requestPartComments(split.trunk, undefined, signal, fetchFn);
      signal.throwIfAborted();
      updateMetrics((m) => recordLlmCall(m, trunkRes.usage ?? null));
      if (!trunkRes.ok) {
        updateMetrics((m) => recordStageMs(m, "writing", nowMs() - writingStart));
        setParts((current) =>
          current.map((p) =>
            p.partId === split.trunk.partId
              ? { ...p, status: "error", error: trunkRes.error }
              : p,
          ),
        );
        setStage("error");
        setErrorText(tCourseAdmin(locale, "course.admin.ai.error.pipelineFailed", { message: trunkRes.error }));
        return;
      }

      const afterTrunkParts: AiChapterPartState[] = initialParts.map((p) =>
        p.partId === split.trunk.partId
          ? { ...p, status: "ok", comments: trunkRes.comments, styleExamples: trunkRes.styleExamples, error: undefined }
          : { ...p, status: "running" },
      );
      setParts(afterTrunkParts);
      setComments(mergePartComments(afterTrunkParts));

      // 4b. Send all branch parts in parallel with trunk comments
      const branchResults = await Promise.all(
        split.branches.map(async (branch) => {
          const res = await requestPartComments(branch, trunkRes.comments, signal, fetchFn);
          updateMetrics((m) => recordLlmCall(m, res.usage ?? null));
          setParts((current) =>
            current.map((p) =>
              p.partId === branch.partId
                ? res.ok
                  ? { ...p, status: "ok", comments: res.comments, styleExamples: res.styleExamples, error: undefined }
                  : { ...p, status: "error", error: res.error }
                : p,
            ),
          );
          return { partId: branch.partId, res };
        }),
      );
      signal.throwIfAborted();

      const finalParts: AiChapterPartState[] = afterTrunkParts.map((p) => {
        if (p.kind === "trunk") return p;
        const found = branchResults.find((r) => r.partId === p.partId);
        if (!found) return p;
        return found.res.ok
          ? { ...p, status: "ok", comments: found.res.comments, styleExamples: found.res.styleExamples, error: undefined }
          : { ...p, status: "error", error: found.res.error };
      });
      setParts(finalParts);
      const merged = mergePartComments(finalParts);
      setComments(merged);
      updateMetrics((m) => recordStageMs(m, "writing", nowMs() - writingStart));

      const failedCount = finalParts.filter((p) => p.status === "error").length;
      if (failedCount > 0) {
        setStage("error");
        return;
      }

      // 5. Validation + batch regeneration
      await runValidation(builtPack, merged, signal, finalParts);
    } catch (err) {
      if (signal.aborted) {
        setStage("cancelled");
        return;
      }
      const message = err instanceof Error ? err.message : "Unknown error";
      setStage("error");
      setErrorText(tCourseAdmin(locale, "course.admin.ai.error.pipelineFailed", { message }));
    }
  }

  function handleCancel() {
    abortRef.current?.abort();
    setStage("cancelled");
  }

  async function handleRetryPart(partId: string) {
    if (!pack || isRunning) return;
    const target = parts.find((p) => p.partId === partId);
    if (!target) return;

    setErrorText(null);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const { signal } = controller;

    setStage("writing");
    const retryStart = nowMs();
    setParts((current) =>
      current.map((p) => (p.partId === partId ? { ...p, status: "running", error: undefined } : p)),
    );

    try {
      const trunkPart = parts.find((p) => p.kind === "trunk");
      const trunkComments = target.kind === "branch" ? trunkPart?.comments : undefined;
      const res = await requestPartComments(target.part, trunkComments, signal, fetchFn);
      signal.throwIfAborted();
      updateMetrics((m) => recordLlmCall(m, res.usage ?? null));

      let nextParts: AiChapterPartState[] = parts.map((p) =>
        p.partId === partId
          ? res.ok
            ? { ...p, status: "ok", comments: res.comments, styleExamples: res.styleExamples, error: undefined }
            : { ...p, status: "error", error: res.error }
          : p,
      );

      // If trunk just succeeded, also run any pending branches that were waiting for it.
      if (res.ok && target.kind === "trunk") {
        const pendingBranches = nextParts.filter((p) => p.kind === "branch" && p.status !== "ok");
        if (pendingBranches.length > 0) {
          nextParts = nextParts.map((p) =>
            p.kind === "branch" && p.status !== "ok" ? { ...p, status: "running", error: undefined } : p,
          );
          setParts(nextParts);
          const branchResults = await Promise.all(
            pendingBranches.map(async (b) => {
              const branchRes = await requestPartComments(b.part, res.comments, signal, fetchFn);
              updateMetrics((m) => recordLlmCall(m, branchRes.usage ?? null));
              return { partId: b.partId, res: branchRes };
            }),
          );
          signal.throwIfAborted();
          nextParts = nextParts.map((p) => {
            const found = branchResults.find((r) => r.partId === p.partId);
            if (!found) return p;
            return found.res.ok
              ? { ...p, status: "ok", comments: found.res.comments, styleExamples: found.res.styleExamples, error: undefined }
              : { ...p, status: "error", error: found.res.error };
          });
        }
      }

      setParts(nextParts);
      const merged = { ...comments, ...mergePartComments(nextParts) };
      setComments(merged);
      updateMetrics((m) => recordStageMs(m, "writing", nowMs() - retryStart));

      if (nextParts.every((p) => p.status === "ok")) {
        await runValidation(pack, merged, signal, nextParts);
      } else {
        setStage("error");
      }
    } catch (err) {
      if (signal.aborted) {
        setStage("cancelled");
        return;
      }
      setStage("error");
      setErrorText(
        tCourseAdmin(locale, "course.admin.ai.error.pipelineFailed", {
          message: err instanceof Error ? err.message : "Unknown error",
        }),
      );
    }
  }

  async function handleRevalidate() {
    if (!pack || isRunning) return;
    setErrorText(null);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await runValidation(pack, comments, controller.signal, parts);
    } catch (err) {
      if (controller.signal.aborted) {
        setStage("cancelled");
        return;
      }
      setStage("error");
      setErrorText(
        tCourseAdmin(locale, "course.admin.ai.error.pipelineFailed", {
          message: err instanceof Error ? err.message : "Unknown error",
        }),
      );
    }
  }

  function handleDiscardWorkspace() {
    abortRef.current?.abort();
    clearWorkspace(currentWorkspaceKey);
    setTree(null);
    setPack(null);
    setParts([]);
    setComments({});
    setValidationReport(null);
    applyMetrics(null);
    setChapterTitle("");
    setSelectedPackId("root");
    setPositionsEvaluated(0);
    setTrapsFound(0);
    setStage("idle");
    setErrorText(null);
    setSavedCourse(null);
    setRestoredNotice(false);
  }

  function handleChangeComment(packId: string, next: string) {
    setComments((current) => ({ ...current, [packId]: next }));
  }

  function handleDeleteComment(packId: string) {
    setComments((current) => {
      const next = { ...current };
      delete next[packId];
      return next;
    });
  }

  function handleDeleteBranch(packId: string) {
    if (!tree || packId === "root") return;
    const { tree: pruned, removedPackIds } = pruneChapterTreeBranch(tree, packId);
    if (removedPackIds.length === 0) return;
    setTree(pruned);
    const removedSet = new Set(removedPackIds);
    setComments((current) => {
      const next: Record<string, string> = {};
      for (const [id, text] of Object.entries(current)) {
        if (!removedSet.has(id)) next[id] = text;
      }
      return next;
    });
    if (validationReport) {
      const nextNodes: ChapterValidationReport["nodes"] = {};
      let passed = 0;
      let regenerated = 0;
      let flagged = 0;
      for (const [id, entry] of Object.entries(validationReport.nodes)) {
        if (removedSet.has(id)) continue;
        nextNodes[id] = entry;
        if (entry.status === "passed") passed += 1;
        else if (entry.status === "regenerated") regenerated += 1;
        else flagged += 1;
      }
      setValidationReport({
        passed,
        regenerated,
        flagged,
        total: passed + regenerated + flagged,
        nodes: nextNodes,
      });
    }
    setSelectedPackId("root");
  }

  function handleExportPgn() {
    if (generatedLines.length === 0) return;
    const pgn = chapterLinesToPgn(generatedLines);
    const fileName = pgnFileName(chapterTitle || "ai-chapter");
    downloadTextFile(fileName, pgn);
  }

  function handleExportReport() {
    if (!tree) return;
    setErrorText(null);
    try {
      const report = buildChapterReportExport({
        tree,
        comments,
        courseId: activeCourseConfig?.mode === "existing" ? activeCourseConfig.courseId : null,
        courseTitle: activeCourseConfig?.title ?? null,
        language: effectiveLanguage,
        chapterTitle: chapterTitle.trim() || rootLine.trim(),
        budgetPreset: budgetConfig,
        packMaxBytes: pack?.meta.budget.maxBytes ?? null,
        metrics: runMetrics,
        validationReport,
      });
      const slug = slugify(chapterTitle.trim() || rootLine.trim() || "ai-chapter");
      downloadTextFile(`${slug || "ai-chapter"}-report.json`, JSON.stringify(report, null, 2));
    } catch (err) {
      setErrorText(err instanceof Error ? err.message : String(err));
    }
  }

  async function commitAddToCourse() {
    setErrorText(null);
    setSavedCourse(null);

    if (generatedLines.length === 0) {
      setErrorText(tCourseAdmin(locale, "course.admin.ai.error.noLines"));
      return;
    }

    const pgn = chapterLinesToPgn(generatedLines);
    const blankChapter: CourseChapter = {
      id: crypto.randomUUID(),
      title: chapterTitle.trim() || rootLine.trim() || "Chapter",
      variations: [],
    };

    // Go through the exact same validation & import path as ChapterPgnImport.
    const imported = previewChapterPgn(pgn, blankChapter, {
      color: effectiveColor,
      split: false,
      titleFormat: "headers",
      mainLast: false,
      allowDuplicates: false,
    });
    if ("error" in imported) {
      setErrorText(tCourseAdmin(locale, imported.error.key, imported.error.vars));
      return;
    }

    const newChapter: CourseChapter = {
      ...blankChapter,
      variations: imported.lines.map((line) => ({
        id: line.id,
        title: line.title,
        pgn: line.toPgn(),
        kind: "trainable",
      })),
    };

    let payload: Course;
    let mustExist = false;

    if (courseMode === "existing") {
      if (!selectedExistingCourse) {
        setErrorText(tCourseAdmin(locale, "course.admin.ai.error.courseRequired"));
        return;
      }
      mustExist = true;
      payload = {
        ...selectedExistingCourse,
        chapters: [...selectedExistingCourse.chapters, newChapter],
      };
    } else {
      const trimmedTitle = newTitle.trim();
      if (!trimmedTitle) {
        setErrorText(tCourseAdmin(locale, "course.admin.ai.error.newCourseTitleRequired"));
        return;
      }
      const base = emptyCourse();
      payload = {
        ...base,
        title: trimmedTitle,
        slug: slugify(trimmedTitle),
        theme: "openings",
        color: newColor,
        level: newLevel,
        language: newLanguage,
        status: "draft",
        chapters: [newChapter],
      };
    }

    setSaving(true);
    try {
      const saved = await saveCourseDraftFn(payload, mustExist);
      if (!saved.ok) {
        setErrorText(tCourseAdmin(locale, saved.error.key, saved.error.vars));
        return;
      }
      setCourses((current) => [saved.course, ...current.filter((c) => c.id !== saved.course.id)]);
      setCourseMode("existing");
      setSelectedCourseId(saved.course.id);
      setSavedCourse({ id: saved.course.id, title: saved.course.title });
      clearWorkspace(currentWorkspaceKey);
    } catch (err) {
      setErrorText(
        tCourseAdmin(locale, "course.admin.ai.error.pipelineFailed", {
          message: err instanceof Error ? err.message : "Unknown error",
        }),
      );
    } finally {
      setSaving(false);
    }
  }

  function handleAddToCourseClick() {
    if (courseMode === "existing" && selectedExistingCourse?.status === "published") {
      setConfirmPublished(true);
      return;
    }
    void commitAddToCourse();
  }

  return (
    <div className="min-h-full bg-studio-bg text-studio-fg">
      <CourseChrome admin isAdmin />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-6xl space-y-6 px-4 py-6 outline-none sm:px-6">
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-xl font-semibold text-studio-fg">
              {tCourseAdmin(locale, "course.admin.ai.title")}
            </h1>
            <p className="text-body text-studio-muted">
              {tCourseAdmin(locale, "course.admin.ai.subtitle")}
            </p>
          </div>
          <Link
            href="/courses/admin"
            className="rounded-lg border border-studio-border px-3 py-1.5 text-caption font-medium text-studio-fg hover:bg-studio-hover"
          >
            {tCourseAdmin(locale, "course.admin.ai.backToAdmin")}
          </Link>
        </header>

        {restoredNotice && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-caption text-studio-muted">
            <span>{tCourseAdmin(locale, "course.admin.ai.restoredNotice")}</span>
            <Button variant="ghost" size="sm" onClick={handleDiscardWorkspace}>
              {tCourseAdmin(locale, "course.admin.ai.discardWorkspace")}
            </Button>
          </div>
        )}

        {errorText && (
          <p role="alert" className="rounded-lg border border-studio-warning-border bg-studio-warning-bg px-3 py-2 text-body text-studio-warning-fg">
            {errorText}
          </p>
        )}

        {savedCourse && (
          <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-studio-border bg-studio-chrome px-3 py-2.5 text-body text-studio-fg">
            <span>{tCourseAdmin(locale, "course.admin.ai.addedSuccess", { title: savedCourse.title })}</span>
            <Link
              href={`/courses/admin?course=${encodeURIComponent(savedCourse.id)}`}
              className="font-semibold text-studio-accent-text hover:underline"
            >
              {tCourseAdmin(locale, "course.admin.ai.openCourse")}
            </Link>
          </div>
        )}

        {/* Course picker */}
        <section className="space-y-4 rounded-xl border border-studio-border bg-studio-surface p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-title font-semibold text-studio-fg">
              {tCourseAdmin(locale, "course.admin.ai.courseSection")}
            </h2>
            <div className="flex gap-2" role="radiogroup" aria-label={tCourseAdmin(locale, "course.admin.ai.courseSection")}>
              <button
                type="button"
                role="radio"
                aria-checked={courseMode === "existing"}
                disabled={isRunning || courses.length === 0}
                onClick={() => setCourseMode("existing")}
                className={`rounded-lg border px-3 py-1.5 text-caption font-medium ${
                  courseMode === "existing"
                    ? "border-studio-accent bg-studio-hover-strong text-studio-fg"
                    : "border-studio-border text-studio-muted hover:bg-studio-hover"
                }`}
              >
                {tCourseAdmin(locale, "course.admin.ai.courseExisting")}
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={courseMode === "new"}
                disabled={isRunning}
                onClick={() => setCourseMode("new")}
                className={`rounded-lg border px-3 py-1.5 text-caption font-medium ${
                  courseMode === "new"
                    ? "border-studio-accent bg-studio-hover-strong text-studio-fg"
                    : "border-studio-border text-studio-muted hover:bg-studio-hover"
                }`}
              >
                {tCourseAdmin(locale, "course.admin.ai.courseNew")}
              </button>
            </div>
          </div>

          {courseMode === "existing" ? (
            <label className="block text-caption text-studio-muted">
              {tCourseAdmin(locale, "course.admin.ai.selectCourse")}
              <select
                value={selectedCourseId}
                disabled={isRunning}
                onChange={(event) => setSelectedCourseId(event.target.value)}
                className="mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
              >
                <option value="">{tCourseAdmin(locale, "course.admin.ai.selectCoursePlaceholder")}</option>
                {courses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.title} · {tCourseAdmin(locale, STATUS_BADGE_KEY[course.status])}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="space-y-3">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="block text-caption text-studio-muted sm:col-span-2 lg:col-span-1">
                  {tCourseAdmin(locale, "course.admin.field.title")}
                  <input
                    type="text"
                    value={newTitle}
                    disabled={isRunning}
                    onChange={(event) => setNewTitle(event.target.value)}
                    className="mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
                  />
                </label>
                <label className="block text-caption text-studio-muted">
                  {tCourseAdmin(locale, "course.admin.field.pieces")}
                  <select
                    value={newColor}
                    disabled={isRunning}
                    onChange={(event) => {
                      if (isCourseColor(event.target.value)) setNewColor(event.target.value);
                    }}
                    className="mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
                  >
                    <option value="white">{tCourseAdmin(locale, "course.admin.field.colorWhite")}</option>
                    <option value="black">{tCourseAdmin(locale, "course.admin.field.colorBlack")}</option>
                  </select>
                </label>
                <label className="block text-caption text-studio-muted">
                  {tCourseAdmin(locale, "course.admin.field.level")}
                  <select
                    value={newLevel}
                    disabled={isRunning}
                    onChange={(event) => {
                      if (isCourseLevel(event.target.value)) setNewLevel(event.target.value);
                    }}
                    className="mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
                  >
                    {COURSE_LEVELS.map((lvl) => (
                      <option key={lvl} value={lvl}>
                        {tCourseAdmin(locale, LEVEL_KEYS[lvl])}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block text-caption text-studio-muted">
                  {tCourseAdmin(locale, "course.admin.field.language")}
                  <select
                    value={newLanguage}
                    disabled={isRunning}
                    onChange={(event) => {
                      if (isCourseLanguage(event.target.value)) setNewLanguage(event.target.value);
                    }}
                    className="mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
                  >
                    <option value="pt-br">{tCourseAdmin(locale, "course.admin.field.languagePt")}</option>
                    <option value="en">{tCourseAdmin(locale, "course.admin.field.languageEn")}</option>
                  </select>
                </label>
              </div>
              <p className="text-caption text-studio-faint">
                {tCourseAdmin(locale, "course.admin.ai.newCourseDraftNote")}
              </p>
            </div>
          )}

          {activeCourseConfig && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-caption text-studio-muted">
              <span className="font-semibold text-studio-fg">{tCourseAdmin(locale, "course.admin.ai.inherited")}:</span>
              <span>
                {tCourseAdmin(locale, "course.admin.ai.inheritedSide")}:{" "}
                <strong className="text-studio-fg">
                  {tCourseAdmin(
                    locale,
                    effectiveColor === "white" ? "course.admin.field.colorWhite" : "course.admin.field.colorBlack",
                  )}
                </strong>
              </span>
              <span>
                {tCourseAdmin(locale, "course.admin.ai.inheritedLevel")}:{" "}
                <strong className="text-studio-fg">{tCourseAdmin(locale, LEVEL_KEYS[effectiveLevel])}</strong>
              </span>
              <span>
                {tCourseAdmin(locale, "course.admin.ai.inheritedLanguage")}:{" "}
                <strong className="text-studio-fg">
                  {tCourseAdmin(
                    locale,
                    effectiveLanguage === "pt-br" ? "course.admin.field.languagePt" : "course.admin.field.languageEn",
                  )}
                </strong>
              </span>
            </div>
          )}
        </section>

        {/* Chapter setup form */}
        <section className="space-y-4 rounded-xl border border-studio-border bg-studio-surface p-4">
          <h2 className="text-title font-semibold text-studio-fg">
            {tCourseAdmin(locale, "course.admin.ai.formSection")}
          </h2>

          <RootLineBoardInput
            value={rootLine}
            onChange={setRootLine}
            orientation={effectiveColor}
            disabled={isRunning}
            locale={locale}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-caption text-studio-muted">
              {tCourseAdmin(locale, "course.admin.ai.profile")}
              <select
                value={profile}
                disabled={isRunning}
                onChange={(event) => {
                  const val = event.target.value;
                  if (val === "solida" || val === "pratica" || val === "armadilha") setProfile(val);
                }}
                className="mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
              >
                {PROFILE_IDS.map((id) => (
                  <option key={id} value={id}>
                    {tCourseAdmin(locale, PROFILE_KEYS[id])}
                  </option>
                ))}
              </select>
            </label>

            <label className="block text-caption text-studio-muted">
              {tCourseAdmin(locale, "course.admin.ai.budget")}
              <select
                value={budget}
                disabled={isRunning}
                onChange={(event) => {
                  if (isBudgetPresetId(event.target.value)) setBudget(event.target.value);
                }}
                className="mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
              >
                {CHAPTER_BUDGET_PRESET_IDS.map((id) => (
                  <option key={id} value={id}>
                    {tCourseAdmin(locale, BUDGET_KEYS[id])}
                  </option>
                ))}
              </select>
              <span className="mt-1 block text-caption text-studio-faint">
                {tCourseAdmin(locale, "course.admin.ai.budgetSummary", {
                  depth: formatInteger(locale, budgetConfig.maxDepth),
                  nodes: formatInteger(locale, budgetConfig.maxNodes),
                  lines: formatInteger(locale, budgetConfig.maxLines),
                })}
              </span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button disabled={isRunning} onClick={() => void handleGenerate()}>
              {tCourseAdmin(locale, "course.admin.ai.generate")}
            </Button>
            {isRunning && (
              <Button variant="ghost" onClick={handleCancel}>
                {tCourseAdmin(locale, "course.admin.ai.cancel")}
              </Button>
            )}
            {(tree || parts.length > 0) && !isRunning && (
              <Button variant="ghost" onClick={handleDiscardWorkspace}>
                {tCourseAdmin(locale, "course.admin.ai.discardWorkspace")}
              </Button>
            )}
          </div>
        </section>

        {/* Progress & per-part retry */}
        {(stage !== "idle" || parts.length > 0) && (
          <section className="space-y-3 rounded-xl border border-studio-border bg-studio-surface p-4" aria-live="polite">
            <h2 className="text-title font-semibold text-studio-fg">
              {tCourseAdmin(locale, "course.admin.ai.progressSection")}
            </h2>
            <dl className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-studio-border bg-studio-chrome p-3">
                <dt className="text-caption text-studio-muted">{tCourseAdmin(locale, "course.admin.ai.metric.stage")}</dt>
                <dd className="mt-1 text-body font-semibold text-studio-fg">{tCourseAdmin(locale, STAGE_KEYS[stage])}</dd>
              </div>
              <div className="rounded-lg border border-studio-border bg-studio-chrome p-3">
                <dt className="text-caption text-studio-muted">{tCourseAdmin(locale, "course.admin.ai.metric.positions")}</dt>
                <dd className="mt-1 text-body font-semibold text-studio-fg">{formatInteger(locale, positionsEvaluated)}</dd>
              </div>
              <div className="rounded-lg border border-studio-border bg-studio-chrome p-3">
                <dt className="text-caption text-studio-muted">{tCourseAdmin(locale, "course.admin.ai.metric.traps")}</dt>
                <dd className="mt-1 text-body font-semibold text-studio-fg">{formatInteger(locale, trapsFound)}</dd>
              </div>
              <div className="rounded-lg border border-studio-border bg-studio-chrome p-3">
                <dt className="text-caption text-studio-muted">{tCourseAdmin(locale, "course.admin.ai.metric.parts")}</dt>
                <dd className="mt-1 text-body font-semibold text-studio-fg">
                  {parts.length > 0
                    ? `${formatInteger(locale, partsWrittenCount)} / ${formatInteger(locale, parts.length)}`
                    : "—"}
                </dd>
              </div>
            </dl>

            {runMetrics &&
              (runMetrics.llmCalls > 0 || Object.values(runMetrics.stagesMs).some((v) => v !== null)) && (
                <div className="space-y-2">
                  <h3 className="text-body font-semibold text-studio-fg">
                    {tCourseAdmin(locale, "course.admin.ai.metricsHeading")}
                  </h3>
                  <dl className="grid gap-2 text-caption sm:grid-cols-3">
                    {(["tree", "traps", "writing", "validation", "regeneration"] as const).map(
                      (stageKey) =>
                        runMetrics.stagesMs[stageKey] !== null && (
                          <div
                            key={stageKey}
                            className="rounded-lg border border-studio-border bg-studio-chrome px-3 py-2"
                          >
                            <dt className="text-studio-muted">{tCourseAdmin(locale, STAGE_KEYS[stageKey])}</dt>
                            <dd className="mt-0.5 font-semibold text-studio-fg">
                              {formatInteger(locale, runMetrics.stagesMs[stageKey] ?? 0)} ms
                            </dd>
                          </div>
                        ),
                    )}
                    <div className="rounded-lg border border-studio-border bg-studio-chrome px-3 py-2">
                      <dt className="text-studio-muted">{tCourseAdmin(locale, "course.admin.ai.metric.llmCalls")}</dt>
                      <dd className="mt-0.5 font-semibold text-studio-fg">{formatInteger(locale, runMetrics.llmCalls)}</dd>
                    </div>
                    <div className="rounded-lg border border-studio-border bg-studio-chrome px-3 py-2">
                      <dt className="text-studio-muted">{tCourseAdmin(locale, "course.admin.ai.metric.promptTokens")}</dt>
                      <dd className="mt-0.5 font-semibold text-studio-fg">
                        {runMetrics.promptTokens === null ? "—" : formatInteger(locale, runMetrics.promptTokens)}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-studio-border bg-studio-chrome px-3 py-2">
                      <dt className="text-studio-muted">{tCourseAdmin(locale, "course.admin.ai.metric.completionTokens")}</dt>
                      <dd className="mt-0.5 font-semibold text-studio-fg">
                        {runMetrics.completionTokens === null ? "—" : formatInteger(locale, runMetrics.completionTokens)}
                      </dd>
                    </div>
                    <div className="rounded-lg border border-studio-border bg-studio-chrome px-3 py-2">
                      <dt className="text-studio-muted">{tCourseAdmin(locale, "course.admin.ai.metric.cost")}</dt>
                      <dd className="mt-0.5 font-semibold text-studio-fg">
                        {runMetrics.cost === null ? "—" : runMetrics.cost.toFixed(4)}
                      </dd>
                    </div>
                  </dl>
                  {runMetrics.validation && (
                    <p className="text-caption text-studio-muted">
                      {tCourseAdmin(locale, "course.admin.ai.validationSummary", {
                        passed: formatInteger(locale, runMetrics.validation.passed),
                        regenerated: formatInteger(locale, runMetrics.validation.regenerated),
                        flagged: formatInteger(locale, runMetrics.validation.stillFailing),
                      })}
                    </p>
                  )}
                </div>
              )}

            {parts.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-body font-semibold text-studio-fg">
                    {tCourseAdmin(locale, "course.admin.ai.partsHeading")}
                  </h3>
                  {pack && !isRunning && parts.every((p) => p.status === "ok") && (
                    <Button variant="ghost" size="sm" onClick={() => void handleRevalidate()}>
                      {tCourseAdmin(locale, "course.admin.ai.revalidate")}
                    </Button>
                  )}
                </div>
                <ul className="space-y-1.5">
                  {parts.map((part) => (
                    <li
                      key={part.partId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-caption"
                    >
                      <div className="min-w-0">
                        <span className="font-medium text-studio-fg">{part.label}</span>
                        {part.error && <span className="ml-2 text-studio-warning-fg">{part.error}</span>}
                      </div>
                      <div className="flex items-center gap-2">
                        <span
                          className={
                            part.status === "error"
                              ? "font-semibold text-studio-warning-fg"
                              : part.status === "ok"
                                ? "font-semibold text-studio-fg"
                                : "text-studio-muted"
                          }
                        >
                          {tCourseAdmin(locale, PART_STATUS_KEYS[part.status])}
                        </span>
                        {part.status === "error" && !isRunning && (
                          <Button variant="ghost" size="sm" onClick={() => void handleRetryPart(part.partId)}>
                            {tCourseAdmin(locale, "course.admin.ai.part.retry")}
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        {/* Workspace preview & editing */}
        {tree && (
          <>
            <AiChapterPreview
              tree={tree}
              comments={comments}
              validationReport={validationReport}
              selectedPackId={selectedPackId}
              onSelectPackId={setSelectedPackId}
              onChangeComment={handleChangeComment}
              onDeleteComment={handleDeleteComment}
              onDeleteBranch={handleDeleteBranch}
              readOnly={isRunning}
              chapterTitle={chapterTitle}
              onChangeChapterTitle={setChapterTitle}
              lines={generatedLines}
              lineCap={budgetConfig.maxLines}
              orientation={effectiveColor}
              locale={locale}
            />

            <div className="flex flex-wrap items-center justify-end gap-3">
              <Button variant="ghost" disabled={isRunning} onClick={handleExportReport}>
                {tCourseAdmin(locale, "course.admin.ai.exportReport")}
              </Button>
              <Button variant="ghost" disabled={generatedLines.length === 0 || isRunning} onClick={handleExportPgn}>
                {tCourseAdmin(locale, "course.admin.ai.exportPgn")}
              </Button>
              <Button
                disabled={saving || isRunning || generatedLines.length === 0}
                onClick={handleAddToCourseClick}
              >
                {saving
                  ? tCourseAdmin(locale, "course.admin.ai.adding")
                  : tCourseAdmin(locale, "course.admin.ai.addToCourse")}
              </Button>
            </div>
          </>
        )}
      </main>

      {confirmPublished && selectedExistingCourse && (
        <Dialog
          title={tCourseAdmin(locale, "course.admin.ai.publishConfirmTitle")}
          onClose={() => setConfirmPublished(false)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmPublished(false)}>
                {tCourseAdmin(locale, "course.admin.ai.publishConfirmCancel")}
              </Button>
              <Button
                disabled={saving}
                onClick={() => {
                  setConfirmPublished(false);
                  void commitAddToCourse();
                }}
              >
                {tCourseAdmin(locale, "course.admin.ai.publishConfirmAction")}
              </Button>
            </>
          }
        >
          <p>
            {tCourseAdmin(locale, "course.admin.ai.publishConfirmBody", {
              title: selectedExistingCourse.title,
            })}
          </p>
        </Dialog>
      )}
    </div>
  );
}
