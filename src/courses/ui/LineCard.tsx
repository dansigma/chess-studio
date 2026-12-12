"use client";

import { Fragment, useState } from "react";
import { BookOpen, GraduationCap, MoreHorizontal, RotateCcw } from "lucide-react";
import { IconButton, buttonClasses } from "@/src/studio/ui/Button";
import { MenuItem, MenuSurface } from "@/src/studio/ui/Menu";
import { isTrainable, withStudyFilter, type StudyFilter } from "../variation-types";
import Link from "next/link";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { lineAction, lineTags } from "../line-list";
import { lineStatus } from "../line-status";
import { dueMoves } from "../progress";
import { reviewHref } from "../review-queue";
import type { CourseVariation, VariationProgress } from "../types";

const TAG = "inline-flex shrink-0 items-center rounded-full border border-studio-border bg-studio-hover-subtle px-2 py-0.5 text-caption font-medium";

/**
 * SIG-1641: one line of a chapter. Name, the whole line in notation (clipped
 * with an ellipsis on phones), tags, ONE contextual button (Learn N / Review N
 * / View) and a small menu with pause/resume and reset.
 * SIG-1703: Aprender is primary + GraduationCap, Revisar N is the warning
 * (review) variant + RotateCcw + count, Ver is secondary + BookOpen; the
 * notation is dense tabular text with the move numbers muted, and the
 * status pill is hidden while the CTA already says Aprender.
 */
export function LineCard({
  courseSlug,
  courseHref,
  variation,
  number,
  progress,
  newMoveCount,
  notation,
  locale,
  now,
  filter = "all",
  onPause,
  onReset,
}: {
  courseSlug: string;
  courseHref?: string;
  variation: CourseVariation;
  /** 1-based position inside the chapter. */
  number: number;
  progress: Readonly<Record<string, VariationProgress | undefined>>;
  locale: SiteLocale;
  newMoveCount?: number;
  /** The line in SAN with move numbers; absent until the gated content loads. */
  notation?: string;
  now: Date;
  filter?: StudyFilter;
  onPause?: (id: string, paused: boolean) => Promise<string | null>;
  onReset?: (id: string) => Promise<string | null>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => {
    setMenuOpen(false);
    setConfirming(false);
  };
  const trainable = isTrainable(variation);
  const status = lineStatus(progress[variation.id], now);
  const paused = status === "paused";
  const base = courseHref ?? `/courses/${courseSlug}`;
  // SIG-1640: the moves of this line due now; the link opens a session limited to it.
  const dueCount = trainable && base === `/courses/${courseSlug}` ? dueMoves([variation.id], progress, now).size : 0;
  const newMoves = trainable && !paused ? newMoveCount ?? 0 : 0;
  const action = lineAction({ trainable, paused, newMoves, dueMoves: dueCount });
  const lineHref = withStudyFilter(`${base}/${variation.id}`, filter);
  const tags = lineTags(variation, status);
  // SIG-1703: the Aprender CTA already says there is something to learn, so
  // the default "Não aprendida" pill next to it is just noise.
  const showStatus = trainable && action !== "learn" && !tags.includes("difficult");
  const count = (value: number) => formatInteger(locale, value);
  const menu = trainable && (onPause || onReset);
  return (
    <li className="min-w-0 rounded-lg border border-studio-border bg-studio-chrome px-3 py-2.5 hover:border-studio-border-strong">
      <div className="flex items-center gap-2">
        <span
          aria-hidden
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-studio-hover text-caption font-medium tabular-nums text-studio-muted"
        >
          {count(number)}
        </span>
        <Link href={lineHref} data-line-open className="flex min-h-6 min-w-0 flex-1 items-center text-body text-studio-fg hover:underline">
          <span className="sr-only">{tCourse(locale, "course.line.order", { n: count(number) })}</span>
          <span className="block min-w-0 truncate">{variation.title}</span>
        </Link>
        {action === "learn" ? (
          <Link
            href={lineHref}
            data-line-learn
            className={buttonClasses({ variant: "primary", size: "sm", className: "shrink-0" })}
          >
            <GraduationCap size={14} aria-hidden="true" />
            {tCourse(locale, "course.line.learnCount", { count: count(newMoves) })}
          </Link>
        ) : action === "review" ? (
          <Link
            href={withStudyFilter(reviewHref(courseSlug, undefined, variation.id), filter)}
            data-line-review
            aria-label={tCourse(locale, "course.line.reviewAria", { count: count(dueCount), title: variation.title })}
            className={buttonClasses({ variant: "review", size: "sm", className: "shrink-0" })}
          >
            <RotateCcw size={14} aria-hidden="true" />
            {tCourse(locale, "course.line.review", { count: count(dueCount) })}
          </Link>
        ) : (
          <Link
            href={lineHref}
            data-line-view
            className={buttonClasses({ variant: "secondary", size: "sm", className: "shrink-0" })}
          >
            <BookOpen size={14} aria-hidden="true" />
            {tCourse(locale, "course.line.view")}
          </Link>
        )}
        {menu ? (
          <div
            className="relative shrink-0"
            onKeyDown={(event) => {
              // MenuSurface handles Escape only with menuitems present; the
              // reset-confirm step has none when there is no pause item.
              if (event.key === "Escape") closeMenu();
            }}
          >
            <IconButton
              label={tCourse(locale, "course.line.menu", { title: variation.title })}
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              onClick={() => {
                if (menuOpen) setConfirming(false);
                setMenuOpen((value) => !value);
              }}
            >
              <MoreHorizontal size={14} aria-hidden="true" />
            </IconButton>
            {menuOpen ? (
              <>
                <button
                  type="button"
                  tabIndex={-1}
                  className="fixed inset-0 z-10 cursor-default"
                  aria-label={tCourse(locale, "course.line.menu", { title: variation.title })}
                  onClick={closeMenu}
                />
                <MenuSurface
                  label={tCourse(locale, "course.line.menu", { title: variation.title })}
                  onClose={closeMenu}
                  className="absolute right-0 top-[calc(100%+5px)] z-20 w-64 max-w-[calc(100vw-3rem)]"
                >
                  {/* SIG-1788: straight into the fully annotated line; the
                      lesson itself guards Test chapters until answered. */}
                  <Link
                    href={withStudyFilter(`${base}/${variation.id}?modo=leitura`, filter)}
                    role="menuitem"
                    data-line-read=""
                    onClick={closeMenu}
                    className="grid h-7 w-full grid-cols-[18px_1fr_auto] items-center gap-1.5 rounded-md pl-1.5 pr-2 text-left text-body text-studio-fg hover:bg-studio-hover-strong"
                  >
                    <span className="flex items-center text-studio-accent-text">
                      <BookOpen size={14} aria-hidden="true" />
                    </span>
                    <span className="flex min-w-0 items-center gap-2 truncate">
                      {tCourse(locale, "course.lesson.readLine")}
                    </span>
                    <span className="flex items-center pl-6" />
                  </Link>
                  {onPause ? (
                    <MenuItem
                      label={tCourse(locale, paused ? "course.line.resume" : "course.line.pause")}
                      onClick={() => void onPause(variation.id, !paused)}
                    />
                  ) : null}
                  {onReset && !confirming ? (
                    <MenuItem
                      label={tCourse(locale, "course.line.reset")}
                      onClick={() => setConfirming(true)}
                    />
                  ) : null}
                  {onReset && confirming ? (
                    <div role="alertdialog" aria-label={tCourse(locale, "course.line.reset")} className="p-1">
                      <p className="text-caption text-studio-muted">{tCourse(locale, "course.line.resetConfirm")}</p>
                      <div className="mt-2 flex gap-2">
                        <button
                          type="button"
                          data-line-reset-confirm
                          className="rounded border border-studio-border px-2 py-1 text-caption text-studio-warning-fg hover:bg-studio-hover"
                          onClick={() => { closeMenu(); void onReset(variation.id); }}
                        >
                          {tCourse(locale, "course.line.confirmReset")}
                        </button>
                        {/* Focus moves here when the menu items unmount, so Escape still closes the menu. */}
                        <button type="button" autoFocus className="rounded px-2 py-1 text-caption text-studio-muted hover:bg-studio-hover" onClick={() => setConfirming(false)}>
                          {tCourse(locale, "course.line.cancel")}
                        </button>
                      </div>
                    </div>
                  ) : null}
                </MenuSurface>
              </>
            ) : null}
          </div>
        ) : null}
      </div>
      {notation ? (
        <p data-line-notation className="mt-1.5 truncate pl-8 text-dense tabular-nums text-studio-muted sm:whitespace-normal sm:break-words">
          {notation.split(" ").filter(Boolean).map((token, tokenIndex) => (
            <Fragment key={tokenIndex}>
              {tokenIndex > 0 ? " " : null}
              {/^\d+\.(\.\.)?$/.test(token) ? (
                <span className="text-studio-faint">{token}</span>
              ) : (
                token
              )}
            </Fragment>
          ))}
        </p>
      ) : null}
      {showStatus || tags.length ? (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 pl-8">
          {showStatus ? (
            <span className={`${TAG} ${status === "mature" ? "text-studio-success" : "text-studio-muted"}`}>
              {tCourse(locale, `course.status.${status}`)}
            </span>
          ) : null}
          {tags.map((tag) => (
            <span key={tag} data-line-tag={tag} className={`${TAG} ${tag === "difficult" ? "text-studio-warning-fg" : "text-studio-muted"}`}>
              {tCourse(locale, `course.line.tag.${tag}`)}
            </span>
          ))}
        </div>
      ) : null}
    </li>
  );
}
