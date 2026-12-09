import Link from "next/link";
import { LEGAL_DRAFT_BANNER, LEGAL_DRAFT_BANNER_TEXT, type LegalText } from "@/src/lib/legal/config";
import { creditRows } from "@/src/lib/legal/credits";
import { CreditSegments } from "@/src/site/CreditSegments";
import { LegalLocaleScroll } from "@/src/site/LegalLocaleScroll";
import { SiteFooter } from "@/src/site/SiteFooter";
import { SiteHeader } from "@/src/site/SiteHeader";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";

/**
 * Static server component. Both language versions are rendered on the same page (PT-BR first,
 * English below, each with an anchor), because the site language lives in the browser
 * (localStorage) and is not available when the page is statically rendered.
 * SIG-1744: `LegalLocaleScroll` (client) scrolls the visitor's version
 * into view after hydration — with English selected, the English text.
 */
export function LegalDocument({ pt, en }: { pt: LegalText; en: LegalText }) {
  return (
    <div className="min-h-screen bg-studio-bg text-studio-fg">
      {/* SIG-1743: legal pages wear the same site header/footer as every
          public page instead of their former text-only header. */}
      <SiteHeader />
      <LegalLocaleScroll />
      {LEGAL_DRAFT_BANNER ? (
        <p
          role="note"
          className="border-b border-studio-border-strong bg-studio-warning-bg px-4 py-2 text-center text-dense font-medium text-studio-warning-fg"
        >
          {LEGAL_DRAFT_BANNER_TEXT}
        </p>
      ) : null}
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-3xl px-4 py-10 outline-none">
        <nav aria-label="Idioma / Language" className="mb-8 flex gap-4 text-dense text-studio-muted">
          <a href="#pt-br" className="inline-flex min-h-6 min-w-6 items-center hover:text-studio-fg hover:underline">
            Português
          </a>
          <a href="#en" className="inline-flex min-h-6 min-w-6 items-center hover:text-studio-fg hover:underline">
            English
          </a>
          <Link href="/privacidade" className="ml-auto inline-flex min-h-6 min-w-6 items-center hover:text-studio-fg hover:underline">
            Privacidade
          </Link>
          <Link href="/termos" className="inline-flex min-h-6 min-w-6 items-center hover:text-studio-fg hover:underline">
            Termos
          </Link>
        </nav>
        <Version text={pt} id="pt-br" primary />
        <hr className="my-12 border-studio-border" />
        <Version text={en} id="en" />
      </main>
      <SiteFooter />
    </div>
  );
}

function Version({ text, id, primary = false }: { text: LegalText; id: string; primary?: boolean }) {
  const Heading = primary ? "h1" : "h2";
  // SIG-1745: section headings nest under the version heading (h2 under
  // the PT-BR h1, h3 under the English h2) instead of skipping a level.
  const SectionHeading = primary ? "h2" : "h3";
  return (
    <article id={id} lang={text.lang} className="scroll-mt-4">
      <Heading className="text-2xl font-semibold tracking-tight">{text.title}</Heading>
      <p className="mt-1.5 text-dense text-studio-muted">{text.updated}</p>
      {text.intro.map((paragraph) => (
        <p key={paragraph} className="mt-4 text-body leading-relaxed text-studio-fg">
          {paragraph}
        </p>
      ))}
      {text.sections.map((section) => (
        <section key={section.id} id={`${id}-${section.id}`} className="mt-8 scroll-mt-4">
          <SectionHeading className="text-lg font-semibold">{section.title}</SectionHeading>
          {section.paragraphs?.map((paragraph) => (
            <p key={paragraph} className="mt-3 text-body leading-relaxed text-studio-muted">
              {paragraph}
            </p>
          ))}
          {section.credits ? (
            <dl className="mt-3 space-y-3 text-body leading-relaxed text-studio-muted">
              {creditRows(text.lang === "en" ? "en" : "pt-br").map((row) => (
                <div key={row.id}>
                  <dt className="font-medium text-studio-fg">{row.label}</dt>
                  <dd>
                    <CreditSegments segments={row.segments} />
                  </dd>
                </div>
              ))}
            </dl>
          ) : null}
          {section.items ? (
            <ul className="mt-3 list-disc space-y-1.5 pl-5 text-body leading-relaxed text-studio-muted">
              {section.items.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          ) : null}
          {section.after?.map((paragraph) => (
            <p key={paragraph} className="mt-3 text-body leading-relaxed text-studio-muted">
              {paragraph}
            </p>
          ))}
        </section>
      ))}
    </article>
  );
}
