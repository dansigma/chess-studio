import Link from "next/link";
import { BookOpen, Compass, Cpu, Puzzle, type LucideIcon } from "lucide-react";
import { courseSummaryText } from "@/src/courses/description";
import type { CatalogCourse } from "@/src/courses/types";
import { courseImageUrl } from "@/src/courses/media";
import { CourseCoverImg } from "@/src/courses/ui/CourseCoverImg";
import { CourseCoverFallback } from "@/src/courses/ui/CourseCoverFallback";
import { courseLinesLabel } from "@/src/courses/ui/CourseFacts";
import { tCourse } from "@/src/i18n/course-strings";
import { formatCourseDuration, formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { buttonClasses } from "@/src/studio/ui/Button";
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import { SiteFooter } from "@/src/site/SiteFooter";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";

// SIG-1713: the pt-BR landing page at `/`. Server-rendered static content
// (no client hooks, no session read) so `/` stays indexable and ISR-cached;
// the site header is mounted by `app/page.tsx`. The copy is hard-coded
// pt-BR like the rest of the server-rendered public pages — the visitor's
// saved locale only applies inside the app chrome.
const LOCALE: SiteLocale = "pt-br";

const FEATURES: Array<{ icon: LucideIcon; title: string; text: string; href: string }> = [
  {
    icon: Cpu,
    title: "Studio de análise com engine",
    text: "Analise partidas e posições lance a lance, com a melhor continuação na tela.",
    href: "/studio",
  },
  {
    icon: Compass,
    title: "Explorador de aberturas",
    text: "Navegue pelo livro de aberturas e veja quais lances os mestres jogam em cada posição.",
    href: "/studio",
  },
  {
    icon: BookOpen,
    title: "Cursos completos",
    text: "Estude por temas, com explicação ao lado do tabuleiro e revisão espaçada.",
    href: "/courses",
  },
  {
    icon: Puzzle,
    title: "Puzzles de tática",
    text: "Treine cálculo com problemas diários, sequências e modos cronometrados.",
    href: "/puzzles",
  },
];

/** One published course on the landing: a lean server card (cover, title,
 * summary, fit) linking to the course page. The catalog `CourseCard`
 * carries progress/skeleton states that only make sense logged-in. */
function LandingCourseCard({ course }: { course: CatalogCourse }) {
  const href = `/courses/${encodeURIComponent(course.slug)}`;
  // Same normalisation as the catalog card (uploaded path or https only).
  const cover = courseImageUrl(course.coverUrl);
  const chapters = course.chapterIndex?.length ?? course.chapterCount;
  const lines = course.stats ? course.stats.trainable + course.stats.informational : course.moveCount;
  return (
    <article className="flex flex-col overflow-hidden rounded-xl border border-studio-border bg-studio-chrome hover:border-studio-border-strong">
      <div className="aspect-video bg-studio-hover">
        {cover ? (
          // SIG-1730: landing cards sit below the fold — responsive
          // variants, lazy-loaded, never preloaded.
          <CourseCoverImg
            coverUrl={cover}
            sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 320px"
            className="h-full w-full object-cover"
          />
        ) : (
          <CourseCoverFallback theme={course.theme} color={course.color} locale={LOCALE} />
        )}
      </div>
      <div className="flex flex-1 flex-col p-5">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex h-[18px] shrink-0 items-center rounded-[5px] bg-studio-accent-soft px-1.5 text-caption font-semibold text-studio-accent-text">
            {tCourse(LOCALE, `course.catalog.level.${course.level}`)}
          </span>
        </div>
        <h3 className="mt-2 text-lg font-semibold text-studio-fg">
          <Link href={href} className="hover:underline">
            {course.title}
          </Link>
        </h3>
        {course.authorName ? (
          <p className="mt-1 text-caption text-studio-muted">
            {tCourse(LOCALE, "course.catalog.by", { author: course.authorName })}
          </p>
        ) : null}
        <p className="mt-2 line-clamp-2 text-body text-studio-muted">{courseSummaryText(course.summary)}</p>
        <div className="mt-4 text-caption text-studio-faint">
          {tCourse(LOCALE, "course.catalog.counts", {
            chapters: chapters === 1
              ? tCourse(LOCALE, "course.catalog.chapters.one")
              : tCourse(LOCALE, "course.catalog.chapters.other", { count: formatInteger(LOCALE, chapters) }),
            lines: courseLinesLabel(LOCALE, lines),
          })}
          {course.durationMinutes ? ` · ${formatCourseDuration(LOCALE, course.durationMinutes)}` : null}
        </div>
        <div className="mt-auto pt-4">
          <Link
            href={href}
            aria-label={tCourse(LOCALE, "course.catalog.startAria", { title: course.title })}
            className={buttonClasses({ variant: "primary", block: true })}
          >
            {tCourse(LOCALE, "course.catalog.start")}
          </Link>
        </div>
      </div>
    </article>
  );
}

export function LandingPage({ courses }: { courses: readonly CatalogCourse[] }) {
  return (
    <div className="min-h-screen bg-studio-bg text-studio-fg">
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="outline-none">
        <section className="mx-auto max-w-5xl px-4 pt-12 pb-10 sm:px-6 sm:pt-16">
          <h1 className="max-w-3xl text-3xl font-semibold tracking-tight sm:text-4xl">
            Analise partidas, estude aberturas e treine xadrez
          </h1>
          <p className="mt-4 max-w-2xl text-body leading-relaxed text-studio-muted">
            O Xadrez Digital é um estúdio de análise com engine e explorador de aberturas, com
            cursos completos e puzzles de tática — tudo no navegador, sem instalar nada.
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-3">
            {/* SIG-1728: heavy routes prefetch on intent only, not on load. */}
            <HoverPrefetchLink href="/studio" className={buttonClasses({ variant: "primary" })}>
              Abrir o Studio
            </HoverPrefetchLink>
            <Link href="/courses" className={buttonClasses({ variant: "secondary" })}>
              Ver cursos
            </Link>
            <HoverPrefetchLink href="/puzzles" className={buttonClasses({ variant: "secondary" })}>
              Treinar puzzles
            </HoverPrefetchLink>
          </div>
        </section>

        <section aria-label="Recursos" className="border-t border-studio-border">
          <div className="mx-auto grid max-w-5xl grid-cols-1 gap-4 px-4 py-10 sm:grid-cols-2 sm:px-6 lg:grid-cols-4">
            {FEATURES.map(({ icon: Icon, title, text, href }) => {
              // SIG-1728: Studio/Puzzles feature cards prefetch on intent only.
              const FeatureLink =
                href === "/studio" || href === "/puzzles" ? HoverPrefetchLink : Link;
              return (
                <FeatureLink
                  key={title}
                  href={href}
                  className="block rounded-xl border border-studio-border bg-studio-chrome p-5 hover:border-studio-border-strong"
                >
                  <Icon size={20} aria-hidden className="text-studio-accent-text" />
                  <h2 className="mt-3 text-body font-semibold">{title}</h2>
                  <p className="mt-1.5 text-body leading-relaxed text-studio-muted">{text}</p>
                </FeatureLink>
              );
            })}
          </div>
        </section>

        {courses.length > 0 ? (
          <section aria-labelledby="landing-courses-heading" className="border-t border-studio-border">
            <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <h2 id="landing-courses-heading" className="text-2xl font-semibold tracking-tight">
                  Cursos publicados
                </h2>
                <Link href="/courses" className="inline-flex min-h-6 items-center text-body text-studio-accent-text hover:underline">
                  Ver todos os cursos
                </Link>
              </div>
              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {courses.map((course) => (
                  <LandingCourseCard key={course.id} course={course} />
                ))}
              </div>
            </div>
          </section>
        ) : null}
      </main>

      {/* SIG-1743: the shared site footer (Courses, Puzzles, Studio,
          Contact, Terms, Privacy) replaces the landing-only legal pair. */}
      <SiteFooter />
    </div>
  );
}
