"use client";

import { useEffect, useRef, useState } from "react";
import type { MarkColor } from "@/src/chess/marks";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";
import type { CourseDraft } from "./admin-draft";
import { previewQuality, type QualityAction, type QualityChange } from "./quality";

type Source = Pick<CourseDraft, "id" | "chapters" | "color">;
type Action = QualityAction["kind"] | "engine";

const actions: Action[] = ["keys", "nags", "arrows", "recolor", "eco", "engine"];
const colors = ["G", "Y", "R", "B"] as const;
const field = "rounded border border-studio-border bg-studio-bg px-2 py-1 text-studio-fg";

export function QualityPanel({ draft, locale, disabled, onApply }: {
  draft: Source;
  locale: SiteLocale;
  disabled: boolean;
  onApply: (source: Source, changes: QualityChange[]) => void;
}) {
  const [action, setAction] = useState<Action>("keys");
  const [rule, setRule] = useState<"common" | "order">("common");
  const [overwrite, setOverwrite] = useState(false);
  const [markColor, setMarkColor] = useState<MarkColor>("G");
  const [centipawns, setCentipawns] = useState("30");
  const [depth, setDepth] = useState("14");
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<"error" | "stopped" | "applied" | null>(null);
  const [preview, setPreview] = useState<{ source: Source; changes: QualityChange[] } | null>(null);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const t = (key: Parameters<typeof tCourseAdmin>[1], vars?: Parameters<typeof tCourseAdmin>[2]) =>
    tCourseAdmin(locale, key, vars);
  const stale = preview && (preview.source.id !== draft.id || preview.source.chapters !== draft.chapters ||
    preview.source.color !== draft.color);
  const changeCount = preview?.changes.reduce((count, change) => count + change.changes, 0) ?? 0;
  const changedLines = preview?.changes.filter((change) => change.nextPgn !== undefined).length ?? 0;
  const validEngineOptions = /^\d+$/.test(depth) && Number(depth) >= 8 && Number(depth) <= 18 &&
    /^\d+$/.test(centipawns) && Number(centipawns) <= 300;
  const hasPgn = draft.chapters.some((chapter) => chapter.variations.some((line) => line.pgn.trim()));

  async function generatePreview() {
    const controller = new AbortController();
    running.current = controller;
    setPreview(null);
    setNotice(null);
    setProgress(null);
    setBusy(true);
    try {
      let changes: QualityChange[];
      if (action === "engine") {
        const { runQualityEngine } = await import("./quality-engine");
        controller.signal.throwIfAborted();
        changes = await runQualityEngine(draft.chapters, draft.color, {
          centipawns: Number(centipawns), depth: Number(depth), signal: controller.signal,
          onProgress: (done, total) => setProgress({ done, total }),
        });
      } else {
        let options: QualityAction;
        switch (action) {
          case "keys": options = { kind: action, rule, overwrite }; break;
          case "recolor": options = { kind: action, color: markColor }; break;
          case "eco": {
            const { loadCatalog } = await import("@/src/lib/openings-catalog");
            const { indexCatalogOpenings } = await import("@/src/lib/line-opening");
            const catalog = await loadCatalog();
            controller.signal.throwIfAborted();
            options = { kind: action, openings: indexCatalogOpenings(catalog) };
            break;
          }
          default: options = { kind: action };
        }
        changes = previewQuality(draft.chapters, draft.color, options);
      }
      if (!controller.signal.aborted) setPreview({ source: draft, changes });
    } catch {
      if (!controller.signal.aborted) setNotice("error");
    } finally {
      if (running.current === controller) {
        running.current = null;
        setBusy(false);
        setProgress(null);
      }
    }
  }

  return (
    <div className="space-y-3 text-body">
      <fieldset disabled={disabled || busy || !!preview} className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1">
          {t("course.admin.quality.action")}
          <select className={field} value={action} onChange={(event) => {
            setAction(event.target.value as Action);
            setNotice(null);
          }}>
            {actions.map((kind) => <option key={kind} value={kind}>{t(`course.admin.quality.${kind}`)}</option>)}
          </select>
        </label>
        {action === "keys" ? (
          <>
            <label className="grid gap-1">
              {t("course.admin.quality.keyRule")}
              <select className={field} value={rule} onChange={(event) => setRule(event.target.value as typeof rule)}>
                <option value="common">{t("course.admin.quality.common")}</option>
                <option value="order">{t("course.admin.quality.order")}</option>
              </select>
            </label>
            <label className="flex items-center gap-2 py-1">
              <input type="checkbox" checked={overwrite} onChange={(event) => setOverwrite(event.target.checked)} />
              {t("course.admin.quality.overwrite")}
            </label>
          </>
        ) : null}
        {action === "recolor" ? (
          <label className="grid gap-1">
            {t("course.admin.quality.color")}
            <select className={field} value={markColor} onChange={(event) => setMarkColor(event.target.value as MarkColor)}>
              {colors.map((color) => <option key={color} value={color}>{t(`course.admin.quality.color.${color}`)}</option>)}
            </select>
          </label>
        ) : null}
        {action === "engine" ? (
          <>
            <label className="grid gap-1">
              {t("course.admin.quality.centipawns")}
              <input className={`${field} w-24`} inputMode="numeric" value={centipawns} onChange={(event) => setCentipawns(event.target.value)} />
            </label>
            <label className="grid gap-1">
              {t("course.admin.quality.depth")}
              <input className={`${field} w-24`} inputMode="numeric" value={depth} onChange={(event) => setDepth(event.target.value)} />
            </label>
          </>
        ) : null}
        <Button onClick={() => void generatePreview()} disabled={!hasPgn || (action === "engine" && !validEngineOptions)}>
          {t("course.admin.quality.preview")}
        </Button>
      </fieldset>
      {busy ? (
        <div className="flex items-center gap-3">
          <span role="status">{progress ? t("course.admin.quality.progress", progress) : t("course.admin.quality.preparing")}</span>
          <Button onClick={() => {
            running.current?.abort();
            running.current = null;
            setBusy(false);
            setProgress(null);
            setNotice("stopped");
          }}>{t("course.admin.quality.stop")}</Button>
        </div>
      ) : null}
      {notice ? <p role="status">{t(`course.admin.quality.${notice}`)}</p> : null}
      {preview ? (
        <section className="space-y-2 rounded border border-studio-border p-3" aria-label={t("course.admin.quality.preview")}>
          <p role="status">
            {stale ? t("course.admin.quality.stale") : t("course.admin.quality.count", { changes: changeCount, lines: changedLines })}
          </p>
          <ul className="max-h-80 space-y-2 overflow-y-auto">
            {preview.changes.map((change) => (
              <li key={JSON.stringify([change.chapterId, change.lineId])}>
                <span className="font-medium">{change.label}</span>
                {change.changes ? <span> · {t("course.admin.quality.lineCount", { count: change.changes })}</span> : null}
                {change.details.length ? <p className="break-words text-studio-muted">{change.details.join(" · ")}</p> : null}
                {change.skipped ? <p>{t("course.admin.quality.skipped")}</p> : null}
                {change.dubious ? <p>{t("course.admin.quality.dubious", { moves: change.dubious.join(" · ") })}</p> : null}
                {change.equivalentWithoutMain ? <p>{t("course.admin.quality.equivalentWithoutMain", { moves: change.equivalentWithoutMain.join(" · ") })}</p> : null}
              </li>
            ))}
          </ul>
          <div className="flex gap-2">
            <Button variant="primary" disabled={disabled || !!stale || !changeCount} onClick={() => {
              onApply(preview.source, preview.changes);
              setPreview(null);
              setNotice("applied");
            }}>{t("course.admin.quality.apply")}</Button>
            <Button onClick={() => setPreview(null)}>{t("course.admin.publishConfirm.cancel")}</Button>
          </div>
        </section>
      ) : null}
    </div>
  );
}
