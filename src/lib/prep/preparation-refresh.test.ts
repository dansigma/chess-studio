import assert from "node:assert/strict";
import { test } from "node:test";
import { importPgn } from "@/src/chess/pgn";
import type { ModelGame } from "@/src/chess/model-games";
import { planMerge } from "@/src/chess/repertoire-merge";
import { parsePreparationHeader } from "./preparation-board";
import {
  applyPreparationRefresh,
  extractPreparationWeapons,
  formatPreparationRefreshSummary,
  prepareRefreshTrees,
  preserveModelGames,
  summarizePreparationRefresh,
  updateProbabilityComment,
} from "./preparation-refresh";

const HEADER =
  "Jogador: Ana. Fontes: Lichess. Partidas: 45. Data: 2026-11-25. " +
  "Objetivo: Equilibrado (peso do empate: 50%). " +
  "Margem de solidez (ΔE): 3%. Limite de estudo: sem limite. " +
  "Evitar a abertura: não. Lance único e erro: ΔE ≥ 0,10. Erro grave: ΔE ≥ 0,20. " +
  "Versões da tabela e dos modelos: tabela-v1, oponente-v1.";

const MODEL_GAME: ModelGame = {
  id: 42,
  white: "Carlsen",
  black: "Anand",
  whiteElo: 2830,
  blackElo: 2775,
  year: 2024,
  result: "1-0",
};

test("summarizePreparationRefresh reports new games, new replies, dropped replies, and probability updates", () => {
  const existing = importPgn(
    `{${HEADER}} 1. e4 {[%prob 1]} e5 {[%prob 1]} 2. Nf3 Nc6 3. Bc4 ` +
    `{Avaliação (E) da arma vs. linha principal: 55% vs. 55%.} ` +
    `Nf6 {[%prob 0.6] Probabilidade: 60%.} (3... Bc5 {[%prob 0.4] Probabilidade: 40%.}) *`,
  ).tree;

  const fresh = importPgn(
    `{${HEADER}} 1. e4 {[%prob 1]} e5 {[%prob 1]} 2. Nf3 Nc6 3. Bc4 ` +
    `{Avaliação (E) da arma vs. linha principal: 55% vs. 55%.} ` +
    `Nf6 {[%prob 0.55] Probabilidade: 55%.} (3... d6 {[%prob 0.12] Probabilidade: 12%.}) *`,
  ).tree;

  const summary = summarizePreparationRefresh(existing, fresh, "white", 3);
  assert.equal(summary.newGames, 3);
  assert.equal(summary.newReplies.length, 1);
  assert.equal(summary.newReplies[0].san, "d6");
  assert.equal(summary.newReplies[0].moveNumber, 3);
  assert.equal(summary.newReplies[0].color, "b");
  assert.equal(summary.newReplies[0].probability, 0.12);
  assert.equal(summary.droppedReplies.length, 1);
  assert.equal(summary.droppedReplies[0].san, "Bc5");
  assert.equal(summary.probabilitiesUpdated, true);

  const text = formatPreparationRefreshSummary(summary, "pt-br");
  assert.match(text, /3 partidas novas/);
  assert.match(text, /1 resposta nova dele \(3\.\.\.d6, 12%\)/);
  assert.match(text, /1 resposta que ele não joga mais \(3\.\.\.Bc5\)/);
  assert.match(text, /probabilidades atualizadas/);
});

test("applyPreparationRefresh keeps user edits, labels dropped replies, preserves model games, and updates header", () => {
  const existing = importPgn(
    `[Event "Prep"]\n\n{${HEADER}} 1. e4 e5 {[%prob 1]} 2. Nf3 Nc6 3. Bc4 ` +
    `{Avaliação (E) da arma vs. linha principal: 55% vs. 55%.} ` +
    `Nf6 $10 {[%prob 0.6] Probabilidade: 60%. Meu comentário.} ` +
    `(3... Bc5 {[%prob 0.4] Probabilidade: 40%.}) ` +
    `(3... a6 {Lance manual meu}) *`,
  ).tree;
  // Attach model game to 3. Bc4.
  existing.children[0].children[0].children[0].children[0].children[0].modelGames = [MODEL_GAME];

  const fresh = importPgn(
    `{${HEADER}} 1. e4 e5 {[%prob 1]} 2. Nf3 Nc6 3. Bc4 ` +
    `{Avaliação (E) da arma vs. linha principal: 55% vs. 55%.} ` +
    `Nf6 {[%prob 0.52] Probabilidade: 52%.} (3... d6 {[%prob 0.15] Probabilidade: 15%.} 4. d4) 4. Ng5 *`,
  ).tree;

  preserveModelGames(existing, fresh);
  const bc4Fresh = fresh.children[0].children[0].children[0].children[0].children[0];
  assert.deepEqual(bc4Fresh.modelGames, [MODEL_GAME]);

  const { tree } = applyPreparationRefresh(
    existing,
    fresh,
    "white",
    { gameCount: 48, updatedDate: "2026-11-30" },
    {},
    2026,
  );

  // Header updated with new game count and update date.
  assert.ok(tree.startComment, `expected startComment, got ${tree.startComment}`);
  const parsed = parsePreparationHeader(tree.startComment);
  assert.ok(parsed, `failed to parse header: ${tree.startComment}`);
  assert.equal(parsed.gameCount, 48);
  assert.equal(parsed?.date, "2026-11-25");
  assert.equal(parsed?.updatedDate, "2026-11-30");

  const bc4 = tree.children[0].children[0].children[0].children[0].children[0];
  assert.deepEqual(bc4.modelGames, [MODEL_GAME]);
  assert.deepEqual(bc4.children.map((c) => c.san), ["Nf6", "Bc5", "a6", "d6"]);

  // Updated reply keeps user comment and NAGs while updating probability.
  const nf6 = bc4.children[0];
  assert.equal(nf6.probability, 0.52);
  assert.match(nf6.comment!, /Probabilidade: 52%\./);
  assert.match(nf6.comment!, /Meu comentário\./);
  assert.deepEqual(nf6.nags, [10]);
  assert.deepEqual(nf6.children.map((c) => c.san), ["Ng5"]);

  // Dropped reply is labelled, not removed.
  const bc5 = bc4.children[1];
  assert.equal(bc5.probability, 0);
  assert.match(bc5.comment!, /\(não joga mais desde 2026\)/);

  // User-added opponent move (no probability) is kept untouched.
  const a6 = bc4.children[2];
  assert.equal(a6.probability, undefined);
  assert.equal(a6.comment, "Lance manual meu");
  assert.doesNotMatch(a6.comment!, /não joga mais/);

  // New reply has its probability and continuation.
  const d6 = bc4.children[3];
  assert.equal(d6.probability, 0.15);
  assert.deepEqual(d6.children.map((c) => c.san), ["d4"]);
});

test("prepareRefreshTrees routes user-side edits to planMerge conflicts", () => {
  const existing = importPgn(
    `{${HEADER}} 1. e4 e5 {[%prob 1]} 2. Nf3 Nc6 3. Bc4 ` +
    `{Avaliação (E) da arma vs. linha principal: 55% vs. 55%.} ` +
    `Nf6 {[%prob 0.6] Probabilidade: 60%.} 4. d3 *`,
  ).tree;
  const fresh = importPgn(
    `{${HEADER}} 1. e4 e5 {[%prob 1]} 2. Nf3 Nc6 3. Bc4 ` +
    `{Avaliação (E) da arma vs. linha principal: 55% vs. 55%.} ` +
    `Nf6 {[%prob 0.6] Probabilidade: 60%.} 4. Ng5 *`,
  ).tree;

  const { preparedExisting, mergeBook } = prepareRefreshTrees(existing, fresh, "white", 2026);
  const { conflicts } = planMerge(preparedExisting, mergeBook, "white", true);
  assert.equal(conflicts.length, 1);
  assert.equal(conflicts[0].mineSan, "d3");
  assert.equal(conflicts[0].bookSan, "Ng5");
});

test("extractPreparationWeapons finds chosen weapons and trunk line", () => {
  for (const name of ["arma", "surpresa"]) {
    const tree = importPgn(
      `{${HEADER}} 1. e4 e5 2. Nf3 Nc6 3. Bc4 {Avaliação (E) da ${name} vs. linha principal: 55% vs. 55%.} *`,
    ).tree;
    const extracted = extractPreparationWeapons(tree, "white");
    assert.deepEqual(extracted.lineMoves, ["e4", "e5", "Nf3", "Nc6", "Bc4"]);
    assert.equal(extracted.weapons.length, 1);
    assert.equal(extracted.weapons[0].ply, 5);
    assert.equal(extracted.weapons[0].move, "f1c4");
  }
});

test("updateProbabilityComment replaces both builder forms instead of appending", () => {
  const once = updateProbabilityComment("Melhor defesa dele. Probabilidade indisponível.", 0.6);
  assert.equal(once.match(/Probabilidade/g)?.length, 1);
  assert.match(once, /Probabilidade: 60%\./);
  const twice = updateProbabilityComment(once, 0.25);
  assert.equal(twice.match(/Probabilidade/g)?.length, 1);
  assert.match(twice, /Probabilidade: 25%\./);
});
