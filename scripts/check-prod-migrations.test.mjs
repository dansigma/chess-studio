import assert from "node:assert/strict";
import test from "node:test";
import {
  MIGRATION_FILENAME_RE,
  PROD_DB_URL_ENV,
  PROD_VERSIONS_SQL,
  compareMigrationVersions,
  fetchProdMigrationVersions,
  formatMigrationDriftReport,
  getProdMigrationCheckEnv,
  parseMigrationFilenames,
  redactConnectionDetails,
  runProdMigrationCheck,
} from "./check-prod-migrations.mjs";

const FILENAMES = [
  "20260101000000_init.sql",
  "20260202000000_add_courses.sql",
  "20260303000000_add_puzzles.sql",
];
const VERSIONS = ["20260101000000", "20260202000000", "20260303000000"];
const FAKE_CONNECTION_STRING =
  "postgresql://migration_drift_checker:s3cr3t-pw@db.example.supabase.co:5432/postgres?sslmode=require";

test("parseMigrationFilenames extracts versions and sorts by version", () => {
  const { migrations, malformed } = parseMigrationFilenames([...FILENAMES].reverse());
  assert.deepEqual(malformed, []);
  assert.deepEqual(
    migrations.map((migration) => migration.version),
    VERSIONS,
  );
  assert.deepEqual(
    migrations.map((migration) => migration.filename),
    FILENAMES,
  );
});

test("parseMigrationFilenames flags malformed filenames", () => {
  const { migrations, malformed } = parseMigrationFilenames([
    "20260101000000_init.sql",
    "init.sql",
    "20260202000000_.sql",
    "20260303000000_add_puzzles.txt",
    "_no_version_prefix.sql",
    ".DS_Store",
  ]);
  assert.deepEqual(
    migrations.map((migration) => migration.version),
    ["20260101000000"],
  );
  assert.deepEqual(malformed, [
    ".DS_Store",
    "20260202000000_.sql",
    "20260303000000_add_puzzles.txt",
    "_no_version_prefix.sql",
    "init.sql",
  ]);
});

test("parseMigrationFilenames flags every file behind a duplicated version", () => {
  const { migrations, malformed } = parseMigrationFilenames([
    "20260101000000_init.sql",
    "20260202000000_add_courses.sql",
    "20260202000000_add_courses_again.sql",
  ]);
  assert.deepEqual(
    migrations.map((migration) => migration.version),
    ["20260101000000"],
  );
  assert.deepEqual(malformed, [
    "20260202000000_add_courses.sql",
    "20260202000000_add_courses_again.sql",
  ]);
});

test("migration filename regex requires a numeric version, underscore, name and .sql", () => {
  assert.ok(MIGRATION_FILENAME_RE.test("20260317120000_init_studio.sql"));
  assert.equal(MIGRATION_FILENAME_RE.test("20260317120000.sql"), false);
  assert.equal(MIGRATION_FILENAME_RE.test("sig1234_init.sql"), false);
});

test("in sync: no missing or unknown versions regardless of order", () => {
  const { missingInProd, unknownInProd } = compareMigrationVersions(
    VERSIONS,
    [...VERSIONS].reverse(),
  );
  assert.deepEqual(missingInProd, []);
  assert.deepEqual(unknownInProd, []);
});

test("missing in prod: repo versions not applied in production are reported", () => {
  const { missingInProd, unknownInProd } = compareMigrationVersions(VERSIONS, ["20260101000000"]);
  assert.deepEqual(missingInProd, ["20260202000000", "20260303000000"]);
  assert.deepEqual(unknownInProd, []);
});

test("unknown in prod: production versions with no repo file are reported", () => {
  const { missingInProd, unknownInProd } = compareMigrationVersions(
    ["20260101000000"],
    [...VERSIONS, "20260404000000"],
  );
  assert.deepEqual(missingInProd, []);
  assert.deepEqual(unknownInProd, ["20260202000000", "20260303000000", "20260404000000"]);
});

test("empty production reports every repo migration as missing", () => {
  const { missingInProd, unknownInProd } = compareMigrationVersions(VERSIONS, []);
  assert.deepEqual(missingInProd, VERSIONS);
  assert.deepEqual(unknownInProd, []);
});

test("runProdMigrationCheck passes when repo and production match", async () => {
  const result = await runProdMigrationCheck({
    filenames: FILENAMES,
    fetchVersions: async () => [...VERSIONS].reverse(),
  });
  assert.equal(result.ok, true);
  assert.equal(result.repoCount, 3);
  assert.equal(result.prodCount, 3);
  assert.deepEqual(result.missingInProd, []);
  assert.deepEqual(result.unknownInProd, []);
  assert.deepEqual(formatMigrationDriftReport(result), []);
});

test("runProdMigrationCheck reports drift in both directions with filenames", async () => {
  const result = await runProdMigrationCheck({
    filenames: FILENAMES,
    fetchVersions: async () => ["20260101000000", "20269999000000"],
  });
  assert.equal(result.ok, false);
  const lines = formatMigrationDriftReport(result);
  assert.equal(lines.length, 2);
  assert.match(lines[0], /missing in production \(2\)/);
  assert.ok(lines[0].includes("20260202000000_add_courses.sql"));
  assert.ok(lines[0].includes("20260303000000_add_puzzles.sql"));
  assert.match(lines[1], /unknown in production \(1\)/);
  assert.ok(lines[1].includes("20269999000000"));
});

test("runProdMigrationCheck fails on malformed filenames without contacting production", async () => {
  let contacted = false;
  const result = await runProdMigrationCheck({
    filenames: [...FILENAMES, "not_a_migration.sql"],
    fetchVersions: async () => {
      contacted = true;
      return VERSIONS;
    },
  });
  assert.equal(result.ok, false);
  assert.equal(contacted, false);
  assert.deepEqual(result.malformed, ["not_a_migration.sql"]);
  const lines = formatMigrationDriftReport(result);
  assert.equal(lines.length, 1);
  assert.ok(lines[0].includes("not_a_migration.sql"));
});

test("missing env reports the PROD_DB_URL_READONLY secret as not configured", () => {
  assert.equal(PROD_DB_URL_ENV, "PROD_DB_URL_READONLY");
  const { connectionString, missing } = getProdMigrationCheckEnv({});
  assert.equal(connectionString, undefined);
  assert.deepEqual(missing, ["PROD_DB_URL_READONLY"]);
  assert.deepEqual(getProdMigrationCheckEnv({ PROD_DB_URL_READONLY: "  " }).missing, [
    "PROD_DB_URL_READONLY",
  ]);
  assert.deepEqual(
    getProdMigrationCheckEnv({ PROD_DB_URL_READONLY: FAKE_CONNECTION_STRING }).missing,
    [],
  );
});

test("fetchProdMigrationVersions issues one SELECT inside a read-only transaction", async () => {
  const queries = [];
  let ended = false;
  const versions = await fetchProdMigrationVersions({
    connectionString: FAKE_CONNECTION_STRING,
    createClient: async (connectionString) => {
      assert.equal(connectionString, FAKE_CONNECTION_STRING);
      return {
        connect: async () => {},
        query: async (sql) => {
          queries.push(sql);
          if (sql === PROD_VERSIONS_SQL) {
            return { rows: VERSIONS.map((version) => ({ version })) };
          }
          return { rows: [] };
        },
        end: async () => {
          ended = true;
        },
      };
    },
  });
  assert.deepEqual(queries, [
    "BEGIN TRANSACTION READ ONLY",
    "SELECT version FROM supabase_migrations.schema_migrations ORDER BY version",
    "COMMIT",
  ]);
  assert.deepEqual(versions, VERSIONS);
  assert.equal(ended, true);
});

test("fetchProdMigrationVersions rolls back and redacts errors that embed the connection string", async () => {
  const queries = [];
  let ended = false;
  await assert.rejects(
    fetchProdMigrationVersions({
      connectionString: FAKE_CONNECTION_STRING,
      createClient: async () => ({
        connect: async () => {},
        query: async (sql) => {
          queries.push(sql);
          if (sql === PROD_VERSIONS_SQL) {
            throw new Error(`connect failed for ${FAKE_CONNECTION_STRING}: boom`);
          }
          return { rows: [] };
        },
        end: async () => {
          ended = true;
        },
      }),
    }),
    (error) => {
      assert.ok(!error.message.includes(FAKE_CONNECTION_STRING), error.message);
      assert.ok(!error.message.includes("s3cr3t-pw"), error.message);
      assert.ok(error.message.includes("***"), error.message);
      return true;
    },
  );
  assert.deepEqual(queries, [
    "BEGIN TRANSACTION READ ONLY",
    PROD_VERSIONS_SQL,
    "ROLLBACK",
  ]);
  assert.equal(ended, true);
});

test("redactConnectionDetails masks the connection string, its password and generic URI/password shapes", () => {
  const redacted = redactConnectionDetails(
    `uri=${FAKE_CONNECTION_STRING} pw=s3cr3t-pw other=postgresql://u:p%40ss@h:5432/db password=hunter2`,
    FAKE_CONNECTION_STRING,
  );
  assert.ok(!redacted.includes(FAKE_CONNECTION_STRING), redacted);
  assert.ok(!redacted.includes("s3cr3t-pw"), redacted);
  assert.ok(!redacted.includes("p%40ss"), redacted);
  assert.ok(!redacted.includes("hunter2"), redacted);
  assert.ok(redacted.includes("postgresql://***"), redacted);
});
