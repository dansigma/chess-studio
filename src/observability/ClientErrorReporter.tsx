"use client";

// SIG-1735: mounts the global window error / unhandled-rejection handlers
// once from the root layout. Renders nothing.
import { useEffect } from "react";
import { installClientErrorHandlers } from "@/src/lib/client-error-reporter";

export function ClientErrorReporter() {
  useEffect(() => installClientErrorHandlers(), []);
  return null;
}
