import assert from "node:assert/strict";
import { test } from "node:test";
import { fetchTablebase, TABLEBASE_OUTCOMES, tablebaseOutcome } from "./lichess";

const signal = new AbortController().signal;
const fen = (file: number, counters = "0 1") => {
  const pawnRank = [file || "", "P", 7 - file || ""].join("");
  return `4k3/8/8/8/8/8/${pawnRank}/4K3 w - - ${counters}`;
};
const move = { uci: "a2a3", san: "a3", category: "loss", dtz: -12, dtm: null };
const payload = { category: "win", dtz: 13, dtm: null, moves: [move] };

test("maps success, keeps move order and reuses results across move counters", async (t) => {
  const fetch = t.mock.method(globalThis, "fetch", async (url: string) => {
    assert.equal(new URL(url).searchParams.get("fen"), fen(0));
    return Response.json(payload);
  });
  const result = await fetchTablebase(fen(0), signal);
  assert.deepEqual(result, { ...payload, available: true, bestMove: move });
  assert.equal(await fetchTablebase(fen(0, "42 90"), signal), result);
  assert.equal(fetch.mock.callCount(), 1);
});

test("maps all eight categories, including 50-move draws and opponent results", async (t) => {
  const categories = [
    ["win", "Win", "Loss", "Vitória", "Derrota"],
    ["loss", "Loss", "Win", "Derrota", "Vitória"],
    ["draw", "Draw", "Draw", "Empate", "Empate"],
    ["cursed-win", "Draw", "Draw", "Empate", "Empate"],
    ["blessed-loss", "Draw", "Draw", "Empate", "Empate"],
    ["maybe-win", "Possible win", "Possible loss", "Vitória possível", "Derrota possível"],
    ["maybe-loss", "Possible loss", "Possible win", "Derrota possível", "Vitória possível"],
    ["unknown", "Unknown", "Unknown", "Desconhecido", "Desconhecido"],
  ] as const;
  let index = 0;
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ ...payload, category: categories[index][0], moves: [] }),
  );
  for (const [category, label, moveLabel, ptLabel, ptMoveLabel] of categories) {
    const kingRank = [index || "", "K", 7 - index || ""].join("");
    const result = await fetchTablebase(`4k3/8/8/8/8/8/PP6/${kingRank} w - - 0 1`, signal);
    assert.deepEqual(result, { available: true, category, dtz: 13, dtm: null, moves: [], bestMove: null });
    // SIG-1752: outcomes store string keys; both locales resolve at display time.
    assert.equal(tablebaseOutcome("en", category).label, label);
    assert.equal(tablebaseOutcome("en", category).moveLabel, moveLabel);
    assert.equal(tablebaseOutcome("pt-br", category).label, ptLabel);
    assert.equal(tablebaseOutcome("pt-br", category).moveLabel, ptMoveLabel);
    index++;
  }
});

test("SIG-1752: 50-move-rule titles localize in both locales", () => {
  assert.deepEqual(tablebaseOutcome("en", "cursed-win"), {
    label: "Draw",
    moveLabel: "Draw",
    title: "A win without the 50-move rule.",
  });
  assert.equal(tablebaseOutcome("pt-br", "cursed-win").title, "Uma vitória sem a regra dos 50 lances.");
  assert.equal(tablebaseOutcome("en", "blessed-loss").title, "A loss without the 50-move rule.");
  assert.equal(tablebaseOutcome("pt-br", "blessed-loss").title, "Uma derrota sem a regra dos 50 lances.");
  assert.equal(tablebaseOutcome("pt-br", "win").title, undefined);
  assert.ok(TABLEBASE_OUTCOMES.win.label.startsWith("tablebase."), "outcomes store studio-panel keys");
});

test("passes a five-second timeout signal through to fetch", async (t) => {
  const timeout = new AbortController();
  const timer = t.mock.method(AbortSignal, "timeout", () => timeout.signal);
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    const requestSignal = init.signal!;
    timeout.abort(new DOMException("Timed out", "TimeoutError"));
    requestSignal.throwIfAborted();
    throw new Error("Expected abort");
  });
  assert.deepEqual(await fetchTablebase(fen(1), signal), { available: false, reason: "timeout" });
  assert.deepEqual(timer.mock.calls[0].arguments, [5000]);
});

for (const [reason, response] of [
  ["network", () => { throw new TypeError("offline"); }],
  ["http-400", () => new Response("illegal", { status: 400 })],
  ["http-503", () => new Response("", { status: 503 })],
  ["invalid-response", () => new Response("{")],
  ["invalid-response", () => Response.json({ ...payload, moves: [{}] })],
] as const) {
  test(`returns unavailable for ${reason}`, async (t) => {
    t.mock.method(globalThis, "fetch", async () => response());
    assert.deepEqual(await fetchTablebase(fen(1), signal), { available: false, reason });
  });
}

test("429 pauses new requests for 60 seconds and still serves cached positions", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 429 }));
  const rateLimited = { available: false, reason: "rate-limited" };
  assert.deepEqual(await fetchTablebase(fen(2), signal), rateLimited);
  assert.equal((await fetchTablebase(fen(0), signal)).available, true);
  now += 59_999;
  assert.deepEqual(await fetchTablebase(fen(3), signal), rateLimited);
  assert.equal(fetch.mock.callCount(), 1);
  now++;
  assert.deepEqual(await fetchTablebase(fen(3), signal), rateLimited);
  assert.equal(fetch.mock.callCount(), 2);
});

test("429 falls back to an entry cached by a concurrent request", async (t) => {
  t.mock.method(Date, "now", () => Date.UTC(2100, 0, 1));
  let limit!: (response: Response) => void;
  const pending = new Promise<Response>((resolve) => { limit = resolve; });
  const fetch = t.mock.method(globalThis, "fetch", async () => Response.json(payload));
  fetch.mock.mockImplementationOnce(() => pending);
  const first = fetchTablebase(fen(4), signal);
  const cached = await fetchTablebase(fen(4), signal);
  limit(new Response(null, { status: 429 }));
  assert.equal(await first, cached);
});
