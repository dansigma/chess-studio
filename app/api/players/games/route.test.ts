// Tests for the players/games API route: source/username validation,
// upstream pass-through with cache headers, error mapping, and rate limiting
// (see `.artifacts/plans/issue-932.md` Phase 3).
import test from "node:test";
import assert from "node:assert/strict";
import {
  makeGetRequest,
  mockPlayersServer,
  mockSupabaseModules,
  nextTestIp,
  type FakeSupabaseState,
} from "@/src/test-utils/route-test.ts";

const stubs: {
  loadPlayerGames?: (
    source: string,
    username: string,
    displayName?: string,
    subtitle?: string,
  ) => Promise<unknown>;
} = {};
mockPlayersServer(stubs);

const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
let throwOnQueueRpc = false;
const fakeClient = {
  rpc: async (fn: string, args: Record<string, unknown>) => {
    rpcCalls.push({ fn, args });
    if (throwOnQueueRpc) {
      throw new Error("queue rpc exploded");
    }
    return { data: 1, error: null };
  },
};
const supabaseState: FakeSupabaseState = { server: fakeClient, public: fakeClient, service: fakeClient };
mockSupabaseModules(supabaseState);

const { GET } = await import("./route.ts");

const BASE = "http://app.test/api/players/games";

async function get(query: string, ip = nextTestIp()) {
  const res = await GET(makeGetRequest(`${BASE}${query}`, ip));
  const body = (await res.json()) as unknown;
  return { res, body };
}

test("invalid source returns 400", async () => {
  stubs.loadPlayerGames = async () => {
    throw new Error("must not call upstream for invalid sources");
  };
  const { res, body } = await get("?source=nope&username=hikaru");
  assert.equal(res.status, 400);
  assert.deepEqual(body, { error: "source and a valid username are required" });
});

test("missing username returns 400", async () => {
  const { res } = await get("?source=lichess");
  assert.equal(res.status, 400);
});

test("bad username returns 400", async () => {
  const { res } = await get("?source=lichess&username=bad%20name!!");
  assert.equal(res.status, 400);
});

test("valid request passes through games with a private cache header", async () => {
  const payload = { games: [{ id: "g1" }], player: { username: "hikaru" } };
  const seen: Array<{ source: string; username: string; display?: string; subtitle?: string }> = [];
  stubs.loadPlayerGames = async (source, username, displayName, subtitle) => {
    seen.push({ source, username, display: displayName, subtitle });
    return payload;
  };
  const { res, body } = await get(
    "?source=lichess&username=hikaru&displayName=Hikaru&subtitle=GM",
  );
  assert.equal(res.status, 200);
  assert.deepEqual(body, payload);
  assert.deepEqual(seen, [
    { source: "lichess", username: "hikaru", display: "Hikaru", subtitle: "GM" },
  ]);
  assert.equal(res.headers.get("Cache-Control"), "private, max-age=60");
});

test("studio source accepts display-style names", async () => {
  stubs.loadPlayerGames = async () => ({ games: [] });
  const { res } = await get("?source=studio&username=Club%20Night%20Player");
  assert.equal(res.status, 200);
});

test("over-long displayName returns 400 without calling upstream", async () => {
  stubs.loadPlayerGames = async () => {
    throw new Error("must not call upstream for over-long display fields");
  };
  const { res, body } = await get(`?source=lichess&username=hikaru&displayName=${"a".repeat(81)}`);
  assert.equal(res.status, 400);
  assert.deepEqual(body, {
    error: "displayName must be at most 80 characters and subtitle at most 120",
  });
});

test("over-long subtitle returns 400 without calling upstream", async () => {
  stubs.loadPlayerGames = async () => {
    throw new Error("must not call upstream for over-long display fields");
  };
  const { res, body } = await get(`?source=lichess&username=hikaru&subtitle=${"a".repeat(121)}`);
  assert.equal(res.status, 400);
  assert.deepEqual(body, {
    error: "displayName must be at most 80 characters and subtitle at most 120",
  });
});

test("boundary-length display fields still pass through", async () => {
  const payload = { games: [], player: { username: "hikaru" } };
  stubs.loadPlayerGames = async () => payload;
  const { res, body } = await get(
    `?source=lichess&username=hikaru&displayName=${"a".repeat(80)}&subtitle=${"b".repeat(120)}`,
  );
  assert.equal(res.status, 200);
  assert.deepEqual(body, payload);
});

test("upstream failure returns 502", async () => {
  stubs.loadPlayerGames = async () => {
    throw new Error("upstream down");
  };
  const { res, body } = await get("?source=lichess&username=hikaru");
  assert.equal(res.status, 502);
  assert.deepEqual(body, { error: "Could not load games" });
});

test("rate-limits after 30 requests from one IP", async () => {
  stubs.loadPlayerGames = async () => ({ games: [] });
  const ip = nextTestIp();
  let last = 0;
  for (let i = 0; i < 31; i += 1) {
    const { res } = await get("?source=lichess&username=hikaru", ip);
    last = res.status;
  }
  assert.equal(last, 429);
});

test("queues player and up to 50 distinct valid opponents for chesscom/lichess", async () => {
  rpcCalls.length = 0;
  throwOnQueueRpc = false;
  const games = [
    { id: "g1", whiteName: "Hikaru", blackName: "MagnusCarlsen" },
    { id: "g2", whiteName: "magnuscarlsen", blackName: "hikaru" },
    { id: "g3", whiteName: "hikaru", blackName: "hikaru" },
    { id: "g4", whiteName: "hikaru", blackName: "Bad Name!" },
    ...Array.from({ length: 55 }, (_, i) => ({
      id: `extra-${i}`,
      whiteName: "HIKARU",
      blackName: `Opp_${i}`,
    })),
  ];
  stubs.loadPlayerGames = async () => ({
    player: { id: "chesscom:hikaru", source: "chesscom", username: "Hikaru", displayName: "Hikaru", subtitle: "Chess.com" },
    games,
    truncated: false,
  });

  const { res } = await get("?source=chesscom&username=Hikaru");
  assert.equal(res.status, 200);
  assert.equal(rpcCalls.length, 2);
  assert.deepEqual(rpcCalls[0], {
    fn: "queue_online_players",
    args: { p_source: "chesscom", p_usernames: ["hikaru"], p_reason: "games" },
  });
  assert.equal(rpcCalls[1].fn, "queue_online_players");
  const oppArgs = rpcCalls[1].args as { p_source: string; p_usernames: string[]; p_reason: string };
  assert.equal(oppArgs.p_source, "chesscom");
  assert.equal(oppArgs.p_reason, "opponent");
  assert.equal(oppArgs.p_usernames.length, 50);
  assert.equal(oppArgs.p_usernames[0], "magnuscarlsen");
  assert.equal(oppArgs.p_usernames[49], "opp_48");
  assert.ok(!oppArgs.p_usernames.includes("hikaru"));
});

test("studio source never queues player or opponents", async () => {
  rpcCalls.length = 0;
  stubs.loadPlayerGames = async () => ({
    player: { id: "studio:club", source: "studio", username: "Club Player", displayName: "Club Player", subtitle: "Studio" },
    games: [{ id: "s1", whiteName: "Club Player", blackName: "opponent1" }],
    truncated: false,
  });

  const { res } = await get("?source=studio&username=Club%20Player");
  assert.equal(res.status, 200);
  assert.equal(rpcCalls.length, 0);
});

test("throwing queue RPC still returns games unchanged", async () => {
  rpcCalls.length = 0;
  throwOnQueueRpc = true;
  const payload = {
    player: { id: "lichess:hikaru", source: "lichess", username: "hikaru", displayName: "hikaru", subtitle: "Lichess" },
    games: [{ id: "g1", whiteName: "hikaru", blackName: "firouzja2003" }],
    truncated: false,
  };
  stubs.loadPlayerGames = async () => payload;

  try {
    const { res, body } = await get("?source=lichess&username=hikaru");
    assert.equal(res.status, 200);
    assert.deepEqual(body, payload);
    assert.equal(rpcCalls.length, 2);
  } finally {
    throwOnQueueRpc = false;
  }
});
