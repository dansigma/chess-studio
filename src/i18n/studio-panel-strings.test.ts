import assert from "node:assert/strict";
import test from "node:test";
import { assertStringTablesAligned } from "../test-utils/i18n.ts";
import { STUDIO_PANEL_STRING_KEYS, TABLES, tPanels } from "./studio-panel-strings.ts";

test("studio panel string tables are aligned across locales", () => {
  assertStringTablesAligned(TABLES.en, TABLES["pt-br"]);
});

test("every studio panel string key renders non-empty in both locales", () => {
  const keys = new Set<string>(STUDIO_PANEL_STRING_KEYS);
  assert.equal(keys.size, STUDIO_PANEL_STRING_KEYS.length, "studio panel string keys must be unique");
  for (const key of STUDIO_PANEL_STRING_KEYS) {
    assert.ok(tPanels("en", key).length > 0, `en:${key} must not be empty`);
    assert.ok(tPanels("pt-br", key).length > 0, `pt-br:${key} must not be empty`);
  }
});

test("studio panel interpolated strings render whole sentences with vars", () => {
  assert.equal(tPanels("en", "explorer.count.other", { count: 3 }), "3 games");
  assert.equal(tPanels("pt-br", "explorer.count.other", { count: 3 }), "3 partidas");
  assert.equal(tPanels("en", "explorer.count.one", { count: 1 }), "1 game");
  assert.equal(tPanels("pt-br", "explorer.count.one", { count: 1 }), "1 partida");
  assert.equal(tPanels("en", "engine.status.analyzing", { nps: "12 kN/s" }), "Analyzing · 12 kN/s");
  assert.equal(tPanels("pt-br", "engine.status.analyzing", { nps: "12 kN/s" }), "Analisando · 12 kN/s");
  assert.equal(tPanels("en", "engine.cores.title.other", { count: 8 }), "8 CPU cores");
  assert.equal(tPanels("pt-br", "engine.cores.title.one", { count: 1 }), "1 núcleo de CPU");
  assert.equal(tPanels("en", "explorer.error"), "Couldn't load the explorer. Try again.");
  assert.equal(
    tPanels("pt-br", "explorer.error"),
    "Não foi possível carregar o explorador. Tente de novo.",
  );
  assert.equal(tPanels("en", "games.title", { name: "Games" }), "Games · Games");
  assert.equal(tPanels("pt-br", "games.title", { name: "Partidas" }), "Partidas · Partidas");
  assert.equal(tPanels("en", "games.source.curated"), "Curated");
  assert.equal(tPanels("pt-br", "games.source.curated"), "Selecionados");
  assert.equal(tPanels("en", "explorer.column.split"), "White · Draws · Black");
  assert.equal(tPanels("pt-br", "explorer.column.split"), "Brancas · Empates · Pretas");
  assert.equal(tPanels("en", "players.column.split"), "Wins · Draws · Losses");
  assert.equal(tPanels("pt-br", "players.column.split"), "Vitórias · Empates · Derrotas");
  assert.equal(tPanels("en", "panels.playerGames", { title: "Magnus" }), "Magnus — Games");
  assert.equal(tPanels("pt-br", "panels.playerGames", { title: "Magnus" }), "Magnus — Partidas");
  assert.equal(tPanels("en", "panels.playerExplorer", { title: "Magnus" }), "Magnus");
  assert.equal(tPanels("pt-br", "notation.toolbar.skipForward"), "Avançar vários lances");
});

test("SIG-1752: tablebase verdicts and engine network names localize in both locales", () => {
  assert.equal(tPanels("en", "tablebase.outcome.win"), "Win");
  assert.equal(tPanels("pt-br", "tablebase.outcome.win"), "Vitória");
  assert.equal(tPanels("en", "tablebase.outcome.loss"), "Loss");
  assert.equal(tPanels("pt-br", "tablebase.outcome.loss"), "Derrota");
  assert.equal(tPanels("en", "tablebase.outcome.draw"), "Draw");
  assert.equal(tPanels("pt-br", "tablebase.outcome.draw"), "Empate");
  assert.equal(tPanels("en", "tablebase.outcome.possibleWin"), "Possible win");
  assert.equal(tPanels("pt-br", "tablebase.outcome.possibleWin"), "Vitória possível");
  assert.equal(tPanels("en", "tablebase.outcome.possibleLoss"), "Possible loss");
  assert.equal(tPanels("pt-br", "tablebase.outcome.possibleLoss"), "Derrota possível");
  assert.equal(tPanels("en", "tablebase.outcome.unknown"), "Unknown");
  assert.equal(tPanels("pt-br", "tablebase.outcome.unknown"), "Desconhecido");
  assert.equal(tPanels("en", "engine.build.detail.lite"), "Small network");
  assert.equal(tPanels("pt-br", "engine.build.detail.lite"), "Rede pequena");
  assert.equal(tPanels("en", "engine.build.detail.standard"), "Full network");
  assert.equal(tPanels("pt-br", "engine.build.detail.standard"), "Rede completa");
});

test("SIG-1778: no studio panel string says Maia in either locale (Pinokio is the user-facing name)", () => {
  for (const [locale, table] of Object.entries(TABLES)) {
    for (const [key, value] of Object.entries(table)) {
      assert.doesNotMatch(value, /Maia/, `${locale}:${key} must not mention Maia`);
    }
  }
  assert.equal(tPanels("en", "maia.enabled"), "Human moves (Pinokio)");
  assert.equal(tPanels("pt-br", "maia.enabled"), "Lances humanos (Pinokio)");
  assert.equal(tPanels("en", "maia.lines"), "Pinokio moves");
  assert.equal(tPanels("pt-br", "maia.lines"), "Lances do Pinokio");
  assert.equal(tPanels("en", "maia.loading"), "Loading Pinokio…");
  assert.equal(tPanels("pt-br", "maia.loading"), "Carregando Pinokio…");
  assert.equal(tPanels("en", "maia.chances.mode"), "Pinokio chances");
  assert.equal(tPanels("pt-br", "maia.chances.mode"), "Chances do Pinokio");
});

test("pt-br panel tab titles use Title Case (SIG-1301)", () => {
  assert.equal(tPanels("pt-br", "panels.evalGraph"), "Gráfico de Avaliação");
  assert.equal(tPanels("pt-br", "panels.review"), "Revisão de Partida");
  assert.equal(tPanels("pt-br", "panels.myStats"), "Minhas Estatísticas");
  assert.equal(tPanels("pt-br", "panels.positionSearch"), "Busca de Posição");
});
