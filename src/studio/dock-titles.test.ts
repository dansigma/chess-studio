// SIG-1197: repeated board titles get a " · n" suffix so tabs can be told apart.
import assert from "node:assert/strict";
import test from "node:test";
import { boardTitle, dedupedBoardTitles, dockviewMessages } from "./dock-api.ts";

test("dedupedBoardTitles suffixes repeats in board order and keeps unique titles", () => {
  const titles = dedupedBoardTitles("pt-br", [
    { id: "a", title: "Joe_Riau vs Skillfulness" },
    { id: "b", title: "Jobava London vs Black" },
    { id: "c", title: "Joe_Riau vs Skillfulness" },
    { id: "d", title: "" },
    { id: "e", title: "" },
  ]);
  assert.equal(titles.get("a"), "Joe_Riau vs Skillfulness");
  assert.equal(titles.get("b"), "Jobava London vs Black");
  assert.equal(titles.get("c"), "Joe_Riau vs Skillfulness · 2");
  assert.equal(titles.get("d"), "Tabuleiro");
  assert.equal(titles.get("e"), "Tabuleiro · 2");
});

test("boardTitle localizes the stored default title sentinel and keeps real titles", () => {
  assert.equal(boardTitle("pt-br", "Board"), "Tabuleiro");
  assert.equal(boardTitle("en", "Board"), "Board");
  assert.equal(boardTitle("pt-br", ""), "Tabuleiro");
  assert.equal(boardTitle("pt-br", "Jogo 1"), "Jogo 1");
});

test("SIG-1752: boardTitle localizes both stored clipboard source names in both locales", () => {
  // Stored title is never rewritten; both creation forms resolve per locale
  // (tab, sidebar and the suggested .pgn filename all display via boardTitle).
  assert.equal(boardTitle("pt-br", "Clipboard"), "Área de transferência");
  assert.equal(boardTitle("en", "Clipboard"), "Clipboard");
  assert.equal(boardTitle("pt-br", "Área de transferência"), "Área de transferência");
  assert.equal(boardTitle("en", "Área de transferência"), "Clipboard");
  assert.equal(boardTitle("pt-br", "Clipboard · notes"), "Clipboard · notes");
  const titles = dedupedBoardTitles("pt-br", [
    { id: "a", title: "Clipboard" },
    { id: "b", title: "Área de transferência" },
  ]);
  assert.equal(titles.get("a"), "Área de transferência");
  assert.equal(titles.get("b"), "Área de transferência · 2");
});

test("SIG-1752: dockview announcements and close-tab names localize in both locales", () => {
  const en = dockviewMessages("en");
  assert.equal(en.panelOpened?.("Engine"), "Engine opened");
  assert.equal(en.panelOpened?.("Tabuleiro · 3"), "Tabuleiro · 3 opened");
  assert.equal(en.panelClosed?.("Engine"), "Engine closed");
  assert.equal(en.groupMaximized?.("Engine"), "Engine maximized");
  assert.equal(en.groupRestored?.("Engine"), "Engine restored");
  assert.equal(en.closeTab?.("Engine"), "Close tab Engine");
  assert.equal(en.closeTabPlain?.(), "Close tab");
  const pt = dockviewMessages("pt-br");
  assert.equal(pt.panelOpened?.("Engine"), "Painel aberto: Engine");
  assert.equal(pt.panelOpened?.("Tabuleiro · 3"), "Painel aberto: Tabuleiro · 3");
  assert.equal(pt.panelClosed?.("Engine"), "Painel fechado: Engine");
  assert.equal(pt.groupMaximized?.("Engine"), "Maximizado: Engine");
  assert.equal(pt.groupRestored?.("Engine"), "Restaurado: Engine");
  assert.equal(pt.groupFloated?.("Engine"), "Grupo flutuante: Engine");
  assert.equal(pt.groupDocked?.("Engine"), "Grupo ancorado: Engine");
  assert.equal(pt.groupPoppedOut?.("Engine"), "Aberto em uma nova janela: Engine");
  assert.equal(pt.closeTab?.("Engine"), "Fechar a aba Engine");
  assert.equal(pt.closeTab?.("Tabuleiro · 3"), "Fechar a aba Tabuleiro · 3");
  assert.equal(pt.closeTabPlain?.(), "Fechar aba");
});

test("dedupedBoardTitles localizes numbered default titles", () => {
  const boards = [
    { id: "a", title: "Board" },
    { id: "b", title: "Board" },
  ];
  assert.equal(dedupedBoardTitles("pt-br", boards).get("b"), "Tabuleiro · 2");
  assert.equal(dedupedBoardTitles("en", boards).get("b"), "Board · 2");
});
