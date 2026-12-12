import { defineConfig } from "vite";
import vinext from "vinext";
import { kvDataAdapter } from "@vinext/cloudflare/cache/kv-data-adapter";
import { cloudflare } from "@cloudflare/vite-plugin";
import { resolveReleaseSha } from "./scripts/release-sha.mjs";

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
