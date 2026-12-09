// Shared fakes for `node --test` route suites (see
// `.artifacts/plans/issue-932.md` Phase 1).
//
// Two rules keep suites isolated despite module-level limiter/cache state in
// the routes:
// - every request uses a fresh IP from `nextTestIp()` (rate-limit keys are
//   per IP), except 429 tests which deliberately reuse one IP;
// - Supabase boundaries are mocked once per file via holder objects the tests
//   mutate, because `mock.module` only affects imports that happen after it
//   registers — routes are therefore imported dynamically *after* the mock
//   calls, and per-test variation goes through the holder, not re-mocking.

import { mock, type TestContext } from "node:test";
import { NextRequest } from "./stubs/next-server.ts";
import { __setRequestHeaders } from "./stubs/next-headers.ts";

// ---------------------------------------------------------------------------
// Requests / IPs
// ---------------------------------------------------------------------------

let ipCounter = 0;

/** Unique `10.x.y.z` address per call, keeping in-memory limiters isolated. */
export function nextTestIp(): string {
  ipCounter += 1;
  const a = (ipCounter >> 16) & 0xff;
  const b = (ipCounter >> 8) & 0xff;
  const c = ipCounter & 0xff;
  return `10.${a}.${b}.${c}`;
}

/** GET request against the `next/server` stub with an `x-forwarded-for` IP. */
export function makeGetRequest(url: string, ip = nextTestIp()): NextRequest {
  return new NextRequest(url, { headers: { "x-forwarded-for": ip } });
}

/** Install the headers returned by the `next/headers` stub's `headers()`. */
export function setRequestHeaders(headers: Headers): void {
  __setRequestHeaders(headers);
}

// ---------------------------------------------------------------------------
// fetch
// ---------------------------------------------------------------------------

export type FetchRouter = (
  url: string,
  init?: RequestInit,
) => Response | null | Promise<Response | null>;

/**
 * Route `globalThis.fetch` through `router`; unmatched URLs throw so tests
 * fail loudly instead of hitting the network. Restored after the test.
 */
export function mockFetch(t: TestContext, router: FetchRouter): void {
  const original = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const routed = await router(url, init);
    if (routed) {
      return routed;
    }
    throw new Error(`unexpected fetch in test: ${url}`);
  }) as typeof fetch;
  t.after(() => {
    globalThis.fetch = original;
  });
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

// ---------------------------------------------------------------------------
// Supabase fakes (installed at the createServerSupabase boundary)
// ---------------------------------------------------------------------------

export interface FakeSupabaseState {
  server?: unknown;
  service?: unknown;
  public?: unknown;
}

/**
 * Register `mock.module` for the Supabase factories once per file, *before*
 * dynamically importing the route under test. Per-test behavior varies by
 * mutating `state` — re-mocking per test does not work because the route
 * module (and its bindings) is cached after the first import.
 */
export function mockSupabaseModules(state: FakeSupabaseState): void {
  mock.module("@/src/lib/supabase/server.ts", {
    namedExports: {
      createServerSupabase: async () => state.server ?? null,
      createPublicServerSupabase: () => state.public ?? null,
    },
  });
  mock.module("@/src/lib/supabase/admin.ts", {
    namedExports: {
      createServiceSupabase: () => state.service ?? null,
    },
  });
}

export interface FakeTableConfig {
  /** Row (or null) returned by the terminal `maybeSingle()` call. */
  maybeSingle?: unknown;
  /** Error returned by `upsert` / `insert` on this table. */
  writeError?: unknown;
  /** Row returned by the terminal `.single()` of an `insert().select().single()` chain. */
  insertSingle?: unknown;
  /** Error returned by the terminal `maybeSingle()` call. */
  selectError?: unknown;
  /** Rows returned when a `select().eq()` chain is awaited directly (no terminal call). */
  selectRows?: unknown[] | null;
  /** Error returned by `update()` on this table. */
  updateError?: unknown;
  /** Per-call errors consumed by successive `update()`s (falls back to `updateError` when drained). */
  updateErrors?: unknown[];
  /** Rows returned by the terminal `select()` of an `update()` chain. */
  updatedRows?: unknown[];
  /** Error returned by `delete()` on this table. */
  deleteError?: unknown;
  /** Rows returned by the terminal `select()` of a `delete()` chain. */
  deletedRows?: unknown[] | null;
}

export interface SupabaseCallLog {
  from: string[];
  upsert: Array<{ table: string; row: unknown }>;
  insert: Array<{ table: string; row: unknown }>;
  update: Array<{ table: string; row: unknown }>;
  deleted: Array<{ table: string }>;
  updateUserById: Array<{ id: string; attrs: unknown }>;
  deleteUserById: Array<{ id: string }>;
  order: Array<{ table: string; column: string }>;
}

interface FakeSelectable {
  eq(col: string, val: unknown): FakeSelectable;
  /** Pass-through like `eq` (recorded in `calls.order`): tests feed ordered rows. */
  order(col: string, opts?: unknown): FakeSelectable;
  limit(count: number): FakeSelectable;
  /** Filters the configured rows (objects) by membership, like PostgREST. */
  in(col: string, val: unknown[]): FakeSelectable;
  /** Slices the configured rows like PostgREST pagination (SIG-1741 export). */
  range(from: number, to: number): Promise<{ data: unknown; error: unknown }>;
  maybeSingle(): Promise<{ data: unknown; error: unknown }>;
  then<TResult1 = { data: unknown; error: unknown }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2>;
}

interface FakeUpdateChain {
  select(...args: unknown[]): Promise<{ data: unknown; error: unknown }>;
  eq(col: string, val: unknown): FakeUpdateChain;
  is(col: string, val: unknown): FakeUpdateChain;
  then<TResult1 = { data: unknown; error: unknown }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2>;
}

interface FakeInsertChain {
  select(...args: unknown[]): { single(): Promise<{ data: unknown; error: unknown }> };
  then<TResult1 = { data: unknown; error: unknown }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2>;
}

interface FakeDeleteChain {
  eq(col: string, val: unknown): FakeDeleteChain;
  select(...args: unknown[]): Promise<{ data: unknown; error: unknown }>;
  then<TResult1 = { data: unknown; error: unknown }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: unknown }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): PromiseLike<TResult1 | TResult2>;
}

export interface FakeSupabaseClient {
  calls: SupabaseCallLog;
  authCalls: Array<{ method: string; args: unknown[] }>;
  from(table: string): {
    select(...args: unknown[]): FakeSelectable;
    upsert(row: unknown): Promise<{ data: unknown; error: unknown }>;
    insert(row: unknown): FakeInsertChain;
    update(row: unknown): FakeUpdateChain;
    delete(): FakeDeleteChain;
  };
  auth: {
    admin: {
      updateUserById(id: string, attrs: unknown): Promise<{ data: unknown; error: unknown }>;
      deleteUser(id: string): Promise<{ data: unknown; error: unknown }>;
    };
    signInWithIdToken(...args: unknown[]): Promise<unknown>;
    signInWithOAuth(...args: unknown[]): Promise<unknown>;
    signInWithPassword(...args: unknown[]): Promise<unknown>;
    signUp(...args: unknown[]): Promise<unknown>;
    resetPasswordForEmail(...args: unknown[]): Promise<unknown>;
    signOut(...args: unknown[]): Promise<unknown>;
    getUser(...args: unknown[]): Promise<unknown>;
    updateUser(...args: unknown[]): Promise<unknown>;
    exchangeCodeForSession(...args: unknown[]): Promise<unknown>;
    verifyOtp(...args: unknown[]): Promise<unknown>;
  };
}

export interface FakeSupabaseAuthHandlers {
  signInWithIdToken?: (...args: unknown[]) => Promise<unknown>;
  signInWithOAuth?: (...args: unknown[]) => Promise<unknown>;
  signInWithPassword?: (...args: unknown[]) => Promise<unknown>;
  signUp?: (...args: unknown[]) => Promise<unknown>;
  resetPasswordForEmail?: (...args: unknown[]) => Promise<unknown>;
  signOut?: (...args: unknown[]) => Promise<unknown>;
  getUser?: (...args: unknown[]) => Promise<unknown>;
  updateUser?: (...args: unknown[]) => Promise<unknown>;
  exchangeCodeForSession?: (...args: unknown[]) => Promise<unknown>;
  verifyOtp?: (...args: unknown[]) => Promise<unknown>;
}

/**
 * Chainable query-builder fake covering exactly the chains routes use:
 * `from(t).select(..).eq(..)[.eq(..)].maybeSingle()`,
 * `from(t).select(..).eq(..)` awaited directly (slug pre-checks),
 * `from(t).upsert(row)`, `from(t).insert(row)` awaited directly (chunk
 * inserts) or `from(t).insert(row).select(..).single()` (SIG-1111 board
 * inserts, coach-invite rows, game-database rows),
 * `from(t).update(row).eq(..)` (SIG-1113 course review actions),
 * `from(t).delete().eq(..)[.eq(..).select(..)]` (SIG-1113 course removal),
 * `auth.admin.updateUserById(id, attrs)`, `auth.admin.deleteUser(id)`
 * (SIG-1741), plus the auth
 * methods actions/callback use (`signInWithPassword`, `signUp`,
 * `resetPasswordForEmail`, `signOut`, `exchangeCodeForSession`,
 * `signInWithIdToken`, `signInWithOAuth`, `verifyOtp`). Auth calls are recorded in
 * `authCalls` and answered by per-test `handlers`.
 */
export function createFakeSupabase(
  options: {
    tables?: Record<string, FakeTableConfig>;
    auth?: FakeSupabaseAuthHandlers;
    /** Error returned by `auth.admin.updateUserById`. */
    updateUserError?: unknown;
    /** Error returned by `auth.admin.deleteUser` (SIG-1741). */
    deleteUserError?: unknown;
  } = {},
): FakeSupabaseClient {
  const calls: SupabaseCallLog = { from: [], upsert: [], insert: [], update: [], deleted: [], updateUserById: [], deleteUserById: [], order: [] };
  const authCalls: FakeSupabaseClient["authCalls"] = [];
  const resolveMaybeSingle = (table: string) => ({
    data: options.tables?.[table]?.maybeSingle ?? null,
    error: options.tables?.[table]?.selectError ?? null,
  });
  const selectable = (table: string): FakeSelectable => {
    // Awaiting the chain directly (no terminal call) resolves the raw
    // select rows — the real client is thenable the same way. `in` filters
    // and `range` slices those rows so paginated exports (SIG-1741) see
    // successive pages; `eq` stays pass-through because existing suites
    // feed already-filtered rows.
    let inFilter: { col: string; vals: unknown[] } | null = null;
    let window: readonly [number, number] | null = null;
    const resolveRows = () => {
      const base = options.tables?.[table]?.selectRows ?? null;
      const error = options.tables?.[table]?.selectError ?? null;
      if (!Array.isArray(base)) {
        return { data: base, error };
      }
      let rows: unknown[] = base;
      if (inFilter) {
        const { col, vals } = inFilter;
        // Strict like PostgREST: null/non-object rows (and rows whose column
        // value is not in the list) never match — no fail-open.
        rows = rows.filter(
          (row) => row !== null && typeof row === "object" && vals.includes((row as Record<string, unknown>)[col]),
        );
      }
      if (window) {
        rows = rows.slice(window[0], window[1] + 1);
      }
      return { data: rows, error };
    };
    const chain: FakeSelectable = {
      eq: () => chain,
      order: (col) => {
        calls.order.push({ table, column: col });
        return chain;
      },
      limit: () => chain,
      in: (col, vals) => {
        inFilter = { col, vals };
        return chain;
      },
      range: async (from, to) => {
        window = [from, to];
        return resolveRows();
      },
      maybeSingle: async () => resolveMaybeSingle(table),
      then: (onfulfilled, onrejected) => Promise.resolve(resolveRows()).then(onfulfilled, onrejected),
    };
    return chain;
  };
  return {
    calls,
    authCalls,
    from: (table: string) => {
      calls.from.push(table);
      return {
        select: () => selectable(table),
        upsert: async (row: unknown) => {
          calls.upsert.push({ table, row });
          return { data: row, error: options.tables?.[table]?.writeError ?? null };
        },
        insert: (row: unknown) => {
          calls.insert.push({ table, row });
          const response = { data: row, error: options.tables?.[table]?.writeError ?? null };
          const insertChain: FakeInsertChain = {
            // `.insert(row).select(..).single()` resolves the configured
            // `insertSingle` row (production insert chains need the new id).
            select: () => ({
              single: async () => ({
                data: options.tables?.[table]?.insertSingle ?? { id: "new-id" },
                error: options.tables?.[table]?.writeError ?? null,
              }),
            }),
            // Awaiting the chain directly (chunk inserts) resolves the row —
            // the real client is thenable the same way.
            then: (onfulfilled, onrejected) =>
              Promise.resolve(response).then(onfulfilled, onrejected),
          };
          return insertChain;
        },
        update: (row: unknown) => {
          calls.update.push({ table, row });
          const tableConfig = options.tables?.[table];
          const queuedErrors = tableConfig?.updateErrors;
          const error =
            queuedErrors && queuedErrors.length > 0
              ? (queuedErrors.shift() ?? null)
              : (tableConfig?.updateError ?? null);
          const updateChain: FakeUpdateChain = {
            select: async () => ({
              data: options.tables?.[table]?.updatedRows ?? [row],
              error,
            }),
            eq: () => updateChain,
            is: () => updateChain,
            then: (onfulfilled, onrejected) =>
              Promise.resolve({
                data: [row],
                error,
              }).then(onfulfilled, onrejected),
          };
          return updateChain;
        },
        delete: () => {
          calls.deleted.push({ table });
          const deleteChain: FakeDeleteChain = {
            eq: () => deleteChain,
            select: async () => ({
              data: options.tables?.[table]?.deletedRows ?? [{ id: "deleted" }],
              error: options.tables?.[table]?.deleteError ?? null,
            }),
            // The super-admin path awaits the chain directly
            // (`delete().eq(id)`); a thenable resolves success so existing
            // `const { error } = await ...` call sites see no error.
            then: (onfulfilled, onrejected) =>
              Promise.resolve({
                data: options.tables?.[table]?.deletedRows ?? [{ id: "deleted" }],
                error: options.tables?.[table]?.deleteError ?? null,
              }).then(onfulfilled, onrejected),
          };
          return deleteChain;
        },
      };
    },
    auth: {
      admin: {
        updateUserById: async (id: string, attrs: unknown) => {
          calls.updateUserById.push({ id, attrs });
          return { data: { user: null }, error: options.updateUserError ?? null };
        },
        deleteUser: async (id: string) => {
          calls.deleteUserById.push({ id });
          return { data: { user: null }, error: options.deleteUserError ?? null };
        },
      },
      signInWithIdToken: async (...args: unknown[]) => {
        authCalls.push({ method: "signInWithIdToken", args });
        return options.auth?.signInWithIdToken
          ? options.auth.signInWithIdToken(...args)
          : { data: { user: null }, error: null };
      },
      signInWithOAuth: async (...args: unknown[]) => {
        authCalls.push({ method: "signInWithOAuth", args });
        return options.auth?.signInWithOAuth
          ? options.auth.signInWithOAuth(...args)
          : { data: { url: null }, error: null };
      },
      signInWithPassword: async (...args: unknown[]) => {
        authCalls.push({ method: "signInWithPassword", args });
        return options.auth?.signInWithPassword
          ? options.auth.signInWithPassword(...args)
          : { data: { user: null }, error: null };
      },
      signUp: async (...args: unknown[]) => {
        authCalls.push({ method: "signUp", args });
        return options.auth?.signUp
          ? options.auth.signUp(...args)
          : { data: { user: null }, error: null };
      },
      resetPasswordForEmail: async (...args: unknown[]) => {
        authCalls.push({ method: "resetPasswordForEmail", args });
        return options.auth?.resetPasswordForEmail
          ? options.auth.resetPasswordForEmail(...args)
          : { data: null, error: null };
      },
      signOut: async (...args: unknown[]) => {
        authCalls.push({ method: "signOut", args });
        return options.auth?.signOut
          ? options.auth.signOut(...args)
          : { error: null };
      },
      getUser: async (...args: unknown[]) => {
        authCalls.push({ method: "getUser", args });
        return options.auth?.getUser
          ? options.auth.getUser(...args)
          : { data: { user: null }, error: null };
      },
      updateUser: async (...args: unknown[]) => {
        authCalls.push({ method: "updateUser", args });
        return options.auth?.updateUser
          ? options.auth.updateUser(...args)
          : { data: { user: null }, error: null };
      },
      exchangeCodeForSession: async (...args: unknown[]) => {
        authCalls.push({ method: "exchangeCodeForSession", args });
        return options.auth?.exchangeCodeForSession
          ? options.auth.exchangeCodeForSession(...args)
          : { data: { user: null }, error: null };
      },
      verifyOtp: async (...args: unknown[]) => {
        authCalls.push({ method: "verifyOtp", args });
        return options.auth?.verifyOtp
          ? options.auth.verifyOtp(...args)
          : { data: { user: null }, error: null };
      },
    },
  };
}

// ---------------------------------------------------------------------------
// players-server fakes
// ---------------------------------------------------------------------------

export interface PlayersServerStubs {
  searchPlayers?: (query: string) => Promise<unknown>;
  searchFidePlayers?: (query: string) => Promise<unknown>;
  loadPlayerGames?: (
    source: string,
    username: string,
    displayName?: string,
    subtitle?: string,
  ) => Promise<unknown>;
}

function unstubbed(name: string): (...args: unknown[]) => Promise<never> {
  return async () => {
    throw new Error(`${name} not stubbed for this test`);
  };
}

/** Same holder pattern as `mockSupabaseModules`: register once, mutate `stubs`. */
export function mockPlayersServer(stubs: PlayersServerStubs): void {
  mock.module("@/src/lib/players-server.ts", {
    namedExports: {
      searchPlayers: async (query: string) =>
        stubs.searchPlayers ? stubs.searchPlayers(query) : unstubbed("searchPlayers")(),
      searchFidePlayers: async (query: string) =>
        stubs.searchFidePlayers ? stubs.searchFidePlayers(query) : unstubbed("searchFidePlayers")(),
      loadPlayerGames: async (source: string, username: string, displayName?: string, subtitle?: string) =>
        stubs.loadPlayerGames
          ? stubs.loadPlayerGames(source, username, displayName, subtitle)
          : unstubbed("loadPlayerGames")(),
    },
  });
}

/** Replace `finishSignIn` with `spy`: register once, inspect `spy` per test. */
export function mockFinishSignIn(spy: (...args: never[]) => Promise<void> | void): void {
  mock.module("@/src/lib/auth/access.ts", {
    namedExports: { finishSignIn: spy },
  });
}

// ---------------------------------------------------------------------------
// Cloudflare env (engine route)
// ---------------------------------------------------------------------------

/** Control what the `cloudflare:workers` stub's `env` exposes. */
export function setCloudflareEnv(env: Record<string, unknown>): void {
  (globalThis as { __CF_ENV?: Record<string, unknown> }).__CF_ENV = env;
}

export interface FakeBucketObject {
  body: string;
  contentType?: string;
  etag?: string;
}

/** In-memory R2 bucket fake for the engine route. */
export function fakeEngineBucket(objects: Record<string, FakeBucketObject>) {
  return {
    get: async (key: string) => {
      const obj = objects[key];
      if (!obj) {
        return null;
      }
      const bytes = new TextEncoder().encode(obj.body);
      return {
        body: new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(bytes);
            controller.close();
          },
        }),
        httpEtag: obj.etag ?? `"${key}"`,
        size: bytes.length,
        writeHttpMetadata: (headers: Headers) => {
          if (obj.contentType) {
            headers.set("Content-Type", obj.contentType);
          }
        },
      };
    },
  };
}
