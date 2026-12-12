"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { SlidersHorizontal } from "lucide-react";
import { tCourse, type CourseStringKey } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { BottomSheet } from "@/src/studio/BottomSheet";
import { Button } from "@/src/studio/ui/Button";
import { Chip, SearchInput } from "@/src/studio/ui/Controls";
import { useIsMobile } from "@/src/studio/use-is-mobile";
import { COURSE_LANGUAGES, COURSE_LEVELS } from "../catalog-fields";
import { CatalogPositionFilter } from "./CatalogPositionFilter";
import {
  CATALOG_SORTS,
  activeCatalogFilterCount,
  clearCatalogPopoverFilters,
  type CatalogQuery,
} from "../catalog-filter";
import type { CourseColor, CourseTheme } from "../types";

const COLORS: CourseColor[] = ["white", "black"];
const THEMES: CourseTheme[] = ["openings", "strategy", "tactics", "endgames"];

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

/**
 * SIG-1703: one-line toolbar — search, "Filtros (N)", Posição, sort — with
 * the theme chips on the line below. The N filters (color, level, language,
 * Meus cursos) live behind the Filtros button: a popover on desktop and a
 * bottom sheet on phones, applying as they are picked (the Explorer/Library
 * popover pattern) with a Clear action in the footer. Themes stay visible
 * as chips below the toolbar, "Todos" meaning no theme selected.
 */
export function CatalogFilters({
  locale,
  query,
  onChange,
}: {
  locale: SiteLocale;
  query: CatalogQuery;
  onChange: (query: CatalogQuery) => void;
}) {
  const t = (key: string) => tCourse(locale, `course.catalog.${key}` as CourseStringKey);
  const [open, setOpen] = useState(false);
  const isMobile = useIsMobile();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const count = activeCatalogFilterCount(query);
  const filtersLabel =
    count > 0
      ? tCourse(locale, "course.catalog.filters.buttonActive", { count: formatInteger(locale, count) })
      : t("filters.button");
  const close = () => setOpen(false);

  // Escape closes the desktop popover wherever focus is (it stays on the
  // trigger after a click), and returns focus to the trigger.
  useEffect(() => {
    if (!open || isMobile) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, isMobile]);

  const group = (label: string, children: ReactNode) => (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {children}
    </div>
  );
  const field = (label: string, children: ReactNode) => (
    <div className="flex flex-col gap-1.5">
      <span className="text-caption font-medium text-studio-muted">{label}</span>
      {children}
    </div>
  );

  const filterGroups = (
    <>
      {field(
        t("group.color"),
        group(
          t("group.color"),
          COLORS.map((color) => (
            <Chip
              key={color}
              active={query.colors.includes(color)}
              onClick={() => onChange({ ...query, colors: toggle(query.colors, color) })}
            >
              {t(`pill.${color}`)}
            </Chip>
          )),
        ),
      )}
      {field(
        t("group.level"),
        group(
          t("group.level"),
          COURSE_LEVELS.map((level) => (
            <Chip
              key={level}
              active={query.levels.includes(level)}
              onClick={() => onChange({ ...query, levels: toggle(query.levels, level) })}
            >
              {t(`pill.${level}`)}
            </Chip>
          )),
        ),
      )}
      {field(
        t("group.language"),
        group(
          t("group.language"),
          COURSE_LANGUAGES.map((language) => (
            <Chip
              key={language}
              active={query.languages.includes(language)}
              onClick={() => onChange({ ...query, languages: toggle(query.languages, language) })}
            >
              {t(`language.${language}`)}
            </Chip>
          )),
        ),
      )}
      <div className="flex flex-wrap gap-1.5">
        <Chip active={query.mine} onClick={() => onChange({ ...query, mine: !query.mine })}>
          {t("mine")}
        </Chip>
        {/* SIG-1796: Saved sits next to My courses, which keeps meaning
            started courses only; both count in the Filters (N) badge. */}
        <Chip active={query.saved} onClick={() => onChange({ ...query, saved: !query.saved })}>
          {t("saved")}
        </Chip>
      </div>
    </>
  );

  const footer = (
    <div className="flex items-center justify-end border-t border-studio-border pt-2.5">
      <Button
        size="sm"
        variant="ghost"
        disabled={count === 0}
        onClick={() => onChange(clearCatalogPopoverFilters(query))}
      >
        {t("clearFilters")}
      </Button>
    </div>
  );

  return (
    <div className="mt-6 space-y-2">
      <div data-catalog-toolbar="" className="flex flex-wrap items-center gap-2">
        <div className="min-w-[9rem] flex-1 basis-52 sm:max-w-md">
          <SearchInput
            value={query.q}
            onChange={(q) => onChange({ ...query, q })}
            placeholder={t("search.placeholder")}
            clearLabel={t("search.clear")}
            className="w-full"
          />
        </div>
        <div className="relative shrink-0">
          <Button
            ref={triggerRef}
            size="sm"
            className="h-[30px]"
            aria-haspopup="dialog"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            <SlidersHorizontal size={14} aria-hidden="true" />
            {filtersLabel}
          </Button>
          {open && !isMobile ? (
            <>
              <button
                type="button"
                className="fixed inset-0 z-10 cursor-default"
                aria-label={t("filters.close")}
                onClick={close}
              />
              <div
                role="dialog"
                aria-label={t("filters.button")}
                data-catalog-filters-popover=""
                className="absolute left-0 top-[calc(100%+5px)] z-30 flex w-72 max-w-[calc(100vw-1.5rem)] flex-col gap-3 rounded-[9px] border border-studio-border-strong bg-studio-elevated p-3 shadow-2xl max-lg:left-auto max-lg:right-0"
              >
                {filterGroups}
                {footer}
              </div>
            </>
          ) : null}
        </div>
        <CatalogPositionFilter locale={locale} position={query.position} onChange={(position) => onChange({ ...query, position })} />
        <label className="inline-flex shrink-0 items-center">
          <span className="sr-only">{t("sort")}</span>
          <select
            value={query.sort}
            aria-label={t("sort")}
            onChange={(event) => {
              const sort = CATALOG_SORTS.find((value) => value === event.target.value);
              if (sort) onChange({ ...query, sort });
            }}
            className="h-[30px] rounded-md border border-studio-border bg-studio-chrome px-2 text-dense text-studio-fg"
          >
            {CATALOG_SORTS.map((sort) => <option key={sort} value={sort}>{t(`sort.${sort}`)}</option>)}
          </select>
        </label>
      </div>
      {open && isMobile ? (
        <BottomSheet title={filtersLabel} onClose={close}>
          <div className="flex flex-col gap-3">
            {filterGroups}
            {footer}
          </div>
        </BottomSheet>
      ) : null}
      {group(
        t("group.theme"),
        <>
          <Chip active={query.themes.length === 0} onClick={() => onChange({ ...query, themes: [] })}>
            {t("pill.all")}
          </Chip>
          {THEMES.map((theme) => (
            <Chip
              key={theme}
              active={query.themes.includes(theme)}
              onClick={() => onChange({ ...query, themes: toggle(query.themes, theme) })}
            >
              {t(`pill.${theme}`)}
            </Chip>
          ))}
        </>,
      )}
    </div>
  );
}
