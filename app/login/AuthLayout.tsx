"use client";

import type { ReactNode } from "react";
import { tAuth, type AuthStringKey } from "@/src/i18n/auth-strings";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { SiteFooter } from "@/src/site/SiteFooter";
import { SiteHeader } from "@/src/site/SiteHeader";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";

// SIG-1743: the side panel lists the same benefits as the landing — free
// courses, puzzles, engine analysis — instead of the old sync pitch.
const FEATURE_KEYS: AuthStringKey[] = [
  "auth.layout.featureCourses",
  "auth.layout.featurePuzzles",
  "auth.layout.featureAnalysis",
];

export function AuthLayout({ children }: { children: ReactNode }) {
  const locale = usePreferencesStore((state) => state.locale);
  return (
    // SIG-1743: login wears the same site header/footer as every public
    // page. The header carries the brand (full wordmark, like the
    // landing), so the aside/mobile lockups that used to duplicate it
    // are gone.
    <div className="flex min-h-screen flex-col bg-studio-bg text-studio-fg">
      <SiteHeader showFullBrand />
      <div className="flex flex-1">
      <aside className="relative hidden w-[42%] max-w-xl flex-col justify-between overflow-hidden border-r border-studio-border bg-studio-chrome p-10 lg:flex">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-20 -top-20 grid grid-cols-8 opacity-[0.06] [mask-image:radial-gradient(circle_at_top_right,black,transparent_70%)]"
        >
          {Array.from({ length: 64 }, (_, index) => (
            <span
              key={index}
              className={`h-14 w-14 ${(Math.floor(index / 8) + index) % 2 === 0 ? "bg-studio-fg" : ""}`}
            />
          ))}
        </div>
        <div className="relative">
          {/* SIG-1745: the tagline precedes the form's <h1> in the DOM, so
              it is a paragraph, not a heading (heading order on /login). */}
          <p className="text-2xl font-semibold tracking-tight">{tAuth(locale, "auth.layout.tagline")}</p>
          <ul className="mt-5 space-y-2.5 text-body text-studio-muted">
            {FEATURE_KEYS.map((feature) => (
              <li key={feature} className="flex items-center gap-2.5">
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-studio-accent" />
                {tAuth(locale, feature)}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-caption text-studio-faint">{tAuth(locale, "auth.layout.guestNote")}</p>
      </aside>
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex flex-1 items-center justify-center px-4 py-10 outline-none">
        <div className="w-full max-w-sm">{children}</div>
      </main>
      </div>
      <SiteFooter />
    </div>
  );
}

export function AuthField({
  id,
  label,
  trailing,
  children,
}: {
  id: string;
  label: string;
  trailing?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between">
        <label htmlFor={id} className="text-dense font-medium text-studio-muted">
          {label}
        </label>
        {trailing}
      </div>
      {children}
    </div>
  );
}

export const authInputClass =
  "h-9 w-full rounded-lg border border-studio-border-strong bg-studio-panel px-3 text-body text-studio-fg outline-none placeholder:text-studio-faint focus:border-studio-accent";

export function AuthMessage({ tone, children }: { tone: "info" | "error" | "success"; children: ReactNode }) {
  const toneClass =
    tone === "error"
      ? "border-studio-danger/30 bg-studio-danger/10 text-studio-danger"
      : tone === "success"
        ? "border-studio-success/30 bg-studio-success/10 text-studio-success"
        : "border-studio-border-strong bg-studio-warning-bg text-studio-warning-fg";
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`rounded-lg border px-3 py-2 text-dense ${toneClass}`}>
      {children}
    </p>
  );
}
