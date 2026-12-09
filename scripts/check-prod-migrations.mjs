#!/usr/bin/env node
/**
 * SIG-1766: production migration drift check.
 *
 * Compares the migration versions recorded in production
 * (`supabase_migrations.schema_migrations`) with the filename timestamps in
 * `supabase/migrations/`. Production migrations are applied by hand, so the
 * two sides can silently drift apart (on 2026-11-29 production was 7
 * migrations behind the repo and nobody noticed until a feature broke).
 *
 * The production read is a single SELECT of the `version` column inside a
 * read-only transaction (`BEGIN TRANSACTION READ ONLY`), using the
 * read-only role configured via the `PROD_DB_URL_READONLY` env var (a GitHub
 * Actions secret in CI; see "Production migration drift check" in
 * README.md for the one-time Ops setup). The connection string is never
 * printed; error messages are redacted before logging.
 *
 * Exits non-zero when a repo migration is missing in production, a
 * production version has no repo file, a repo filename is malformed, the
 * secret/env is not configured, or production cannot be read.
 *
 * Usage:
 *   PROD_DB_URL_READONLY=postgresql://... npm run check:migrations
 *   npm run check:migrations -- [migrationsDir]   # default: supabase/migrations
 */
import { readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

export const PROD_DB_URL_ENV = "PROD_DB_URL_READONLY";
export const PROD_MIGRATIONS_DIR_ENV = "PROD_MIGRATIONS_DIR";
export const PROD_VERSIONS_SQL =
  "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version";
export const MIGRATION_FILENAME_RE = /^(\d+)_(.+)\.sql$/;

function compareVersions(a, b) {
  if (/^\d+$/.test(a) && /^\d+$/.test(b) && a.length !== b.length) {
    // Digit strings of different lengths order numerically by length first.
    return a.length - b.length;
  }
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Dedupe and sort version strings (lexicographic == chronological for equal-length timestamps). */
export function sortVersions(versions) {
  return [...new Set(versions)].sort(compareVersions);
}

/**
 * Parse `supabase/migrations/` filenames into `{ migrations, malformed }`.
 * A valid entry is `<version>_<name>.sql`. Anything else (no version prefix,
 * empty name, wrong extension) is malformed, as is every file sharing a
 * duplicated version. Migrations come back sorted by version.
 */
export function parseMigrationFilenames(filenames) {
  const malformed = [];
  const entries = [];
  for (const filename of filenames) {
    const name = String(filename);
    const match = MIGRATION_FILENAME_RE.exec(name);
    if (!match) {
      malformed.push(name);
      continue;
    }
    entries.push({ version: match[1], filename: name });
  }
  const counts = new Map();
  for (const entry of entries) {
    counts.set(entry.version, (counts.get(entry.version) ?? 0) + 1);
  }
  const migrations = [];
  for (const entry of entries) {
    if ((counts.get(entry.version) ?? 0) > 1) {
      malformed.push(entry.filename);
    } else {
      migrations.push(entry);
    }
  }
  migrations.sort((a, b) => compareVersions(a.version, b.version));
  malformed.sort();
  return { migrations, malformed };
}

/**
 * Diff repo versions against production versions. Returns the versions that
 * are in the repo but missing in production and the versions applied in
 * production with no repo file, both sorted.
 */
export function compareMigrationVersions(repoVersions, prodVersions) {
  const repo = new Set(repoVersions);
  const prod = new Set(prodVersions);
  return {
    missingInProd: sortVersions([...repo].filter((version) => !prod.has(version))),
    unknownInProd: sortVersions([...prod].filter((version) => !repo.has(version))),
  };
}

export function getProdMigrationCheckEnv(env = process.env) {
  const connectionString = env[PROD_DB_URL_ENV]?.trim() || undefined;
  return {
    connectionString,
    missing: connectionString ? [] : [PROD_DB_URL_ENV],
  };
}

/** Resolve which directory holds the repo migration files (positional arg, then env, then the repo default). */
export function resolveMigrationsDir(argv = [], env = process.env) {
  const positional = argv.find((arg) => !arg.startsWith("-"));
  if (positional) return resolve(positional);
  if (env[PROD_MIGRATIONS_DIR_ENV]) return resolve(env[PROD_MIGRATIONS_DIR_ENV]);
  const scriptDir = dirname(fileURLToPath(import.meta.url));
  return join(dirname(scriptDir), "supabase", "migrations");
}

/**
 * Strip the connection string (and its password, in both raw and
 * URL-encoded form) out of a message before it reaches the logs. Generic
 * `password=...` and `postgres(ql)://...` shapes are masked too, so driver
 * errors that embed a differently-formatted connection string cannot leak.
 */
export function redactConnectionDetails(text, connectionString) {
  let out = String(text);
  if (connectionString) {
    out = out.split(connectionString).join("***");
    try {
      const parsed = new URL(connectionString);
      for (const candidate of [parsed.password, safeDecode(parsed.password)]) {
        if (candidate) out = out.split(candidate).join("***");
      }
    } catch {
      // Not a URL-shaped connection string (e.g. keyword/value form); the
      // exact-string and password= masks below still apply.
    }
  }
  out = out.replace(/(password\s*=\s*)("[^"]*"|\S+)/gi, "$1***");
  out = out.replace(/(postgresql|postgres):\/\/[^\s"']+/gi, "$1://***");
  return out;
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value ?? "");
  } catch {
    return "";
  }
}

async function defaultCreateClient(connectionString) {
  let pg;
  try {
    pg = await import("pg");
  } catch {
    throw new Error("the 'pg' package is not installed; run `npm ci` first");
  }
  return new pg.Client({
    connectionString,
    connectionTimeoutMillis: 15_000,
    query_timeout: 30_000,
    application_name: "chess-studio-prod-migration-check",
  });
}

/**
 * Read the applied migration versions from production with one SELECT inside
 * a read-only transaction. `createClient` is injectable for tests. Errors
 * are rethrown with the connection string redacted; the client is always
 * ended.
 */
export async function fetchProdMigrationVersions({
  connectionString,
  createClient = defaultCreateClient,
}) {
  let client;
  try {
    client = await createClient(connectionString);
    await client.connect();
    await client.query("BEGIN TRANSACTION READ ONLY");
    let result;
    try {
      result = await client.query(PROD_VERSIONS_SQL);
    } catch (error) {
      await Promise.resolve(client.query("ROLLBACK")).catch(() => {});
      throw error;
    }
    await client.query("COMMIT");
    return (result?.rows ?? []).map((row) => String(row.version));
  } catch (error) {
    throw new Error(
      redactConnectionDetails(
        error instanceof Error ? error.message : String(error),
        connectionString,
      ),
    );
  } finally {
    if (client) {
      await Promise.resolve(client.end?.()).catch(() => {});
    }
  }
}

/**
 * Run the drift comparison. Malformed repo filenames fail before production
 * is contacted. `fetchVersions` is injectable for tests and must resolve to
 * the production version strings.
 */
export async function runProdMigrationCheck({ filenames, fetchVersions }) {
  const { migrations, malformed } = parseMigrationFilenames(filenames);
  const base = { malformed, repoMigrations: migrations, repoCount: migrations.length };
  if (malformed.length > 0) {
    return { ...base, ok: false, prodCount: null, missingInProd: [], unknownInProd: [] };
  }
  const prodVersions = await fetchVersions();
  const { missingInProd, unknownInProd } = compareMigrationVersions(
    migrations.map((migration) => migration.version),
    prodVersions,
  );
  return {
    ...base,
    ok: missingInProd.length === 0 && unknownInProd.length === 0,
    prodCount: new Set(prodVersions).size,
    missingInProd,
    unknownInProd,
  };
}

/** Human-readable lines describing everything wrong with a failed check (empty when ok). */
export function formatMigrationDriftReport(result) {
  const lines = [];
  if (result.malformed.length > 0) {
    lines.push(
      `malformed migration filename(s) in supabase/migrations/: ${result.malformed.join(", ")}`,
    );
  }
  const filenameByVersion = new Map(
    result.repoMigrations.map((migration) => [migration.version, migration.filename]),
  );
  if (result.missingInProd.length > 0) {
    const names = result.missingInProd.map(
      (version) => filenameByVersion.get(version) ?? version,
    );
    lines.push(
      `missing in production (${result.missingInProd.length}) - in repo but not applied: ${names.join(", ")}`,
    );
  }
  if (result.unknownInProd.length > 0) {
    lines.push(
      `unknown in production (${result.unknownInProd.length}) - applied in production but not in repo: ${result.unknownInProd.join(", ")}`,
    );
  }
  return lines;
}

async function main() {
  const { connectionString, missing } = getProdMigrationCheckEnv();
  if (missing.length > 0) {
    console.error(
      `check:migrations misconfigured: ${PROD_DB_URL_ENV} secret not configured (missing ${missing.join(", ")}). ` +
        "Set the PROD_DB_URL_READONLY repo secret (see 'Production migration drift check (SIG-1766)' in README.md); " +
        "the check fails loudly rather than passing silently when it is unset.",
    );
    process.exit(1);
  }

  const migrationsDir = resolveMigrationsDir(process.argv.slice(2), process.env);
  let filenames;
  try {
    filenames = readdirSync(migrationsDir);
  } catch (error) {
    console.error(
      `check:migrations FAILED: could not list ${migrationsDir}: ${redactConnectionDetails(error instanceof Error ? error.message : String(error), connectionString)}`,
    );
    process.exit(1);
  }

  let result;
  try {
    result = await runProdMigrationCheck({
      filenames,
      fetchVersions: () => fetchProdMigrationVersions({ connectionString }),
    });
  } catch (error) {
    console.error(
      `check:migrations FAILED: could not read production migrations: ${redactConnectionDetails(error instanceof Error ? error.message : String(error), connectionString)}`,
    );
    process.exit(1);
  }

  if (!result.ok) {
    console.error("check:migrations FAILED: production migrations differ from supabase/migrations");
    for (const line of formatMigrationDriftReport(result)) {
      console.error(`check:migrations ${line}`);
    }
    process.exit(1);
  }
  console.log(`check:migrations ok: production matches repo (${result.repoCount} migrations)`);
}

const invokedAsScript =
  process.argv[1] != null && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedAsScript) {
  await main();
}
