import { defineConfig, devices } from "@playwright/test";

/**
 * SIG-1765: Playwright smoke tests against the vinext production runtime
 * (the build `vite build` produces for Cloudflare Workers, served by
 * `vite preview` via `npm run start:vinext`) — the runtime production
 * actually serves, unlike the default config's `next build`/`next start`.
 * Metadata bugs that exist only under vinext (e.g. metadata missing for
 * bots on ISR pages) are invisible to the Next suite, so this config is
 * kept deliberately small and deterministic: bot-HTML assertions via the
 * request fixture plus one rendered assertion per key page.
 *
 * Data: the course/lesson specs need one published free course. CI starts
 * a local Supabase (same pinned CLI as the `migrations` job), seeds it
 * from `e2e-vinext/seed.sql`, and exports its URL/keys — see the
 * `vinext-smoke` job in `.github/workflows/ci.yml`. The variables below
 * must already be in the environment when the webServer runs, because
 * vinext inlines `NEXT_PUBLIC_*` at build time:
 *
 *   NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY
 *   SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY
 *
 * Without them the seeded specs self-skip (the static-page specs still
 * run), mirroring how the default suite self-skips sign-in.
 */
const PORT = 4173;

export default defineConfig({
  testDir: "./e2e-vinext",
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: `npm run build:vinext && npm run start:vinext -- --port ${PORT} --strictPort`,
    // /login renders without any database hit, so it is the cheapest
    // deterministic readiness probe; cold vinext preview renders (ISR
    // first hit + workerd boot) can take a while under load.
    url: `http://localhost:${PORT}/login`,
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
  },
});
