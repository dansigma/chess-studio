import { randomUUID } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { register } from "node:module";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { Chess } from "chess.js";
import { localSource } from "./local-source.mjs";

const TYPES = ["popular", "rare-warm", "cold", "filtered", "player", "page2"];
const SEED = 1578;
const PAGE_SIZE = 20;
const USAGE = "node scripts/xd-database/bench.mjs (--release DIR [--cases FILE] | --cases FILE) --base URL --version 3|4 --out FILE [--samples 30] [--mode bypass|warm] [--interval-ms 1100] [--origin 0|1]";

export function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

export function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(sorted.length * p) - 1)];
}

export function parseServerTiming(header) {
  const metrics = Object.create(null);
  for (const part of (header ?? "").split(/,\s*/)) {
    const [name, ...parameters] = part.trim().split(";");
    if (!name) continue;
    metrics[name] = Object.fromEntries(parameters.map((param) => {
      const [key, value] = param.trim().split("=", 2);
      return [key, value?.replace(/^"|"$/g, "")];
    }));
  }
  const numeric = (value) => value === undefined ? null : Number(value);
  const edge = metrics.edge?.desc ?? null;
  const reads = metrics.r2?.desc?.match(/^(\d+) reads$/)?.[1];
  return {
    edge,
    totalMs: numeric(metrics.total?.dur),
    r2Reads: edge === "hit" ? 0 : numeric(reads),
    r2Ms: edge === "hit" ? 0 : numeric(metrics.r2?.dur),
    r2Ranges: edge === "hit" ? 0 : numeric(metrics["r2-ranges"]?.desc),
    r2RangeMs: edge === "hit" ? 0 : numeric(metrics["r2-ranges"]?.dur),
    r2Bytes: edge === "hit" ? 0 : numeric(metrics["r2-bytes"]?.desc),
    decodeMs: edge === "hit" ? 0 : numeric(metrics.decode?.dur),
    originReads: edge === "hit" ? 0 : numeric(metrics.origin?.desc?.match(/^(\d+) reads$/)?.[1]),
    originMs: edge === "hit" ? 0 : numeric(metrics.origin?.dur),
    fallbacks: edge === "hit" ? 0 : numeric(metrics.fallback?.desc),
    rangeCache: metrics.cache?.desc ?? null,
  };
}

export async function sampleCases(release, samples) {
  if (!process.features.typescript) register("./bench-loader.mjs", import.meta.url);
  const { XdDatabaseReader, treeKeyOfFen } = await import("../../src/lib/xd-database/reader.ts");
  const reader = new XdDatabaseReader(localSource(release));
  if (!await reader.hasPositionIndex()) throw new Error("--release must be an unpacked v4.1 release");

  const random = seededRandom(SEED);
  const count = await reader.gameCount();
  const cases = { popular: [], "rare-warm": [], cold: [], player: [] };
  const seen = new Set();
  const complete = () => Object.values(cases).every((group) => group.length === samples);
  const usedGames = new Set();
  const firstPage = { cursor: { offset: 0, id: -1 }, limit: PAGE_SIZE, minRating: 0, maxRating: 65535,
    minYear: 0, maxYear: 9999, result: null };
  for (let attempt = 0; attempt < Math.min(count, samples * 100) && !complete(); attempt++) {
    const id = Math.floor(random() * count);
    if (usedGames.has(id)) continue;
    usedGames.add(id);
    const game = await reader.game(id);
    const moves = game.moves.split(" ").filter(Boolean);
    const selected = new Map();
    const target = (group, start, end) => {
      if (cases[group].length >= samples || start > end) return;
      // Probe one random ply in each band per game.
      const ply = start + Math.floor(random() * (end - start + 1));
      selected.set(ply, [...(selected.get(ply) ?? []), group]);
    };
    target("popular", 2, Math.min(14, moves.length));
    target("player", 2, Math.min(14, moves.length));
    target("rare-warm", 20, Math.min(50, moves.length));
    target("cold", Math.max(51, Math.ceil(moves.length * 0.75)), Math.min(600, moves.length));

    const board = new Chess();
    const line = [];
    const lastPly = Math.max(0, ...selected.keys());
    for (let ply = 1; ply <= lastPly; ply++) {
      line.push(board.move(moves[ply - 1]).lan);
      const groups = selected.get(ply);
      if (!groups) continue;
      const fen = board.fen();
      const key = treeKeyOfFen(fen);
      const warmCount = await reader.warmCount(key);
      for (const group of groups) {
        if (seen.has(`${group}:${key}`)) continue;
        if (group === "cold") {
          if (warmCount !== 0) continue;
          const { ids } = await reader.positionPostings(key, { ...firstPage, limit: 2 });
          if (ids.length !== 1 || ids[0] !== id) continue;
        } else {
          if (group === "rare-warm" ? warmCount < 2 || warmCount > PAGE_SIZE : warmCount <= 512) continue;
          // Prefer repeatable v3 comparisons for positions expected to be in its tree.
          if (!await reader.position(key)) continue;
        }
        const query = { fen };
        if (group === "player") {
          // Keep a matching player within v4's bounded posting scan.
          const { ids } = await reader.positionPostings(key, firstPage);
          const playerGameId = ids[Math.floor(random() * ids.length)];
          const playerGame = await reader.game(playerGameId);
          const name = playerGame?.white?.trim();
          if (!name || name.length > 120) continue;
          // Some game names are absent from the directory or fall past the search cap.
          const players = await reader.searchPlayersByWords(name, 20);
          let match = false;
          for (const player of players) {
            const postings = await reader.playerGameIds(player, 0, player.count);
            if (postings.some(({ id }) => id === playerGameId)) {
              match = true;
              break;
            }
          }
          if (!match) continue;
          query.playerQuery = name;
        }
        if (group === "cold") query.line = line.join(",");
        cases[group].push({ query, ply, id, warmCount });
        seen.add(`${group}:${key}`);
      }
    }
  }
  for (const [group, rows] of Object.entries(cases)) {
    if (rows.length !== samples) throw new Error(`Found ${rows.length}/${samples} ${group} positions in ${release}`);
  }
  cases.filtered = await Promise.all(cases.popular.map(async (entry) => {
    const [{ result }] = await reader.gameMeta([entry.id]);
    return { ...entry, query: { ...entry.query, minRating: "2200", minYear: "2000", maxYear: "2025", result } };
  }));
  cases.page2 = cases.popular;
  return cases;
}

function requestGames({ base, version, mode, key, interval, origin }) {
  const useKey = Boolean(key);
  let nextRequest = 0;
  return async (query) => {
    const url = new URL(`${base.replace(/\/$/, "")}/games`);
    url.search = new URLSearchParams(query);
    if (mode === "bypass") {
      if (useKey) url.searchParams.set("__xd_bench", version);
      else url.searchParams.set("__xd_nonce", randomUUID());
    }
    if (mode === "warm" && useKey) url.searchParams.set("__xd_compare", version);
    if (origin !== undefined) url.searchParams.set("__xd_origin", origin);
    for (let attempt = 0; ; attempt++) {
      await delay(Math.max(0, nextRequest - performance.now()));
      const started = performance.now();
      nextRequest = started + interval;
      const response = await fetch(url, {
        headers: useKey ? { "X-XD-Staging-Key": key } : {},
        redirect: "error",
        signal: AbortSignal.timeout(60_000),
      });
      const text = await response.text();
      const wallMs = performance.now() - started;
      if (response.status === 429 && attempt < 2) {
        await delay((Number(response.headers.get("Retry-After")) || 60) * 1000 + 1000);
        continue;
      }
      if (!response.ok) throw new Error(`Games API returned HTTP ${response.status}`);
      const servedVersion = response.headers.get("X-XD-Database-Version");
      if (servedVersion !== version) throw new Error(`Expected v${version}, received version ${servedVersion ?? "unknown"}`);
      const serverTiming = response.headers.get("Server-Timing");
      const timing = parseServerTiming(serverTiming);
      if (mode === "bypass" && (timing.edge === "hit" || (useKey && timing.edge !== "off"))) {
        throw new Error(`Expected a full-response cache bypass, received edge=${timing.edge}`);
      }
      const body = JSON.parse(text);
      return {
        status: response.status, wallMs, serverTiming, timing, games: body.games.length,
        nextCursor: body.nextCursor, continuation: body.continuation === true, truncated: body.truncated === true,
        cfRay: response.headers.get("CF-Ray"), cfCacheStatus: response.headers.get("CF-Cache-Status"),
      };
    }
  };
}

function formatRow(type, rows) {
  const measured = rows.filter((row) => !row.skipped);
  const walls = measured.map(({ wallMs }) => wallMs);
  const mean = (field) => {
    const values = measured.map(({ timing }) => timing[field]).filter(Number.isFinite);
    return values.length ? (values.reduce((a, b) => a + b, 0) / values.length).toFixed(1) : "—";
  };
  const unsupported = measured.filter(({ truncated, games }) => truncated || games === 0).length;
  return [
    type, measured.length, rows.length - measured.length, unsupported,
    ...[0.5, 0.95, 1].map((p) => percentile(walls, p)?.toFixed(1) ?? "—"),
    measured.filter(({ timing }) => timing.edge === "hit").length,
    ...["r2Reads", "r2Ranges", "r2Ms", "r2RangeMs", "r2Bytes", "decodeMs", "totalMs", "originReads", "originMs", "fallbacks"].map(mean),
  ].join(" | ");
}

export async function run(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      release: { type: "string" }, base: { type: "string" }, version: { type: "string" },
      out: { type: "string" }, cases: { type: "string" }, samples: { type: "string", default: "30" },
      mode: { type: "string", default: "bypass" }, "interval-ms": { type: "string", default: "1100" },
      origin: { type: "string" }, help: { type: "boolean" },
    },
  });
  if (values.help) return process.stdout.write(`${USAGE}\n`);
  const { release, base, version, out, mode, origin } = values;
  const samples = Number(values.samples);
  const interval = Number(values["interval-ms"]);
  const key = process.env.XD_STAGING_KEY;
  if (!(release || values.cases) || !base || !out || !["3", "4"].includes(version) || !["bypass", "warm"].includes(mode) ||
      !Number.isSafeInteger(samples) || samples < 1 || !Number.isSafeInteger(interval) || interval < 0) {
    throw new Error(USAGE);
  }
  if (version === "3" && !key) throw new Error("Set XD_STAGING_KEY in the benchmark environment for v3");
  if (origin !== undefined && (!["0", "1"].includes(origin) || mode !== "bypass" || !key)) {
    throw new Error("--origin takes 0 or 1, needs --mode bypass and XD_STAGING_KEY");
  }
  const endpoint = new URL(base);
  if (!["http:", "https:"].includes(endpoint.protocol) || endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      (key && endpoint.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname))) {
    throw new Error("--base must be an HTTP(S) API URL without credentials, query or fragment. A staging key requires HTTPS outside localhost.");
  }
  // --cases reuses a saved sample (so another host can run without the release) or saves a new one.
  let cases;
  try {
    if (values.cases) cases = JSON.parse(await readFile(values.cases, "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT" || !release) throw error;
  }
  if (!cases) {
    if (!release) throw new Error(USAGE);
    cases = await sampleCases(release, samples);
    if (values.cases) await writeFile(values.cases, JSON.stringify(cases) + "\n");
  }
  const queryGames = requestGames({ base, version, mode, key, interval, origin });
  const records = {};
  const started = new Date().toISOString();
  for (const type of TYPES) {
    const rows = records[type] = [];
    for (const entry of cases[type]) {
      const query = { ...entry.query };
      if (version === "4") delete query.line;
      if (type === "page2") {
        const first = await queryGames(query);
        if (first.nextCursor === null || first.nextCursor === undefined) {
          rows.push({ ...entry, query, skipped: "Page 1 returned no cursor", first });
          continue;
        }
        query.cursor = String(first.nextCursor);
      }
      const primer = mode === "warm" ? await queryGames(query) : undefined;
      rows.push({ ...entry, query, primer, ...await queryGames(query) });
    }
  }
  await writeFile(out, JSON.stringify({ started, base, version, mode, origin, samples, seed: SEED, records }, null, 2) + "\n");
  console.log(`XD v${version} · ${mode}${origin === undefined ? "" : ` · origin ${origin}`} · seed ${SEED}\n`);
  const columns = "Type | N | Skipped | Empty/truncated | p50 ms | p95 ms | Max ms | Edge hits | Mean R2 reads | Mean R2 ranges | Mean R2 ms | Mean R2 range ms | Mean R2 bytes | Mean decode ms | Mean Worker ms | Mean origin reads | Mean origin ms | Mean fallbacks";
  console.log(`| ${columns} |\n| ${columns.split(" | ").map(() => "---").join(" | ")} |`);
  for (const type of TYPES) console.log(`| ${formatRow(type, records[type])} |`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await run(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
