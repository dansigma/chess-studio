import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "chess-studio",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-10-04",
    compatibilityFlags: ["nodejs_compat"],
    // SIG-1176: Workers Logs enabled in the dashboard (Oct 30 2026) must live in config,
    // or the next GitHub deploy resets it. Logs-only: no Traces, no Logpush.
    observability: {
      logs: { enabled: true, invocationLogs: true, persist: true },
    },
    assets: {
      notFoundHandling: "none",
      // Os wasm "full" do engine são servidos do R2 pela rota app/engine/[...path]
      // (não são versionados em public/engine/ para respeitar o limite de 25MiB de asset).
      // Estes paths devem sempre chegar ao worker.
      runWorkerFirst: [
        "/engine/full/stockfish-19.wasm",
        "/engine/stockfish-19-single.wasm",
        "/engine/maia/maia3-5m.onnx",
        "/engine/maia/maia3-23m-int8-v1.onnx",
        "/engine/maia/maia3-23m-ft-int8-v1.onnx",
        "/engine/maia/rerank-v2-23mft-mlp-v1.json",
        // SIG-1695: uploaded course covers are served from R2 by
        // app/media/[...path]; keep static assets from shadowing them.
        "/media/course-covers/*",
      ],
    },
    domains: ["xadrez.digital", "www.xadrez.digital"],
    env: {
      ASSETS: bindings.assets(),
      ENGINE: bindings.r2({ name: "chess-studio-engine" }),
      // SIG-1470: Base Xadrez Digital files, in a bucket with the ENAM location
      // hint (closest R2 region to Brazil). ENGINE stays in EEUR for Stockfish.
      XD_DATABASE: bindings.r2({ name: "chess-studio-xd" }),
      // SIG-1695: course covers uploaded by authors (keys
      // course-covers/<courseId>/<sha256>.<ext>), ENAM location hint like
      // XD_DATABASE. The bucket must be created before deploy.
      MEDIA: bindings.r2({ name: "chess-studio-media" }),
      // Data cache do ISR (courses revalidate=60) — ver vite.config.ts.
      VINEXT_KV_CACHE: bindings.kv({ id: "2abf45b38f9943b792848ec48562282d" }),
      // Edge-enforced rate limits (ver src/lib/rate-limit.ts): per-location
      // edge enforcement replacing per-isolate-only. Namespace IDs are unique
      // integer strings per binding (Cloudflare `ratelimits[].namespace_id`).
      RL_60_MIN: bindings.rateLimit({ namespace: "1001", simple: { limit: 60, period: 60 } }),
      RL_30_MIN: bindings.rateLimit({ namespace: "1002", simple: { limit: 30, period: 60 } }),
      RL_AUTH: bindings.rateLimit({ namespace: "1003", simple: { limit: 10, period: 60 } }),
      // SIG-1736: cookie-less funnel events (POST /api/events →
      // src/lib/analytics-server.ts). The `xd_funnel` Analytics Engine
      // dataset is created automatically on first write; query it with
      // scripts/analytics/funnel.mjs. No user ids/IPs/emails are written.
      FUNNEL: bindings.analyticsEngineDataset({ name: "xd_funnel" }),
    },
  }),
});
