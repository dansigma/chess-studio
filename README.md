# Chess Studio

Modern chess analysis GUI and course platform featuring interactive board analysis, Stockfish evaluation, notation tree, Lichess opening explorer, opening database, and course creation.

## Requirements

- **Node.js**: `>= 22` (see `.nvmrc` and `engines` in `package.json`)
- **Package Manager**: `npm` (compatible with modern npm versions bundled with Node 22)
- **Optional CLI Tools**:
  - [Supabase CLI](https://supabase.com/docs/guides/cli) for local database and migration testing
  - [Cloudflare Wrangler](https://developers.cloudflare.com/workers/wrangler/) (`wrangler`) for R2 asset and Workers management

## Quickstart

```bash
# 1. Ensure you are on Node 22
nvm use

# 2. Install dependencies
npm install

# 3. Start local development server
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

> **Guest Mode**: Guest mode works out-of-the-box without Supabase or external tokens. You can play moves, run the Stockfish engine, import and export PGNs, and browse the built-in master sample opening book.

## Environment Variables

```bash
cp .env.example .env.local
```

`.env.example` lists every variable the app reads, with what it does
(`scripts/env-contract.test.mjs` keeps it complete and keeps secrets out of
`NEXT_PUBLIC_*`).

## Supabase & Database Migrations

Chess Studio uses Supabase for user authentication, saved boards, custom repertoires, puzzle training progress, and courses.

### Auth Setup & Security Note
In the Supabase Dashboard under **Authentication -> Providers -> Email**, ensure that **Confirm email** is enabled (local dev: `enable_confirmations = true` in `supabase/config.toml`). This prevents unconfirmed signups from claiming allowlisted administrator addresses configured in `COURSE_ADMINS`. The admin role is granted only to confirmed allowlisted emails and is revoked at the next sign-in if the email is removed from the allowlist.

### Applying Migrations Locally
All database schemas, RLS policies, and triggers are tracked sequentially under `supabase/migrations/`:

1. Start the local Supabase stack:
   ```bash
   supabase start
   ```
2. Verify migration status:
   ```bash
   supabase migration list --local
   ```
3. Check table Row Level Security (RLS) enforcement:
   ```bash
   supabase db query --local "SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;"
   ```

### Applying Migrations to Remote Supabase
Without the CLI, run every file in `supabase/migrations/` in filename order in
the Supabase SQL editor.

### How production migrations are applied today

Production migrations are applied **by hand** — nothing applies them
automatically when a change merges to `master`. An operator applies each new
file in `supabase/migrations/` to the hosted project, in filename order,
either by running the SQL in the Supabase SQL editor or with
`supabase db push` against the production project, and confirms the version
showed up in `supabase_migrations.schema_migrations`. Because this depends on
someone remembering, repo and production can silently drift apart (on
2026-11-29 production was 7 migrations behind the repo and nobody noticed
until a feature broke). The drift check below exists to catch that.

### Production migration drift check (SIG-1766)

`scripts/check-prod-migrations.mjs` (`npm run check:migrations`) compares the
versions in production `supabase_migrations.schema_migrations` with the
filename timestamps in `supabase/migrations/`. It reads production with a
single `SELECT version ... ORDER BY version` inside a read-only transaction
(`BEGIN TRANSACTION READ ONLY`) through a least-privilege read-only role,
and never prints the connection string. It exits non-zero, naming the
offenders, when:

- a repo migration is **missing in production** (in the repo, not applied),
- a production version is **unknown** (applied, but no matching repo file), or
- a filename in `supabase/migrations/` is malformed (not `<version>_<name>.sql`,
  or a duplicated version).

The **Prod migration drift check** workflow
(`.github/workflows/prod-migration-drift.yml`) runs it daily (06:37 UTC) and
on manual dispatch (`gh workflow run prod-migration-drift.yml` or Actions →
Prod migration drift check → Run workflow). A failing scheduled job is the
alert — GitHub notifies repo watchers on scheduled failures; there is no
separate notifier. When anything fails, apply the missing migrations to
production by hand (see above), then re-run the workflow to confirm it is
green.

**Missing-secret behavior: fail, don't skip.** Until the secret below is
configured, every run fails with
`check:migrations misconfigured: PROD_DB_URL_READONLY secret not configured`.
That is deliberate: an unwired check must be loud, not silently green.

**Ops (manual, one-time) — wire up the read-only secret:**

1. Create a read-only Postgres role in the production project (Supabase SQL
   editor or `psql` as the `postgres` role). It gets `SELECT` on exactly one
   table — nothing else:
   ```sql
   CREATE ROLE migration_drift_checker LOGIN PASSWORD '<generate-a-strong-password>';
   GRANT CONNECT ON DATABASE postgres TO migration_drift_checker;
   GRANT USAGE ON SCHEMA supabase_migrations TO migration_drift_checker;
   GRANT SELECT ON supabase_migrations.schema_migrations TO migration_drift_checker;
   ALTER ROLE migration_drift_checker SET default_transaction_read_only = on;
   ```
   Generate the password out of band (e.g. `openssl rand -hex 32`) and never
   commit it. The role cannot read application tables and its transactions
   are read-only at the server level, on top of the read-only transaction
   the check opens.
2. Add a GitHub repo secret **PROD_DB_URL_READONLY** (Settings → Secrets and
   variables → Actions) holding that role's connection string, direct
   connection (port 5432) or pooler (port 6543, user
   `migration_drift_checker.<project-ref>`):
   ```
   postgresql://migration_drift_checker:<password>@<host>:5432/postgres?sslmode=require
   ```
3. Trigger the workflow manually and confirm it passes while repo and
   production are in sync.

To revoke access later (rotation or suspected leak), rotate the password
with `ALTER ROLE migration_drift_checker PASSWORD '<new-password>';` and
update the secret, or drop the role entirely with
`DROP ROLE migration_drift_checker;`.

Local run against a local Supabase:

```bash
PROD_DB_URL_READONLY=postgresql://postgres:postgres@127.0.0.1:54322/postgres npm run check:migrations
```

## Puzzle dataset

The trainer's large puzzle pool comes from the [Lichess open database](https://database.lichess.org/#puzzles) (CC0 — no rights reserved; thanks to Lichess and its players for publishing millions of rated puzzles). The raw `lichess_db_puzzle.csv.zst` is never committed; instead a curated subset (~60,000 puzzles, popularity ≥ 85, ≥ 500 plays, balanced by 100-point rating band and theme) is built and loaded into `public.puzzles`:

```bash
# 1. Download + decompress the upstream dump, then build the subset
node scripts/lichess-puzzles/build-subset.mjs lichess_db_puzzle.csv puzzles-subset.csv --size 60000

# 2. Load into the database (after SIG-1102 is deployed)
\copy public.puzzles(id,fen,moves,rating,themes,popularity,nb_plays,initial_fen,last_move) from 'puzzles-subset.csv' csv header
```

Only Lichess theme tags that map onto the app's 13 themes (see `scripts/lichess-puzzles/map-themes.mjs`) are kept; the rest of the import rules (first-move application, SAN conversion, balancing) are covered by the 12-row fixture in `scripts/lichess-puzzles/fixtures/`.

## Stockfish Engine Architecture

The application supports two Stockfish 19 engine builds:

1. **Stockfish 19 lite (Default)**:
   - Files: `public/engine/stockfish-lite.wasm` (~1.6 MB) and `public/engine/stockfish.wasm` (~1.8 MB).
   - Bundled with the repository and used by default for local development, tests, and standard analysis.
2. **Stockfish 19 full (NNUE)**:
   - Files: `stockfish-19-single.wasm` and `full/stockfish-19.wasm` (~95 MB each).
   - Because Cloudflare Workers static assets have a 25 MiB file size limit, full WASM binaries are **not** committed to git or bundled in static assets. Instead, in production they are served dynamically from the Cloudflare R2 bucket `chess-studio-engine` via `app/engine/[...path]/route.ts`.

**Game Review engine (SIG-1223):** the review does not use either setting above. It always runs the lite
network on the single-thread build (`public/engine/stockfish.js`, Threads 1) in its own worker pool
(`src/engine/review-pool.ts`), so review time and results do not depend on the analysis engine build or thread
count. The two lite files share the same NNUE net and search identically at Threads 1.

### Local Development with Full Engine (Optional)
Local development works out-of-the-box with the bundled lite engine. To test the full NNUE engine locally:

```bash
npx wrangler r2 object get chess-studio-engine/engine/stockfish-19-single.wasm --file public/engine/stockfish-19-single.wasm
npx wrangler r2 object get chess-studio-engine/engine/full/stockfish-19.wasm --file public/engine/full/stockfish-19.wasm
```

### Local Opening Book (SIG-1226)
Game Review marks opening theory from a book built offline from the Lichess open database. The file lives in the same R2 bucket under `book/` (served by `app/book/[...path]/route.ts`) and is not in git; `public/book/` only holds a tiny synthetic fixture (`NEXT_PUBLIC_OPENING_BOOK_FILE=opening-book-fixture-v1.bin.gz` selects it in dev). Build, verify and upload steps: [docs/opening-book.md](docs/opening-book.md).

### Uploading Engine Builds to Cloudflare R2
To publish or update the full WASM binaries in the `chess-studio-engine` bucket:

```bash
npx wrangler r2 object put chess-studio-engine/engine/stockfish-19-single.wasm --file <path-to-wasm> --content-type application/wasm
npx wrangler r2 object put chess-studio-engine/engine/full/stockfish-19.wasm --file <path-to-wasm> --content-type application/wasm
```

## Testing & Code Quality

```bash
npm run check      # unit/component tests, lint, typecheck (what CI runs first)
npm run test:e2e   # Playwright smoke tests
```

### Vinext smoke tests (SIG-1765)

Production serves the vinext build (`vite build` on Cloudflare Workers), not
`next start`, so CI runs a small Playwright set against `vite preview`:
home, courses catalog, a seeded course page, a seeded free lesson, login,
Studio, and the bot-visible SEO metadata (title, canonical, `lang`, robots)
in the raw HTML — the class of bug that only exists under vinext ISR.
CI (the `vinext-smoke` job) starts a local Supabase, seeds it with
`e2e-vinext/seed.sql`, exports its URL/keys, then runs the suite. The
course/lesson specs self-skip when no seeded Supabase env is exported.

To run it locally against the same seeded fixture:

```bash
# 1. Start local Supabase (applies supabase/migrations)
supabase start

# 2. Export its URL/keys BEFORE the suite runs — vinext inlines
#    NEXT_PUBLIC_* at build time, so the build inside Playwright's
#    webServer must see the local values (exported shell vars win
#    over any placeholder values in .env.local).
eval "$(supabase status -o env)"
export NEXT_PUBLIC_SUPABASE_URL="$API_URL" \
       NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$ANON_KEY" \
       SUPABASE_URL="$API_URL" SUPABASE_PUBLISHABLE_KEY="$ANON_KEY" \
       SUPABASE_SECRET_KEY="$SERVICE_ROLE_KEY"

# 3. Seed the deterministic smoke course (slug: vinext-smoke)
psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" \
  -v ON_ERROR_STOP=1 -f e2e-vinext/seed.sql

# 4. Build vinext + serve via vite preview (port 4173) + run the smoke set
npm run test:e2e:vinext
```

### Post-deploy check (SIG-1765)

`scripts/post-deploy-check.mjs` fetches key production URLs as a bot (plain
GET, no JavaScript) and verifies status 200, `<title>`, canonical and
`lang` in the raw HTML, failing loudly (exit 1, one `FAIL` line per
problem) otherwise. It also checks the first published course and first
free lesson listed in `/sitemap.xml` when available. Run it manually:

```bash
npm run post-deploy:check                            # https://xadrez.digital
npm run post-deploy:check -- https://xadrez.digital  # explicit base URL
```

The **Post-deploy check** workflow (`.github/workflows/post-deploy.yml`)
runs the same script via `workflow_dispatch` (optional base URL input)
and on a daily schedule.

**Ops (manual) — wire it to deploys:** after the Workers Builds deploy for
`chess-studio` completes, run `npm run post-deploy:check https://xadrez.digital`
as the post-deploy step in the Workers Builds settings (Cloudflare
dashboard → Workers & Pages → `chess-studio` → Settings → Builds), or
trigger the workflow with `gh workflow run post-deploy.yml`. Until that
hook is configured, the scheduled workflow is the safety net and manual
dispatch after each deploy is the expected procedure.

### Component tests

React component and hook tests run under the same `node --test` runner, on
happy-dom via `src/test-utils/dom.ts` (see an existing `*.test.tsx`).

## Dependency audit

Production dependencies are audited on every CI run by `node scripts/audit-gate.mjs`
(fails on any unallowlisted `high`/`critical` advisory from `npm audit --omit=dev`).
Advisories with no usable fix are listed in `audit-allowlist.json` with a reason
and an `expires` date (90 days out); expired entries fail the gate, and stale
entries (matching no current advisory) are printed so they can be removed:

```bash
node scripts/audit-gate.mjs
```

Dependabot covers npm updates weekly. When an allowlist entry nears expiry,
check whether an upgrade fixes it, then renew or remove the entry.

## Build & Deployment

### 1. Next.js Standard Build
Build for standard Node.js / containerized environments:

```bash
npm run build
npm run start
```
*(Note: `npm run build` runs with `NEXT_ALIAS_WORKERD_STUB=1` to shim Cloudflare runtime bindings during static analysis).*

### 2. Cloudflare Workers / Vinext Deploy
The production deployment on Cloudflare Workers uses [`vinext`](https://github.com/cloudflare/vinext) (`@vinext/cloudflare`):

- **Local Vinext Dev Server**:
  ```bash
  npm run dev:vinext
  ```
  Runs Vite dev server configured for Workers runtime on port 3001.

- **Build Vinext Worker Bundle**:
  ```bash
  npm run build:vinext
  ```

- **Preview Vinext Worker Locally**:
  ```bash
  npm run start:vinext
  ```

- **Deploy to Cloudflare Workers**:
  ```bash
  npm run deploy:vinext
  ```
  This command invokes `scripts/vinext-deploy.mjs`. It verifies that full engine WASM files (~95 MB) are not accidentally present in `public/engine/` (which would breach Cloudflare's 25 MiB asset limit), and runs `vinext-cloudflare deploy`.

  After deploying, run the post-deploy check below (see
  [Post-deploy check](#post-deploy-check-sig-1765)) — wiring it to the
  Workers Builds deploy itself is a manual Ops step.

#### Cloudflare Worker Bindings (`cloudflare.config.ts`)
- `ASSETS`: Static asset binding.
- `ENGINE`: Cloudflare R2 bucket `chess-studio-engine` for dynamic Stockfish NNUE WASM streaming.
- `VINEXT_KV_CACHE`: Cloudflare KV namespace for ISR page data caching.
- `RL_60_MIN`, `RL_30_MIN`, `RL_AUTH`: Edge-enforced rate limiting bindings.

## Stack

- **Framework**: [Next.js](https://nextjs.org/) + [React 19](https://react.dev/) + [Vinext](https://github.com/cloudflare/vinext) (Cloudflare Workers)
- **Styling**: [Tailwind CSS v4](https://tailwindcss.com/)
- **Chess Board & Logic**: [`react-chessboard`](https://github.com/Clariity/react-chessboard) + [`chess.js`](https://github.com/jhlywa/chess.js) + Stockfish 19
- **Layout**: [`dockview-react`](https://dockview.dev/)
- **Rich Text Editing**: [TipTap](https://tiptap.dev/)
- **State Management**: [Zustand](https://github.com/pmndrs/zustand)
- **Backend / Database**: [Supabase](https://supabase.com/) (Auth, PostgreSQL, Row-Level Security)
