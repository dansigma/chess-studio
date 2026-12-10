import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import {
  decodeXmlEntities,
  importFideStream,
  parseFideImportArgs,
  parsePlayerXmlBlock,
} from "./fide-import.mjs";
import {
  FIDE_TO_ISO,
  buildFideWordIndex,
  extractNameWords,
  findCandidateFidePlayers,
  matchAccount,
  normalizeFideName,
} from "./fide-match.mjs";
import { parseMatchArgs, runMatchJob } from "./match-fide.mjs";
import { FIDE_TO_ISO as TS_FIDE_TO_ISO } from "@/src/lib/live/federation.ts";

const FIDE_FIXTURES = [
  { fide_id: 2106990, name: "Marra, Eduardo da Costa", federation: "BRA", title: "FM" },
  { fide_id: 2190702, name: "Capiberibe, Victor", federation: "BRA", title: null },
  { fide_id: 2114178, name: "Florianovitz, Lucas", federation: "BRA", title: null },
  { fide_id: 2167417, name: "Ikejiri, Lucas", federation: "BRA", title: null },
  { fide_id: 2108976, name: "Lapertosa, Gabriel", federation: "BRA", title: null },
  { fide_id: 2106841, name: "Marcolino, Mateus", federation: "BRA", title: null },
  { fide_id: 2112647, name: "Salama, Gabriel", federation: "BRA", title: null },
  { fide_id: 2104830, name: "Abreu, Joao", federation: "BRA", title: null },
  { fide_id: 2119480, name: "Grellmann, Fabricio Stadler", federation: "BRA", title: null },
  { fide_id: 2150001, name: "Lobo, Felipe Antonio", federation: "BRA", title: "FM" },
  { fide_id: 2150002, name: "Carvalho, Felipe Lobo C.", federation: "BRA", title: "FM" },
  { fide_id: 2150003, name: "Sant'ana, Ricardo", federation: "BRA", title: "IM" },
  { fide_id: 2000001, name: "Smith, John", federation: "USA", title: null },
];

test("FIDE_TO_ISO in fide-match.mjs matches src/lib/live/federation.ts", () => {
  assert.deepEqual(FIDE_TO_ISO, TS_FIDE_TO_ISO);
});

test("normalizeFideName unaccents, lowercases, and strips commas, apostrophes, and periods", () => {
  assert.equal(normalizeFideName("Sant'ana, Ricardo"), "santana ricardo");
  assert.equal(normalizeFideName("Carvalho, Felipe Lobo C."), "carvalho felipe lobo c");
  assert.equal(normalizeFideName("Márra, Éduardo"), "marra eduardo");
});

test("matchAccount links titled-auto unique fit with word subset", () => {
  const res = matchAccount(
    {
      source: "chesscom",
      username: "e_marra",
      name: "Eduardo Marra",
      title: "FM",
      country: "BR",
      status: "active",
    },
    FIDE_FIXTURES,
  );
  assert.equal(res.status, "matched");
  assert.equal(res.method, "titled-auto");
  assert.equal(res.match?.fide_id, 2106990);
});

test("matchAccount never links untitled accounts", () => {
  const res = matchAccount(
    {
      source: "chesscom",
      username: "edumarra",
      name: "Luis Eduardo Marra",
      title: null,
      country: "BR",
      status: "active",
    },
    FIDE_FIXTURES,
  );
  assert.equal(res.status, "ineligible");
  assert.equal(res.match, null);
});

test("matchAccount refuses ambiguous matches when two FIDE players fit equally", () => {
  const res = matchAccount(
    {
      source: "chesscom",
      username: "felipelobo",
      name: "Felipe Lobo",
      title: "FM",
      country: "BR",
      status: "active",
    },
    FIDE_FIXTURES,
  );
  assert.equal(res.status, "ambiguous");
  assert.equal(res.match, null);
  assert.equal(res.matches.length, 2);
});

test("matchAccount links Brazilian NMs without a FIDE title via national-auto", () => {
  const brNms = [
    { username: "capiberibe", name: "Victor Capiberibe", expectedId: 2190702 },
    { username: "florianovitz", name: "Lucas Florianovitz", expectedId: 2114178 },
    { username: "ikejiri", name: "Lucas Ikejiri", expectedId: 2167417 },
    { username: "lapertosa", name: "Gabriel Lapertosa", expectedId: 2108976 },
    { username: "marcolino", name: "Mateus Marcolino", expectedId: 2106841 },
    { username: "salama", name: "Gabriel Salama", expectedId: 2112647 },
    { username: "abreu", name: "Joao Abreu", expectedId: 2104830 },
    { username: "grellmann", name: "Fabricio Stadler Grellmann", expectedId: 2119480 },
  ];

  for (const item of brNms) {
    const res = matchAccount(
      {
        source: "chesscom",
        username: item.username,
        name: item.name,
        title: "NM",
        country: "BR",
        status: "active",
      },
      FIDE_FIXTURES,
    );
    assert.equal(res.status, "matched", `expected match for ${item.username}`);
    assert.equal(res.method, "national-auto");
    assert.equal(res.match?.fide_id, item.expectedId);
  }
});

test("matchAccount never links a US NM automatically", () => {
  const res = matchAccount(
    {
      source: "chesscom",
      username: "johnsmith",
      name: "John Smith",
      title: "NM",
      country: "US",
      status: "active",
    },
    FIDE_FIXTURES,
  );
  assert.equal(res.status, "ineligible");
  assert.equal(res.match, null);
});

test("matchAccount matches apostrophes and rejects federation mismatches", () => {
  const matched = matchAccount(
    {
      source: "chesscom",
      username: "ricardosantana",
      name: "Ricardo Santana",
      title: "IM",
      country: "BR",
      status: "active",
    },
    FIDE_FIXTURES,
  );
  assert.equal(matched.status, "matched");
  assert.equal(matched.match?.fide_id, 2150003);

  const wrongCountry = matchAccount(
    {
      source: "chesscom",
      username: "ricardosantana_pt",
      name: "Ricardo Santana",
      title: "IM",
      country: "PT",
      status: "active",
    },
    FIDE_FIXTURES,
  );
  assert.equal(wrongCountry.status, "unmatched");
  assert.equal(wrongCountry.match, null);
});

test("buildFideWordIndex narrows candidates by smallest word bucket", () => {
  const index = buildFideWordIndex(FIDE_FIXTURES);
  const candidates = findCandidateFidePlayers(index, extractNameWords("Eduardo Marra"));
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].fide_id, 2106990);
});

test("runMatchJob respects confirmed links and dry-run", async () => {
  const upserted = [];
  const db = {
    async fetchCandidateAccounts() {
      return [
        { source: "chesscom", username: "e_marra", name: "Eduardo Marra", title: "FM", country: "BR", status: "active" },
        { source: "chesscom", username: "grellmann", name: "Fabricio Stadler Grellmann", title: "NM", country: "BR", status: "active" },
        { source: "chesscom", username: "felipelobo", name: "Felipe Lobo", title: "FM", country: "BR", status: "active" },
      ];
    },
    async fetchConfirmedLinkKeys() {
      return new Set(["chesscom:e_marra"]);
    },
    async fetchFideByFederation(fed) {
      return FIDE_FIXTURES.filter((f) => f.federation === fed);
    },
    async upsertLinks(links) {
      upserted.push(...links);
    },
  };

  const dry = await runMatchJob({ db, dryRun: true, log: () => {} });
  assert.equal(dry.counts.skippedConfirmed, 1);
  assert.equal(dry.counts.matchedNationalAuto, 1);
  assert.equal(dry.counts.ambiguous, 1);
  assert.equal(upserted.length, 0);

  const live = await runMatchJob({ db, dryRun: false, log: () => {} });
  assert.equal(live.upserted, 1);
  assert.deepEqual(upserted, [
    { source: "chesscom", username: "grellmann", fide_id: 2119480, method: "national-auto" },
  ]);
});

test("parsePlayerXmlBlock decodes entities, prefers title over w_title, and handles empty ratings", () => {
  assert.equal(decodeXmlEntities("Sant&apos;ana &amp; Co"), "Sant'ana & Co");

  const row = parsePlayerXmlBlock(
    `<fideid>2106990</fideid>
     <name>Marra, Eduardo da Costa &amp; Jr</name>
     <country>BRA</country>
     <sex>M</sex>
     <title>FM</title>
     <w_title>WFM</w_title>
     <rating>2166</rating>
     <rapid_rating>0</rapid_rating>
     <blitz_rating></blitz_rating>
     <birthday>1984</birthday>`,
    "2026-12-01",
  );

  assert.deepEqual(row, {
    fide_id: 2106990,
    name: "Marra, Eduardo da Costa & Jr",
    federation: "BRA",
    title: "FM",
    sex: "M",
    birth_year: 1984,
    rating_standard: 2166,
    rating_rapid: null,
    rating_blitz: null,
    list_month: "2026-12-01",
  });

  const womenRow = parsePlayerXmlBlock(
    `<fideid>123</fideid><name>Doe, Jane</name><country>USA</country><title></title><w_title>WGM</w_title>`,
    "2026-12-01",
  );
  assert.equal(womenRow?.title, "WGM");
});

test("importFideStream handles chunked XML, batching, and --limit", async () => {
  const xml = `<playerslist>
<player><fideid>1</fideid><name>One, Player</name><country>BRA</country><rating>2100</rating></player>
<player><fideid>2</fideid><name>Two, Player</name><country>USA</country><rating>2200</rating></player>
<player><fideid>3</fideid><name>Three, Player</name><country>FRA</country><rating>2300</rating></player>
</playerslist>`;

  // Split into tiny 17-byte chunks to exercise tag boundaries across chunks.
  const chunks = [];
  for (let i = 0; i < xml.length; i += 17) {
    chunks.push(xml.slice(i, i + 17));
  }

  const batches = [];
  const res = await importFideStream({
    stream: Readable.from(chunks),
    listMonth: "2026-12-01",
    batchSize: 2,
    limit: 2,
    upsertBatch: async (rows) => {
      batches.push(rows);
    },
    log: () => {},
  });

  assert.equal(res.parsed, 2);
  assert.equal(res.upserted, 2);
  assert.equal(res.stoppedEarly, true);
  assert.equal(batches.length, 1);
  assert.equal(batches[0].length, 2);
});

test("CLI argument parsers validate flags", () => {
  const imp = parseFideImportArgs(["/tmp/fide.zip", "--list-month", "2026-12", "--limit", "50", "--dry-run"]);
  assert.deepEqual(imp, {
    filePath: "/tmp/fide.zip",
    listMonth: "2026-12-01",
    dryRun: true,
    limit: 50,
    help: false,
  });

  const mat = parseMatchArgs(["--dry-run", "--limit", "10"]);
  assert.deepEqual(mat, { dryRun: true, limit: 10, help: false });
});

test("Chess.com home-nation codes map to FIDE ENG/SCO/WLS", async () => {
  const { matchAccount } = await import("./fide-match.mjs");
  const result = matchAccount(
    { source: "chesscom", status: "active", title: "GM", country: "XE", name: "Michael Adams" },
    [{ fide_id: 400041, name: "Adams, Michael", federation: "ENG", title: "GM" }],
  );
  assert.equal(result.status, "matched");
  assert.equal(result.match.fide_id, 400041);
});

test("the same FIDE player listed twice is still a unique fit", async () => {
  const { matchAccount } = await import("./fide-match.mjs");
  const fide = { fide_id: 2106990, name: "Marra, Eduardo da Costa", federation: "BRA", title: "FM" };
  const result = matchAccount(
    { source: "chesscom", status: "active", title: "FM", country: "BR", name: "Eduardo Marra" },
    [fide, { ...fide }],
  );
  assert.equal(result.status, "matched");
});

test("runMatchJob never links opted-out accounts (by username or player_id)", async () => {
  const upserted = [];
  const db = {
    async fetchOptouts() {
      return [
        { source: "chesscom", username: "grellmann", player_id: null },
        { source: "chesscom", username: "some_old_name", player_id: 31337 },
      ];
    },
    async fetchCandidateAccounts() {
      return [
        { source: "chesscom", username: "e_marra", player_id: null, name: "Eduardo Marra", title: "FM", country: "BR", status: "active" },
        { source: "chesscom", username: "grellmann", player_id: null, name: "Fabricio Stadler Grellmann", title: "NM", country: "BR", status: "active" },
        { source: "chesscom", username: "renamed_grellmann", player_id: 31337, name: "Fabricio Stadler Grellmann", title: "NM", country: "BR", status: "active" },
      ];
    },
    async fetchConfirmedLinkKeys() {
      return new Set(["chesscom:e_marra"]);
    },
    async fetchFideByFederation(fed) {
      return FIDE_FIXTURES.filter((f) => f.federation === fed);
    },
    async upsertLinks(links) {
      upserted.push(...links);
    },
  };

  const live = await runMatchJob({ db, dryRun: false, log: () => {} });
  assert.equal(live.counts.skippedOptedOut, 2);
  assert.equal(live.upserted, 0);
  assert.deepEqual(upserted, []);
});
