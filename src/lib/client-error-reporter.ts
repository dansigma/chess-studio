/**
 * Browser-side reporter for client errors (SIG-1735): sends one JSON report
 * per error to the same-origin /api/client-error endpoint via
 * `navigator.sendBeacon`, falling back to `fetch(..., { keepalive: true })`.
 * Same-origin means no CSP `connect-src` change and no third-party service.
 *
 * Guarantees: never throws (every failure is swallowed — a broken reporter
 * must not break the page it is reporting on), dedupes identical
 * kind+message+route reports, and caps reports per page load. Noise from
 * `isIgnoredClientError` (src/lib/client-error.ts) is dropped before sending.
 * The server re-sanitizes everything; this module only bounds size/dedupe.
 */
import {
  CLIENT_ERROR_PATH,
  MAX_CLIENT_ERROR_MESSAGE_CHARS,
  MAX_CLIENT_ERROR_STACK_CHARS,
  isIgnoredClientError,
  normalizeReleaseSha,
  sanitizeRoute,
  type ClientErrorKind,
} from "./client-error.ts";

/** Reports attempted per page load before the reporter goes quiet. */
export const MAX_CLIENT_ERROR_REPORTS_PER_LOAD = 10;

export type ClientErrorReportInput = {
  kind: ClientErrorKind;
  /** The thrown value (Error or anything else); message/stack/digest are read from it. */
  error?: unknown;
  message?: string;
  stack?: string;
  digest?: string;
  /** Defaults to the current pathname; only the pathname is ever sent. */
  route?: string;
  release?: string;
};

export type ClientErrorSendBeacon = (url: string, data: string) => boolean;
export type ClientErrorFetch = (url: string, init: RequestInit) => Promise<unknown>;

export interface ClientErrorReporterDeps {
  sendBeacon?: ClientErrorSendBeacon | null;
  fetchFn?: ClientErrorFetch | null;
  getRoute?: () => string;
  release?: string;
  maxReports?: number;
}

export interface ClientErrorReporter {
  /** Returns true when a report was attempted, false when filtered/deduped/capped. Never throws. */
  report(input: ClientErrorReportInput): boolean;
}

/**
 * Short commit SHA baked into the client bundle at build time (see
 * vite.config.ts / next.config.ts: WORKERS_CI_COMMIT_SHA, else
 * `git rev-parse --short HEAD`, else "dev"), via NEXT_PUBLIC_RELEASE_SHA.
 */
export function resolveClientRelease(): string {
  try {
    return normalizeReleaseSha(process.env.NEXT_PUBLIC_RELEASE_SHA);
  } catch {
    return "dev";
  }
}

/** Reads message/stack/digest off an unknown thrown value. */
export function describeUnknownError(error: unknown): {
  message: string;
  stack: string;
  digest?: string;
} {
  if (error instanceof Error) {
    const digest = (error as Error & { digest?: unknown }).digest;
    return {
      message: error.message || error.name || "Error",
      stack: error.stack ?? "",
      digest: typeof digest === "string" && digest ? digest : undefined,
    };
  }
  if (typeof error === "string" && error) {
    return { message: error, stack: "" };
  }
  if (
    error !== null &&
    typeof error === "object" &&
    "message" in error &&
    typeof (error as { message: unknown }).message === "string"
  ) {
    const record = error as { message: string; stack?: unknown; digest?: unknown };
    return {
      message: record.message,
      stack: typeof record.stack === "string" ? record.stack : "",
      digest: typeof record.digest === "string" && record.digest ? record.digest : undefined,
    };
  }
  try {
    return { message: String(error ?? "Unknown error"), stack: "" };
  } catch {
    return { message: "Unknown error", stack: "" };
  }
}

function defaultSendBeacon(): ClientErrorSendBeacon | null {
  try {
    if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
      return (url, data) => navigator.sendBeacon(url, data);
    }
  } catch {
    // Accessing navigator must never break reporting.
  }
  return null;
}

function defaultFetch(): ClientErrorFetch | null {
  return typeof fetch === "function" ? (url, init) => fetch(url, init) : null;
}

function defaultRoute(): string {
  try {
    return typeof window !== "undefined" ? window.location.pathname : "-";
  } catch {
    return "-";
  }
}

export function createClientErrorReporter(deps: ClientErrorReporterDeps = {}): ClientErrorReporter {
  const maxReports = deps.maxReports ?? MAX_CLIENT_ERROR_REPORTS_PER_LOAD;
  const seen = new Set<string>();
  let attempted = 0;

  return {
    report(input) {
      try {
        const described =
          input.error !== undefined
            ? describeUnknownError(input.error)
            : { message: input.message ?? "", stack: input.stack ?? "", digest: input.digest };
        const message = (input.message ?? described.message).slice(
          0,
          MAX_CLIENT_ERROR_MESSAGE_CHARS,
        );
        const stack = (input.stack ?? described.stack).slice(0, MAX_CLIENT_ERROR_STACK_CHARS);
        const route = sanitizeRoute(input.route ?? (deps.getRoute ? deps.getRoute() : defaultRoute()));
        const digest = input.digest ?? described.digest ?? "-";

        if (!message || isIgnoredClientError(message, stack)) {
          return false;
        }
        const key = `${input.kind}\n${route}\n${message}`;
        if (seen.has(key) || attempted >= maxReports) {
          return false;
        }
        const sendBeacon = deps.sendBeacon !== undefined ? deps.sendBeacon : defaultSendBeacon();
        const fetchFn = deps.fetchFn !== undefined ? deps.fetchFn : defaultFetch();
        if (!sendBeacon && !fetchFn) {
          // No transport: do not burn the dedupe slot or the per-load quota.
          return false;
        }
        seen.add(key);
        attempted += 1;

        const body = JSON.stringify({
          kind: input.kind,
          route,
          release: normalizeReleaseSha(input.release ?? deps.release ?? resolveClientRelease()),
          digest,
          message,
          stack: stack || "-",
        });

        let sent = false;
        if (sendBeacon) {
          try {
            sent = sendBeacon(CLIENT_ERROR_PATH, body) === true;
          } catch {
            sent = false;
          }
        }
        if (!sent) {
          if (fetchFn) {
            try {
              const pending = fetchFn(CLIENT_ERROR_PATH, {
                method: "POST",
                headers: { "content-type": "application/json" },
                body,
                keepalive: true,
              });
              if (pending && typeof (pending as Promise<unknown>).catch === "function") {
                (pending as Promise<unknown>).catch(() => {});
              }
            } catch {
              // Swallowed: reporting must never throw into the page.
            }
          }
        }
        return true;
      } catch {
        return false;
      }
    },
  };
}

/** Page-load singleton: dedupe/cap state lives for the whole session. */
const defaultReporter = createClientErrorReporter();

export function reportClientError(input: ClientErrorReportInput): boolean {
  try {
    return defaultReporter.report(input);
  } catch {
    return false;
  }
}

/** Mounts currently holding the shared listeners (root layout, global-error). */
let installCount = 0;
let removeListeners: (() => void) | null = null;

/**
 * Installs the window "error" and "unhandledrejection" listeners once, shared
 * by every caller (ref-counted). Each call returns its own release function;
 * the listeners are removed only when the last holder releases them, so one
 * mount unmounting (e.g. the root layout swapped for global-error) never
 * silences another. Releasing twice is a no-op.
 */
export function installClientErrorHandlers(
  reporter: ClientErrorReporter = defaultReporter,
): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }
  installCount += 1;
  let released = false;
  const release = () => {
    if (released) {
      return;
    }
    released = true;
    installCount -= 1;
    if (installCount === 0 && removeListeners) {
      removeListeners();
      removeListeners = null;
    }
  };
  if (removeListeners) {
    return release;
  }

  const onError = (event: ErrorEvent) => {
    try {
      const described =
        event.error !== undefined && event.error !== null
          ? describeUnknownError(event.error)
          : { message: event.message ?? "", stack: "", digest: undefined };
      const message = described.message || event.message || "";
      const stack =
        described.stack ||
        (event.filename
          ? `${event.filename}:${event.lineno}:${event.colno}`
          : "");
      if (!message) {
        return;
      }
      if (isIgnoredClientError(message, stack, event.filename)) {
        return;
      }
      reporter.report({ kind: "onerror", message, stack, digest: described.digest });
    } catch {
      // Never throw from a global handler.
    }
  };

  const onUnhandledRejection = (event: PromiseRejectionEvent) => {
    try {
      const described = describeUnknownError(event.reason);
      if (!described.message || isIgnoredClientError(described.message, described.stack)) {
        return;
      }
      reporter.report({
        kind: "unhandledrejection",
        message: described.message,
        stack: described.stack,
        digest: described.digest,
      });
    } catch {
      // Never throw from a global handler.
    }
  };

  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onUnhandledRejection);
  removeListeners = () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onUnhandledRejection);
  };
  return release;
}
