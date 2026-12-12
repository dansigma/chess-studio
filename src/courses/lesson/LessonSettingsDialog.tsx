"use client";

import { useId } from "react";
import { Settings } from "lucide-react";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger, formatMultiplier } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button, IconButton } from "@/src/studio/ui/Button";
import { Dialog } from "@/src/studio/ui/Dialog";
import {
  LESSON_MAX_ATTEMPTS_MAX,
  LESSON_MAX_ATTEMPTS_MIN,
  LESSON_SPEED_MAX,
  LESSON_SPEED_MIN,
  LESSON_SPEED_STEP,
  type LessonSettings,
} from "./lesson-settings";

/**
 * SIG-1792: the lesson gear. The trigger paints the same Settings gear in
 * the lesson header and in Review; the dialog (studio `Dialog`: Escape
 * closes, focus is trapped inside and restored to the trigger) edits the
 * per-device preferences live — the parents pause their timers and lesson
 * shortcuts while it is open, so nothing auto-plays behind the modal.
 */
export function LessonSettingsTrigger({
  locale,
  onOpen,
  open = false,
}: {
  locale: SiteLocale;
  onOpen: () => void;
  open?: boolean;
}) {
  return (
    <IconButton
      label={tCourse(locale, "course.lesson.settings.open")}
      aria-haspopup="dialog"
      aria-expanded={open}
      onClick={onOpen}
    >
      <Settings size={16} aria-hidden="true" />
    </IconButton>
  );
}

export function LessonSettingsDialog({
  locale,
  settings,
  onChange,
  onReset,
  onClose,
}: {
  locale: SiteLocale;
  settings: LessonSettings;
  onChange: (patch: Partial<LessonSettings>) => void;
  onReset: () => void;
  onClose: () => void;
}) {
  const panelId = `lesson-settings-${useId().replace(/:/g, "")}`;
  const teachSliderId = `${panelId}-teach-speed`;
  const quizSliderId = `${panelId}-quiz-speed`;
  const attemptsSliderId = `${panelId}-max-attempts`;
  const reducedMotionId = `${panelId}-reduced-motion`;

  const sliderClass =
    "w-full accent-studio-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-accent disabled:opacity-50";
  const checkboxClass =
    "size-4 shrink-0 accent-studio-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-accent disabled:opacity-50";

  const speedValue = (speed: number) =>
    tCourse(locale, "course.lesson.settings.speedValue", {
      speed: formatMultiplier(locale, speed),
    });

  return (
    <Dialog
      title={tCourse(locale, "course.lesson.settings.open")}
      onClose={onClose}
      footer={
        <Button variant="secondary" onClick={onReset}>
          {tCourse(locale, "course.lesson.settings.reset")}
        </Button>
      }
    >
      <div className="space-y-4 text-body text-studio-fg">
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={teachSliderId} className="font-medium">
              {tCourse(locale, "course.lesson.settings.teachSpeed")}
            </label>
            <output htmlFor={teachSliderId} className="tabular-nums text-studio-muted">
              {speedValue(settings.teachSpeed)}
            </output>
          </div>
          <input
            id={teachSliderId}
            type="range"
            min={LESSON_SPEED_MIN}
            max={LESSON_SPEED_MAX}
            step={LESSON_SPEED_STEP}
            value={settings.teachSpeed}
            aria-valuetext={speedValue(settings.teachSpeed)}
            aria-describedby={reducedMotionId}
            onChange={(event) => onChange({ teachSpeed: Number(event.target.value) })}
            className={sliderClass}
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor={quizSliderId} className="font-medium">
              {tCourse(locale, "course.lesson.settings.quizSpeed")}
            </label>
            <output htmlFor={quizSliderId} className="tabular-nums text-studio-muted">
              {speedValue(settings.quizSpeed)}
            </output>
          </div>
          <input
            id={quizSliderId}
            type="range"
            min={LESSON_SPEED_MIN}
            max={LESSON_SPEED_MAX}
            step={LESSON_SPEED_STEP}
            value={settings.quizSpeed}
            aria-valuetext={speedValue(settings.quizSpeed)}
            aria-describedby={reducedMotionId}
            onChange={(event) => onChange({ quizSpeed: Number(event.target.value) })}
            className={sliderClass}
          />
        </div>
        <p id={reducedMotionId} className="text-caption text-studio-muted">
          {tCourse(locale, "course.lesson.settings.reducedMotionNote")}
        </p>

        <div className="space-y-2 border-t border-studio-border pt-3">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={settings.highlightLegalMoves}
              onChange={(event) => onChange({ highlightLegalMoves: event.target.checked })}
              className={checkboxClass}
            />
            <span>{tCourse(locale, "course.lesson.settings.highlightLegalMoves")}</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={settings.guidedWhileLearning}
              onChange={(event) => onChange({ guidedWhileLearning: event.target.checked })}
              className={checkboxClass}
            />
            <span>{tCourse(locale, "course.lesson.settings.guidedWhileLearning")}</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={settings.guidedWhileReviewing}
              onChange={(event) => onChange({ guidedWhileReviewing: event.target.checked })}
              className={checkboxClass}
            />
            <span>{tCourse(locale, "course.lesson.settings.guidedWhileReviewing")}</span>
          </label>
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={settings.hideHintInRecap}
              onChange={(event) => onChange({ hideHintInRecap: event.target.checked })}
              className={checkboxClass}
            />
            <span>{tCourse(locale, "course.lesson.settings.hideHintInRecap")}</span>
          </label>
        </div>

        <div className="space-y-2 border-t border-studio-border pt-3">
          <label className="flex cursor-pointer items-center gap-2">
            <input
              type="checkbox"
              checked={settings.immediateRetry}
              onChange={(event) => onChange({ immediateRetry: event.target.checked })}
              className={checkboxClass}
            />
            <span>{tCourse(locale, "course.lesson.settings.immediateRetry")}</span>
          </label>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor={attemptsSliderId} className="font-medium">
                {tCourse(locale, "course.lesson.settings.maxAttempts")}
              </label>
              <output htmlFor={attemptsSliderId} className="tabular-nums text-studio-muted">
                {formatInteger(locale, settings.maxAttempts)}
              </output>
            </div>
            <input
              id={attemptsSliderId}
              type="range"
              min={LESSON_MAX_ATTEMPTS_MIN}
              max={LESSON_MAX_ATTEMPTS_MAX}
              step={1}
              value={settings.maxAttempts}
              disabled={!settings.immediateRetry}
              aria-valuetext={formatInteger(locale, settings.maxAttempts)}
              onChange={(event) => onChange({ maxAttempts: Number(event.target.value) })}
              className={sliderClass}
            />
          </div>
        </div>
      </div>
    </Dialog>
  );
}
