# Production dependency audit · November 2026

`npm audit --omit=dev` went from 5 high and 6 moderate findings to zero.

- Cloudflare Vite plugin 2.0.0-rc.7 and cf 1.0.0-rc.6 resolve patched Cloudflare config and build-output packages with zod 4.6.6.
- vinext 1.4.7 and its matching Cloudflare adapter still pull `fflate` through `@vercel/og` → `satori`. An npm override resolves 0.7.5. The `fast-uri` override resolves 3.1.9 in webpack's schema validation chain.
- The generated Cloudflare Worker source maps and external module manifest contain none of these affected dependencies. The app has no dynamic OG image routes.
