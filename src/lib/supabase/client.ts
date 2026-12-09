import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";
import { authCookieOptions } from "./cookie-options";
import type { Database } from "./database.types";
import { getSupabasePublicKey, getSupabaseUrl, isSupabaseConfigured } from "./env";

let browserClient: SupabaseClient<Database> | null = null;

export function createBrowserSupabase(): SupabaseClient<Database> | null {
  if (!isSupabaseConfigured()) {
    return null;
  }
  if (browserClient) {
    return browserClient;
  }
  const url = getSupabaseUrl();
  const key = getSupabasePublicKey();
  if (!url || !key) {
    return null;
  }
  // SIG-1740: Secure on https, off on http://localhost dev (decided by protocol).
  const protocol = typeof window !== "undefined" ? window.location.protocol : undefined;
  browserClient = createBrowserClient<Database>(url, key, {
    cookieOptions: authCookieOptions({ protocol }),
  });
  return browserClient;
}
