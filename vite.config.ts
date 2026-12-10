import { execSync } from "node:child_process";
import { defineConfig } from "vite";
import vinext from "vinext";
import { kvDataAdapter } from "@vinext/cloudflare/cache/kv-data-adapter";
import { cloudflare } from "@cloudflare/vite-plugin";

// SIG-1735: short commit SHA baked into the client bundle as
// NEXT_PUBLIC_RELEASE_SHA so client error reports carry the deploy release
// (see src/lib/client-error-reporter.ts). Production builds on Cloudflare
// Workers Builds expose WORKERS_CI_COMMIT_SHA; locally fall back to
// `git rev-parse --short HEAD`, then "dev". Mirrored in next.config.ts for
// the `next build` path; keep the two in sync.
function resolveReleaseSha(): string {
  const fromEnv =
    process.env.WORKERS_CI_COMMIT_SHA ?? process.env.NEXT_PUBLIC_RELEASE_SHA;
  if (fromEnv && /^[0-9a-f]{4,40}$/i.test(fromEnv.trim())) {
    return fromEnv.trim().slice(0, 12).toLowerCase();
  }
  try {
    const out = execSync("git rev-parse --short=12 HEAD", {
      encoding: "utf8",
      timeout: 5000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (/^[0-9a-f]{4,40}$/i.test(out)) {
      return out.slice(0, 12).toLowerCase();
    }
  } catch {
    // No git checkout (e.g. a tarball build) — fall through to "dev".
  }
  return "dev";
}

export default defineConfig({
  define: {
    "process.env.NEXT_PUBLIC_RELEASE_SHA": JSON.stringify(resolveReleaseSha()),
  },
  plugins: [
    {
      name: "engine-worker-isolation",
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          const path = request.url?.split("?")[0];
          if (path?.endsWith("/src/engine/maia/maia.worker.ts") ||
              path?.endsWith("/src/engine/weapon-search.worker.ts")) {
            response.setHeader("Cross-Origin-Embedder-Policy", "require-corp");
            response.setHeader("Cross-Origin-Resource-Policy", "same-origin");
          }
          next();
        });
      },
    },
    vinext({
      // As páginas com ISR (courses, revalidate = 60) exigem um cache
      // persistente em produção; o KV é o data cache no Workers.
      cache: {
        data: kvDataAdapter(), // binding: VINEXT_KV_CACHE (cloudflare.config.ts)
      },
    }),
    cloudflare({
      viteEnvironment: {
        name: "rsc",
        childEnvironments: ["ssr"],
      },
    }),
  ],
});
