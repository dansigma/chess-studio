import test, { mock } from "node:test";
import assert from "node:assert/strict";

type RpcCall = { fn: string; args: Record<string, unknown> };

const state = {
  supabaseConfigured: true,
  rpcCalls: [] as RpcCall[],
  searchResult: { data: [] as unknown[] | null, error: null as unknown },
  renameResult: { data: [] as unknown[] | null, error: null as unknown },
  throwOnRpc: false,
};

mock.module("@/src/lib/supabase/server.ts", {
  namedExports: {
    createServerSupabase: async () => {
      if (!state.supabaseConfigured) {
        return null;
      }
      return {
        rpc: async (fn: string, args: Record<string, unknown>) => {
          state.rpcCalls.push({ fn, args });
          if (state.throwOnRpc) {
            throw new Error("supabase rpc exploded");
          }
          if (fn === "search_online_players") {
            return state.searchResult;
          }
          if (fn === "resolve_online_player_rename") {
            return state.renameResult;
          }
          return { data: null, error: new Error(`unexpected rpc ${fn}`) };
        },
      };
    },
  },
});

const { hitFromIndexRow, hitFromRenameRow, resolveOnlinePlayerRename, searchOnlineIndex } = await import(
  "@/src/lib/players/online-index.ts"
);

function resetState() {
  state.supabaseConfigured = true;
  state.rpcCalls = [];
  state.searchResult = { data: [], error: null };
  state.renameResult = { data: [], error: null };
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
