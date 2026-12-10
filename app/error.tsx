"use client";

// SIG-1735: root error boundary (every route without a closer boundary).
// Reports the failure to /api/client-error (kind "boundary") and shows the
// friendly localized page with retry + home. Next 16 passes `retry`
// (refetch + re-render); vinext passes `reset` — accept both, prefer `retry`.
import { useEffect } from "react";
import { reportClientError } from "@/src/lib/client-error-reporter";
import { ErrorPage } from "@/src/observability/ErrorPage";

export default function RootError({
  error,
  reset,
  retry,
}: {
  error: Error & { digest?: string };
  reset?: () => void;
  retry?: () => void;
}) {
  useEffect(() => {
    reportClientError({ kind: "boundary", error });
  }, [error]);

  const onRetry =
    retry ??
    reset ??
    (() => {
      if (typeof window !== "undefined") {
        window.location.reload();
      }
    });

  return <ErrorPage onRetry={onRetry} />;
}
