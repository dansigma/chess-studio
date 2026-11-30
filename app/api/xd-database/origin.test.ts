import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after, afterEach, before, mock } from "node:test";
import { Chess } from "chess.js";
import { buildDatabase } from "../../../scripts/xd-database/build.mjs";
import { otb, source } from "../../../scripts/opening-book/test-helpers.mjs";
import { BREAKER_OPEN_MS, FILE_TIMEOUT_MS, RANGE_TIMEOUT_MS, resetOriginBreaker } from "./origin";
import { GET as tree } from "./tree/route";

const root = mkdtempSync(join(tmpdir(), "xd-origin-"));
const host = globalThis as typeof globalThis & { __CF_ENV?: Record<string, unknown> };
const ORIGIN = {
  XD_ORIGIN_URL: "https://xd-origin.test/",
  XD_ORIGIN_CLIENT_ID: "client-id",
  XD_ORIGIN_CLIENT_SECRET: "client-secret",
};
const realFetch = globalThis.fetch;
let release = "";
let r2Reads = 0;
let client = 0;

type Call = { url: string; init: RequestInit; range: string | null };
type Fake = (call: Call) => Response | Promise<Response>;

function fileBytes(key: string, range: string | null) {
  const bytes = readFileSync(join(release, key.split("/").at(-1)!));
  if (!range) return bytes;
  const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(range)!;
  return bytes.subarray(Number(start), Number(end) + 1);
}

const serveFile: Fake = ({ url, range }) => new Response(fileBytes(url, range), { status: range ? 206 : 200 });

function stubOrigin(fake: Fake) {
  const calls: Call[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const call = { url: String(input), init, range: new Headers(init.headers).get("Range") };
    calls.push(call);
    return fake(call);
  }) as typeof fetch;
  return calls;
}

function bindings(extra: Record<string, unknown> = ORIGIN) {
  // A new bucket object per call: readers (and their in-memory indexes) are cached per bucket.
  host.__CF_ENV = {
    ...extra,
    XD_DATABASE: {
      async get(key: string, options?: { range: { offset: number; length: number } }) {
        r2Reads++;
        const range = options ? `bytes=${options.range.offset}-${options.range.offset + options.range.length - 1}` : null;
        const bytes = fileBytes(key, range);
        return { arrayBuffer: async () => Uint8Array.from(bytes).buffer };
      },
    },
  };
}

async function lookup(query: Record<string, string> = {}, headers: Record<string, string> = {}) {
  const params = new URLSearchParams({ fen: new Chess().fen(), ...query });
  const response = await tree(new Request(`https://app.test/api/xd-database/tree?${params}`, {
    headers: { "cf-connecting-ip": `192.0.2.${++client}`, ...headers },
  }));
  assert.equal(response.status, 200);
  assert.ok((await response.json()).total > 0);
  const timing = response.headers.get("Server-Timing") ?? "";
  const count = (pattern: RegExp) => Number(pattern.exec(timing)?.[1] ?? NaN);
  return {
    response,
    timing,
    origin: count(/origin;dur=\d+;desc="(\d+) reads"/),
    fallbacks: count(/fallback;desc="(\d+)"/),
    r2: count(/r2;dur=\d+;desc="(\d+) reads"/),
  };
}

before(async () => {
  const fixture = [1, 2].map((round) => otb("e4 e5 Nf3 Nc6", {
    White: "Ana, A", Black: "Bruno, B", Date: "2024.01.01", Round: String(round),
  })).join("");
  await buildDatabase([source(fixture)], { outDir: root, version: 2, workers: 1, bucketBits: 2, maxPly: 3, pageBytes: 128 });
  release = join(root, "v2");
});

afterEach(() => {
  globalThis.fetch = realFetch;
  resetOriginBreaker();
  r2Reads = 0;
});

after(() => {
  delete host.__CF_ENV;
  rmSync(root, { recursive: true, force: true });
});

test("a configured origin serves ranges and whole files instead of R2", async () => {
  bindings();
  const calls = stubOrigin(serveFile);
  const result = await lookup();
  assert.equal(r2Reads, 0);
  assert.equal(result.r2, 0);
  assert.equal(result.fallbacks, 0);
  assert.equal(result.origin, calls.length);
  assert.ok(calls.some(({ range }) => range) && calls.some(({ range }) => !range));
  for (const { url, init } of calls) {
    assert.match(url, /^https:\/\/xd-origin\.test\/xd-database\/v\d+\/[a-z.-]+$/);
    const headers = new Headers(init.headers);
    assert.equal(headers.get("CF-Access-Client-Id"), "client-id");
    assert.equal(headers.get("CF-Access-Client-Secret"), "client-secret");
    assert.equal(init.redirect, "manual");
  }
});

const failures: Record<string, Fake> = {
  "a wrong status": () => new Response("no", { status: 403 }),
  "a full body for a range": ({ url, range }) => new Response(fileBytes(url, range), { status: 200 }),
  "a short or empty body": ({ range }) => new Response(new Uint8Array(0), { status: range ? 206 : 200 }),
  "an HTML page": ({ range }) => new Response("<html>", { status: range ? 206 : 200, headers: { "Content-Type": "text/html" } }),
  "a network error": () => { throw new TypeError("fetch failed"); },
};

for (const [name, fake] of Object.entries(failures)) {
  test(`${name} from the origin falls back to R2`, async () => {
    bindings();
    const calls = stubOrigin(fake);
    const result = await lookup();
    assert.ok(calls.length > 0);
    assert.equal(result.origin, calls.length);
    const bad = name === "a full body for a range" ? calls.filter(({ range }) => range) : calls;
    assert.ok(bad.length > 0);
    assert.equal(result.fallbacks, bad.length);
    // Reads the breaker skipped go straight to R2 and are not fallbacks.
    assert.equal(result.r2, r2Reads);
    assert.ok(r2Reads >= bad.length);
  });
}

test("a slow origin is aborted at the range or whole-file timeout and R2 answers", async () => {
  bindings();
  const timeouts: number[] = [];
  const timeout = mock.method(AbortSignal, "timeout", (ms: number) => {
    timeouts.push(ms);
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("timed out", "TimeoutError")), 1);
    return controller.signal;
  });
  try {
    const calls = stubOrigin(({ init }) => new Promise((_resolve, reject) => {
      init.signal!.addEventListener("abort", () => reject(init.signal!.reason));
    }));
    const result = await lookup();
    assert.equal(result.fallbacks, calls.length);
    assert.ok(r2Reads > 0);
    assert.deepEqual(timeouts, calls.map(({ range }) => range ? RANGE_TIMEOUT_MS : FILE_TIMEOUT_MS));
  } finally {
    timeout.mock.restore();
  }
});

test("the breaker opens after three failures and a successful probe closes it", async () => {
  mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  try {
    let healthy = false;
    const calls = stubOrigin((call) => healthy ? serveFile(call) : new Response(null, { status: 502 }));
    // Each request gets a cold reader.
    const request = async () => {
      bindings();
      return lookup();
    };
    while (calls.length < 3) await request();
    assert.equal(calls.length, 3);

    const skipped = await request();
    assert.equal(calls.length, 3);
    assert.equal(skipped.origin, 0);
    assert.equal(skipped.fallbacks, 0);

    // A failed probe keeps it open.
    mock.timers.tick(BREAKER_OPEN_MS);
    await request();
    assert.equal(calls.length, 4);
    await request();
    assert.equal(calls.length, 4);

    mock.timers.tick(BREAKER_OPEN_MS);
    healthy = true;
    await request();
    r2Reads = 0;
    const closed = await request();
    assert.ok(closed.origin > 1);
    assert.equal(r2Reads, 0);

    // The success reset the count: one new failure does not open it again.
    healthy = false;
    const before = calls.length;
    await request();
    assert.ok(calls.length - before >= 3);
  } finally {
    mock.timers.reset();
  }
});

test("with any origin setting missing nothing changes", async () => {
  const calls = stubOrigin(serveFile);
  for (const missing of Object.keys(ORIGIN)) {
    bindings({ ...ORIGIN, [missing]: undefined });
    const result = await lookup();
    assert.doesNotMatch(result.timing, /origin|fallback/);
  }
  assert.equal(calls.length, 0);
  assert.ok(r2Reads > 0);
});

test("__xd_origin forces a side only with a valid staging key and is never cached", async () => {
  const stored = new Map<string, Response>();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "caches");
  // Only full responses are kept, so every request reads its ranges again.
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: { default: {
      match: async (key: string) => stored.get(key)?.clone(),
      put: async (key: string, response: Response) => { if (!key.includes("__range")) stored.set(key, response); },
    } },
  });
  const extra = { ...ORIGIN, XD_STAGING_KEY: "test-key" };
  const key = { "X-XD-Staging-Key": "test-key" };
  try {
    const calls = stubOrigin(serveFile);
    // Without a valid key the parameter does nothing: the origin is used and the response is public.
    for (const headers of [{}, { "X-XD-Staging-Key": "wrong" }] as Record<string, string>[]) {
      bindings(extra);
      stored.clear();
      const ignored = await lookup({ __xd_origin: "0" }, headers);
      assert.ok(ignored.origin > 0);
      assert.match(ignored.response.headers.get("Cache-Control") ?? "", /^public/);
    }

    // __xd_bench=3 selects the retained release and still supports forced reads.
    stored.clear();
    calls.length = 0;
    bindings(extra);
    const r2 = await lookup({ __xd_bench: "3", __xd_origin: "0" }, key);
    assert.equal(calls.length, 0);
    assert.equal(r2.origin, 0);
    assert.equal(r2.response.headers.get("X-XD-Database-Version"), "3");
    assert.ok(r2.r2 > 0);

    // Forced origin works with an open breaker.
    bindings(extra);
    stubOrigin(() => new Response(null, { status: 502 }));
    await lookup();
    stored.clear();
    const forcedCalls = stubOrigin(serveFile);
    bindings(extra);
    const forced = await lookup({ __xd_bench: "3", __xd_origin: "1" }, key);
    assert.ok(forced.origin > 0 && forced.origin === forcedCalls.length);

    // Even without __xd_bench the response is private and not stored.
    stored.clear();
    bindings(extra);
    const alone = await lookup({ __xd_origin: "0" }, key);
    assert.equal(alone.response.headers.get("Cache-Control"), "private, no-store");
    assert.match(alone.timing, /edge;desc=off/);
    assert.equal(stored.size, 0);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "caches", descriptor);
    else Reflect.deleteProperty(globalThis, "caches");
  }
});

test("forced benchmark reads skip the range cache for ranges", async () => {
  const stored = new Map<string, Response>();
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "caches");
  Object.defineProperty(globalThis, "caches", {
    configurable: true,
    value: { default: {
      match: async (key: string) => stored.get(key)?.clone(),
      put: async (key: string, response: Response) => { stored.set(key, response); },
    } },
  });
  const key = { "X-XD-Staging-Key": "test-key" };
  try {
    bindings({ ...ORIGIN, XD_STAGING_KEY: "test-key" });
    stubOrigin(serveFile);
    const first = await lookup({ __xd_bench: "3", __xd_origin: "1" }, key);
    const second = await lookup({ __xd_bench: "3", __xd_origin: "1" }, key);
    assert.ok(first.origin > 0);
    assert.ok(second.origin > 0, "ranged reads go to the forced side again");
    assert.equal([...stored.keys()].filter((k) => k.includes("__range") && !k.endsWith("/full")).length, 0);
  } finally {
    if (descriptor) Object.defineProperty(globalThis, "caches", descriptor);
    else Reflect.deleteProperty(globalThis, "caches");
  }
});

test("the origin is used only from South American PoPs", async () => {
  const calls = stubOrigin(serveFile);
  const fromContinent = async (continent: string) => {
    bindings();
    const params = new URLSearchParams({ fen: new Chess().fen() });
    const request = new Request(`https://app.test/api/xd-database/tree?${params}`, {
      headers: { "cf-connecting-ip": `192.0.2.${++client}` },
    });
    Object.defineProperty(request, "cf", { value: { continent } });
    const response = await tree(request);
    assert.equal(response.status, 200);
    return response.headers.get("Server-Timing") ?? "";
  };
  const europe = await fromContinent("EU");
  assert.match(europe, /origin;dur=\d+;desc="0 reads"/);
  assert.equal(calls.length, 0);
  const brazil = await fromContinent("SA");
  assert.match(brazil, /origin;dur=\d+;desc="[1-9]\d* reads"/);
  assert.ok(calls.length > 0);
});
