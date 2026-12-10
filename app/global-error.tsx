"use client";

// SIG-1735: last-resort boundary for failures in the root layout itself.
// This file replaces the root layout when active, so it must render its own
// <html>/<body>; the root layout's global CSS and locale bootstrap are not
// loaded here, hence the small self-contained <style> below and the pt-BR
// default language (the shared ErrorPage still follows the locale store
// after hydration). Reports with kind "global-error".
import { useEffect } from "react";
import { reportClientError } from "@/src/lib/client-error-reporter";
import { tError } from "@/src/i18n/error-strings";
import { ErrorPage } from "@/src/observability/ErrorPage";
import { usePreferencesStore } from "@/src/store/preferences-store";

const GLOBAL_ERROR_STYLE = `
body { margin: 0; font-family: system-ui, -apple-system, sans-serif; background: #101418; color: #e8ecef; }
main { max-width: 48rem; margin: 0 auto; padding: 2.5rem 1.5rem; }
h1 { font-size: 1.5rem; font-weight: 600; }
p { opacity: 0.75; }
button, a { display: inline-block; margin: 1.5rem 0.5rem 0 0; padding: 0.5rem 1rem; border-radius: 0.5rem; border: 1px solid #4b5563; color: #e8ecef; background: #1f2937; text-decoration: none; cursor: pointer; font: inherit; }
@media (prefers-color-scheme: light) {
  body { background: #ffffff; color: #111827; }
  button, a { color: #111827; background: #f3f4f6; border-color: #d1d5db; }
}
`;

export default function GlobalError({
  error,
  reset,
  retry,
}: {
  error: unknown;
  reset?: () => void;
  retry?: () => void;
}) {
  const locale = usePreferencesStore((state) => state.locale);

  useEffect(() => {
    reportClientError({ kind: "global-error", error });
  }, [error]);

  const onRetry =
    retry ??
    reset ??
    (() => {
      if (typeof window !== "undefined") {
        window.location.reload();
      }
    });

  return (
    <html lang="pt-BR">
      <body>
        <title>{`${tError(locale, "error.title")} · Xadrez Digital`}</title>
        <style>{GLOBAL_ERROR_STYLE}</style>
        <ErrorPage onRetry={onRetry} />
      </body>
    </html>
  );
}
