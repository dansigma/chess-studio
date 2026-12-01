import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import type { PlayerReport } from "@/src/lib/player-reports";
import type { CreatePlayerReport } from "@/src/studio/library/player-reports-store";

function remoteRow(report: PlayerReport) {
  return {
    id: report.id,
    name: report.name,
    accounts: report.accounts,
    my_color: report.myColor,
    filters: report.filters,
    game_limit: report.gameLimit,
    created_at: new Date(report.createdAt).toISOString(),
    updated_at: new Date(report.updatedAt).toISOString(),
  };
}

let listRemote = async (): Promise<ReturnType<typeof remoteRow>[]> => [];
const upsert = mock.fn<(row: Record<string, unknown>, options: { onConflict: string }) => Promise<void>>(async () => {});
const remove = mock.fn<(owner: string, id: string) => Promise<void>>(async () => {});

mock.module("@/src/lib/supabase/client.ts", {
  namedExports: {
    createBrowserSupabase: () => ({
      from(table: string) {
        assert.equal(table, "player_reports");
        return {
          upsert,
          select: () => ({
            eq: (column: string, owner: string) => {
              assert.equal(column, "user_id");
              assert.equal(owner, "signed-in-user");
              return { order: async () => ({ data: await listRemote(), error: null }) };
            },
          }),
          delete: () => ({
            eq: (ownerColumn: string, owner: string) => ({
              eq: (idColumn: string, id: string) => {
                assert.equal(ownerColumn, "user_id");
                assert.equal(idColumn, "id");
                return remove(owner, id);
              },
            }),
          }),
        };
      },
    }),
  },
});

const { defaultReportName, loadLocalReports, readPlayerReport, saveLocalReports } = await import("@/src/lib/player-reports");
const { usePlayerReportsStore } = await import("@/src/studio/library/player-reports-store");
const store = usePlayerReportsStore.getState;

const input: CreatePlayerReport = {
  accounts: [
    { id: "lichess:player", source: "lichess", username: "player", displayName: "Player", subtitle: "", title: "GM" },
    { id: "chesscom:player", source: "chesscom", username: "player", displayName: "Player", subtitle: "" },
    { id: "xd:player", source: "xadrez-digital", username: "Player", displayName: "Player", subtitle: "Base XD" },
    { id: "studio:player", source: "studio", username: "Player", displayName: "Player", subtitle: "", inDatabases: true },
  ],
  myColor: "white",
  filters: { preset: "m6", timeClass: "blitz", color: "black" },
  gameLimit: 100,
  locale: "pt-br",
};

const USER = "signed-in-user";
let storage: Map<string, string>;
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
beforeEach(async () => {
  storage = new Map();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: { localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage), removeItem: storage.delete.bind(storage) } },
  });
  listRemote = async () => [];
  upsert.mock.resetCalls();
  remove.mock.resetCalls();
  await store().hydrate(USER);
});

afterEach(() => {
  if (originalWindow) {
    Object.defineProperty(globalThis, "window", originalWindow);
  } else {
    Reflect.deleteProperty(globalThis, "window");
  }
});

test("names the opponent's colour in each locale", () => {
  const [player] = input.accounts;
  assert.equal(defaultReportName(player, "black", "pt-br"), "Player — de Brancas");
  assert.equal(defaultReportName(player, "white", "pt-br"), "Player — de Pretas");
  assert.equal(defaultReportName(player, "black", "en"), "Player — as White");
  assert.equal(defaultReportName(player, "white", "en"), "Player — as Black");
});

test("validates stored reports and keeps all supported account sources", () => {
  const report = store().create(input);
  assert.ok(report);
  assert.deepEqual(readPlayerReport({ ...report, games: [{ pgn: "1. e4" }] }), report);
  assert.deepEqual(report.accounts, input.accounts);
  const invalid = [
    { id: "non-uuid" },
    { name: "" },
    { accounts: [] },
    { accounts: [{ ...input.accounts[0], source: "other" }] },
    { myColor: "all" },
    { filters: { ...input.filters, preset: "m99" } },
    { filters: { ...input.filters, timeClass: 3 } },
    { filters: { ...input.filters, color: "blue" } },
    { gameLimit: -1 },
    { gameLimit: 1.5 },
    { updatedAt: NaN },
    { updatedAt: report.createdAt - 1 },
  ];
  for (const patch of invalid) {
    assert.equal(readPlayerReport({ ...report, ...patch }), null);
  }
  saveLocalReports([report], USER);
  const key = [...storage.keys()].find((item) => !item.endsWith(":owner"))!;
  storage.set(key, JSON.stringify([null, { ...report, id: "bad" }, report, report]));
  assert.deepEqual(loadLocalReports(USER), [report]);
  storage.set(key, "{");
  assert.deepEqual(loadLocalReports(USER), []);
});

test("guests have no reports and cannot create them", async () => {
  await store().hydrate(null);
  assert.deepEqual(store().reports, []);
  assert.equal(store().create(input), null);
  assert.equal(upsert.mock.callCount(), 0);
});

test("creates, renames, updates, touches and deletes reports, syncing each change", async () => {
  const first = store().create(input);
  const second = store().create({ ...input, name: "Second" });
  assert.ok(first && second);
  assert.equal(first.name, "Player — de Pretas");

  store().rename(first.id, "  Repertoire prep  ");
  store().rename(first.id, " ");
  store().update(first.id, { gameLimit: 200 });
  store().touch(second.id);
  store().touch(first.id);
  const [updated, touched] = store().reports;
  assert.equal(updated.id, first.id);
  assert.equal(updated.name, "Repertoire prep");
  assert.equal(updated.gameLimit, 200);
  assert.equal(updated.createdAt, first.createdAt);
  assert.ok(updated.updatedAt > first.updatedAt);
  assert.ok(touched.updatedAt > second.updatedAt);
  assert.deepEqual(loadLocalReports(USER), [updated, touched]);

  store().delete(first.id);
  assert.deepEqual(store().reports, [touched]);
  await store().hydrate(USER); // flushes the remote queue
  assert.ok(upsert.mock.callCount() >= 2);
  assert.deepEqual(remove.mock.calls.at(-1)?.arguments, [USER, first.id]);
  assert.deepEqual(upsert.mock.calls.at(-1)?.arguments, [
    { ...remoteRow(updated), user_id: USER },
    { onConflict: "user_id,id" },
  ]);
});

test("the account list replaces the cached copy on sign-in", async () => {
  const cachedOnly = store().create({ ...input, name: "Deleted on another device" });
  assert.ok(cachedOnly);
  const remote = { ...cachedOnly, id: crypto.randomUUID(), name: "Remote", updatedAt: cachedOnly.updatedAt + 1 };
  listRemote = async () => [remoteRow(remote), remoteRow({ ...remote, gameLimit: 0 })];
  await store().hydrate(USER);
  assert.deepEqual(store().reports, [remote]);
  assert.deepEqual(loadLocalReports(USER), [remote]);
});

test("a remote list in flight does not restore a report deleted meanwhile", async () => {
  const report = store().create(input);
  assert.ok(report);
  const remoteOnly = { ...report, id: crypto.randomUUID(), name: "Remote only" };
  const remote = Promise.withResolvers<ReturnType<typeof remoteRow>[]>();
  const started = Promise.withResolvers<void>();
  listRemote = () => {
    started.resolve();
    return remote.promise;
  };

  const hydration = store().hydrate(USER);
  await started.promise;
  store().delete(report.id);
  remote.resolve([remoteRow(report), remoteRow(remoteOnly)]);
  await hydration;
  assert.deepEqual(store().reports.map((item) => item.id), [remoteOnly.id]);
});

test("a cached copy belongs to one account", async () => {
  const report = store().create(input)!;
  assert.deepEqual(loadLocalReports(USER), [report]);
  assert.deepEqual(loadLocalReports("someone-else"), []);
  await store().hydrate("someone-else");
  assert.deepEqual(store().reports, []);
});

test("a failed account read keeps the cached list", async () => {
  const report = store().create(input);
  assert.ok(report);
  listRemote = async () => { throw new Error("offline"); };
  await store().hydrate(USER);
  assert.deepEqual(store().reports, [report]);
  assert.deepEqual(loadLocalReports(USER), [report]);
});
