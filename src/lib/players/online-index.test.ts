import test, { mock } from "node:test";
import assert from "node:assert/strict";
import { runWithExecutionContext } from "vinext/shims/request-context";

type RpcCall = { fn: string; args: Record<string, unknown> };

const state = {
  supabaseConfigured: true,
  serviceConfigured: true,
  rpcCalls: [] as RpcCall[],
  serviceRpcCalls: [] as RpcCall[],
  publicRpcCalls: [] as RpcCall[],
  searchResult: { data: [] as unknown[] | null, error: null as unknown },
  renameResult: { data: [] as unknown[] | null, error: null as unknown },
  queueResult: { data: 0 as number | null, error: null as unknown },
  throwOnRpc: false,
};

function makeFakeClient(log: RpcCall[]) {
  return {
    rpc: async (fn: string, args: Record<string, unknown>) => {
      log.push({ fn, args });
      if (state.throwOnRpc) {
        throw new Error("supabase rpc exploded");
      }
      if (fn === "search_online_players") {
        return state.searchResult;
      }
      if (fn === "resolve_online_player_rename") {
        return state.renameResult;
      }
      if (fn === "queue_online_players") {
        return state.queueResult;
      }
      return { data: null, error: new Error(`unexpected rpc ${fn}`) };
    },
  };
}

function fakeClient() {
  return makeFakeClient(state.rpcCalls);
}

mock.module("@/src/lib/supabase/server.ts", {
  namedExports: {
    createServerSupabase: async () => (state.supabaseConfigured ? fakeClient() : null),
    createPublicServerSupabase: () => (state.supabaseConfigured ? makeFakeClient(state.publicRpcCalls) : null),
  },
});

mock.module("@/src/lib/supabase/admin.ts", {
  namedExports: {
    createServiceSupabase: () => (state.serviceConfigured ? makeFakeClient(state.serviceRpcCalls) : null),
  },
});

const {
  deferBackgroundWork,
  extractOpponentUsernames,
  hitFromIndexRow,
  hitFromRenameRow,
  queueOnlinePlayers,
  resolveOnlinePlayerRename,
  searchOnlineIndex,
} = await import("@/src/lib/players/online-index.ts");

function resetState() {
  state.supabaseConfigured = true;
  state.serviceConfigured = true;
  state.rpcCalls = [];
  state.serviceRpcCalls = [];
  state.publicRpcCalls = [];
  state.searchResult = { data: [], error: null };
  state.renameResult = { data: [], error: null };
  state.queueResult = { data: 0, error: null };
  state.throwOnRpc = false;
}

test("hitFromIndexRow maps Chess.com titled and untitled rows", () => {
  const titled = hitFromIndexRow({
    source: "chesscom",
    username: "marreta84",
    display_username: "marreta84",
    name: "Eduardo Marra",
    title: "FM",
  });
  assert.deepEqual(titled, {
    id: "chesscom:marreta84",
    source: "chesscom",
    username: "marreta84",
    displayName: "FM Eduardo Marra",
    subtitle: "Chess.com · marreta84",
    title: "FM",
  });

  const untitled = hitFromIndexRow({
    source: "chesscom",
    username: "e_marra",
    display_username: "E_Marra",
    name: null,
    title: null,
  });
  assert.deepEqual(untitled, {
    id: "chesscom:e_marra",
    source: "chesscom",
    username: "e_marra",
    displayName: "E_Marra",
    subtitle: "Chess.com · E_Marra",
    title: undefined,
  });

  const linkedWithRating = hitFromIndexRow({
    source: "chesscom",
    username: "e_marra",
    display_username: "E_Marra",
    name: "Eduardo Marra",
    title: "FM",
    fide_id: 2106990,
    rating_standard: 2166,
  });
  assert.deepEqual(linkedWithRating, {
    id: "chesscom:e_marra",
    source: "chesscom",
    username: "e_marra",
    displayName: "FM Eduardo Marra",
    subtitle: "Chess.com · E_Marra · FIDE 2166",
    title: "FM",
  });

  const linkedWithoutRating = hitFromIndexRow({
    source: "chesscom",
    username: "grellmann",
    display_username: "grellmann",
    name: "Fabricio Stadler Grellmann",
    title: "NM",
    fide_id: 2119480,
    rating_standard: null,
  });
  assert.equal(linkedWithoutRating?.subtitle, "Chess.com · grellmann");
});

test("hitFromIndexRow maps Lichess rows and falls back to display_username when name has no Latin letters", () => {
  const lichess = hitFromIndexRow({
    source: "lichess",
    username: "plogrinder",
    display_username: "PloGrinder",
    name: "EDUARDO MARRA",
    title: "FM",
  });
  assert.deepEqual(lichess, {
    id: "lichess:plogrinder",
    source: "lichess",
    username: "plogrinder",
    displayName: "FM EDUARDO MARRA",
    subtitle: "Lichess · PloGrinder",
    title: "FM",
  });

  const nonLatin = hitFromIndexRow({
    source: "lichess",
    username: "edumarra",
    display_username: "Edumarra",
    name: "12345",
    title: null,
  });
  assert.equal(nonLatin?.displayName, "Edumarra");
});

test("hitFromIndexRow returns null for unknown source", () => {
  assert.equal(
    hitFromIndexRow({
      source: "fide",
      username: "someone",
      display_username: "someone",
      name: null,
      title: null,
    }),
    null,
  );
});

test("hitFromRenameRow appends old_username note to subtitle", () => {
  const hit = hitFromRenameRow({
    source: "chesscom",
    username: "e_marra",
    display_username: "E_Marra",
    name: null,
    title: null,
    old_username: "slowdgehammer",
  });
  assert.deepEqual(hit, {
    id: "chesscom:e_marra",
    source: "chesscom",
    username: "e_marra",
    displayName: "E_Marra",
    subtitle: "Chess.com · E_Marra",
    title: undefined,
    formerUsername: "slowdgehammer",
  });
});

test("searchOnlineIndex calls search_online_players RPC and maps rows", async () => {
  resetState();
  state.searchResult = {
    data: [
      {
        source: "chesscom",
        username: "marreta84",
        display_username: "marreta84",
        name: "Eduardo Marra",
        title: "FM",
      },
      {
        source: "lichess",
        username: "plogrinder",
        display_username: "PloGrinder",
        name: "EDUARDO MARRA",
        title: "FM",
      },
    ],
    error: null,
  };
  const hits = await searchOnlineIndex("  marra, eduardo  ");
  assert.deepEqual(state.rpcCalls, [
    { fn: "search_online_players", args: { q: "marra, eduardo", max_rows: 20 } },
  ]);
  assert.deepEqual(
    hits.map((h) => h.id),
    ["chesscom:marreta84", "lichess:plogrinder"],
  );
});

test("searchOnlineIndex returns [] when Supabase is unconfigured or errors", async () => {
  resetState();
  state.supabaseConfigured = false;
  assert.deepEqual(await searchOnlineIndex("marra"), []);
  assert.equal(state.rpcCalls.length, 0);

  resetState();
  state.searchResult = { data: null, error: { message: "db error" } };
  assert.deepEqual(await searchOnlineIndex("marra"), []);

  resetState();
  state.throwOnRpc = true;
  assert.deepEqual(await searchOnlineIndex("marra"), []);
});

test("resolveOnlinePlayerRename calls RPC only for exact username queries", async () => {
  resetState();
  state.renameResult = {
    data: [
      {
        source: "chesscom",
        username: "e_marra",
        display_username: "E_Marra",
        name: null,
        title: null,
        old_username: "slowdgehammer",
      },
    ],
    error: null,
  };
  const hit = await resolveOnlinePlayerRename("slowdgehammer");
  assert.deepEqual(state.rpcCalls, [
    {
      fn: "resolve_online_player_rename",
      args: { p_source: "chesscom", p_username: "slowdgehammer" },
    },
  ]);
  assert.equal(hit?.subtitle, "Chess.com · E_Marra");
  assert.equal(hit?.formerUsername, "slowdgehammer");

  resetState();
  assert.equal(await resolveOnlinePlayerRename("marra, eduardo"), null);
  assert.equal(await resolveOnlinePlayerRename("a"), null);
  assert.equal(state.rpcCalls.length, 0);
});

test("resolveOnlinePlayerRename swallows errors", async () => {
  resetState();
  state.throwOnRpc = true;
  assert.equal(await resolveOnlinePlayerRename("slowdgehammer"), null);

  resetState();
  state.renameResult = { data: null, error: { message: "boom" } };
  assert.equal(await resolveOnlinePlayerRename("slowdgehammer"), null);
});

test("queueOnlinePlayers normalizes, dedupes, filters invalid names, and caps at 50", async () => {
  resetState();
  state.queueResult = { data: 50, error: null };
  const many = [
    "Hikaru",
    "hikaru",
    " bad name ",
    "x",
    ...Array.from({ length: 60 }, (_, i) => `Player_${i}`),
  ];
  const count = await queueOnlinePlayers("chesscom", many, "opponent");
  assert.equal(count, 50);
  assert.equal(state.serviceRpcCalls.length, 1);
  assert.equal(state.serviceRpcCalls[0].fn, "queue_online_players");
  assert.equal(state.publicRpcCalls.length, 0);
  assert.equal(state.rpcCalls.length, 0);
  const args = state.serviceRpcCalls[0].args as { p_source: string; p_usernames: string[]; p_reason: string };
  assert.equal(args.p_source, "chesscom");
  assert.equal(args.p_reason, "opponent");
  assert.equal(args.p_usernames.length, 50);
  assert.equal(args.p_usernames[0], "hikaru");
  assert.equal(args.p_usernames[1], "player_0");
  assert.equal(args.p_usernames[49], "player_48");
});

test("queueOnlinePlayers returns 0 and makes no RPC call when the service client is unavailable", async () => {
  resetState();
  state.serviceConfigured = false;
  state.queueResult = { data: 1, error: null };
  assert.equal(await queueOnlinePlayers("lichess", ["hikaru"], "search"), 0);
  assert.deepEqual(state.serviceRpcCalls, []);
  assert.deepEqual(state.publicRpcCalls, []);
  assert.deepEqual(state.rpcCalls, []);
});

test("queueOnlinePlayers skips non-online sources, empty lists, and swallows errors", async () => {
  resetState();
  assert.equal(await queueOnlinePlayers("studio", ["hikaru"], "games"), 0);
  assert.equal(await queueOnlinePlayers("xadrez-digital", ["hikaru"], "games"), 0);
  assert.equal(await queueOnlinePlayers("lichess", ["bad name!", "a"], "search"), 0);
  assert.equal(state.serviceRpcCalls.length, 0);
  assert.equal(state.rpcCalls.length, 0);

  state.serviceConfigured = false;
  assert.equal(await queueOnlinePlayers("lichess", ["hikaru"], "search"), 0);
  assert.equal(state.publicRpcCalls.length, 0);

  resetState();
  state.queueResult = { data: null, error: { message: "rpc error" } };
  assert.equal(await queueOnlinePlayers("lichess", ["hikaru"], "search"), 0);

  resetState();
  state.throwOnRpc = true;
  assert.equal(await queueOnlinePlayers("lichess", ["hikaru"], "search"), 0);
});

test("extractOpponentUsernames dedupes, excludes player, validates usernames, and caps at 50", () => {
  const games = [
    { whiteName: "Hikaru", blackName: "MagnusCarlsen" },
    { whiteName: "magnuscarlsen", blackName: "hikaru" },
    { whiteName: "hikaru", blackName: "hikaru" },
    { whiteName: "hikaru", blackName: "Invalid Name!" },
    { whiteName: "hikaru", blackName: "a" },
    ...Array.from({ length: 60 }, (_, i) => ({
      whiteName: "HIKARU",
      blackName: `Opp_${i}`,
    })),
  ];
  const opponents = extractOpponentUsernames(games, "hikaru");
  assert.equal(opponents.length, 50);
  assert.equal(opponents[0], "magnuscarlsen");
  assert.equal(opponents[1], "opp_0");
  assert.equal(opponents[49], "opp_48");
  assert.ok(!opponents.includes("hikaru"));
});

test("deferBackgroundWork schedules via waitUntil when execution context is present", async () => {
  const pending: Promise<unknown>[] = [];
  let finished = false;
  await runWithExecutionContext(
    {
      waitUntil: (promise: Promise<unknown>) => {
        pending.push(promise);
      },
    } as never,
    async () => {
      await deferBackgroundWork(async () => {
        await Promise.resolve();
        finished = true;
      });
      assert.equal(pending.length, 1);
      assert.equal(finished, false);
    },
  );
  await Promise.all(pending);
  assert.equal(finished, true);
});

test("deferBackgroundWork swallows rejections", async () => {
  await deferBackgroundWork(async () => {
    throw new Error("background boom");
  });
});
