import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { importPgn } from "@/src/chess/pgn";
import {
  hasThirdPartySite,
  isThirdPartySite,
  pgnSiteHeader,
  stripSourceHeadersFromChapters,
  stripSourcePgnHeaders,
} from "./pgn-headers.ts";
import type { CourseChapter } from "./types.ts";

const FEN = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";

describe("stripSourcePgnHeaders (SIG-1717)", () => {
  it("leaves a PGN without headers untouched", () => {
    const pgn = "{Intro} 1. e4 e5 $1 {Open} (1. d4 d5) 2. Nf3 *";
    assert.equal(stripSourcePgnHeaders(pgn), pgn);
    assert.equal(stripSourcePgnHeaders(""), "");
    assert.equal(stripSourcePgnHeaders("\n\n1. e4 *"), "\n\n1. e4 *");
  });

  it("removes Site/Event/White/Black/Annotator and keeps FEN/SetUp, movetext byte-for-byte", () => {
    const movetext = '1... c5 {Sicilian} 2. Nf3 $1 (2. c3 {Alapin}) 2... e6 *';
    const pgn = [
      '[Event "Chessly Course"]',
      '[Site "Chessly.com"]',
      '[Date "2024.01.01"]',
      '[Round "-"]',
      '[White "Some Author"]',
      '[Black "Some Player"]',
      '[Result "*"]',
      '[Annotator "Chessly"]',
      '[ECO "B20"]',
      `[FEN "${FEN}"]`,
      '[SetUp "1"]',
      "",
      movetext,
    ].join("\n");
    const stripped = stripSourcePgnHeaders(pgn);
    assert.equal(stripped, `[FEN "${FEN}"]\n[SetUp "1"]\n\n${movetext}`);
    assert.doesNotMatch(stripped, /Chessly|Some Author|Annotator|\[Event|\[White|\[ECO/);
    // The stripped PGN still parses to the same custom-start position.
    assert.equal(importPgn(stripped).tree.startFen, FEN);
    assert.equal(importPgn(stripped).tree.children[0].san, "c5");
  });

  it("strips a header block with no movetext and keeps only FEN/SetUp", () => {
    assert.equal(stripSourcePgnHeaders('[Site "Chessly.com"]\n[White "A"]\n'), "");
    assert.equal(
      stripSourcePgnHeaders(`[Site "Chessly.com"]\n[FEN "${FEN}"]\n[SetUp "1"]\n`),
      `[FEN "${FEN}"]\n[SetUp "1"]`,
    );
  });

  it("only strips the leading block: a tag-like line after the movetext starts stays", () => {
    const pgn = '1. e4 {see [Site "x"]} e5\n[Site "Chessly.com"] *';
    assert.equal(stripSourcePgnHeaders(pgn), pgn);
  });

  it("tolerates blank lines inside the header block and CRLF movetext", () => {
    const stripped = stripSourcePgnHeaders('[Site "Chessly.com"]\r\n\r\n1. e4 e5 *\r\n');
    assert.doesNotMatch(stripped, /Chessly/);
    assert.ok(stripped.endsWith("1. e4 e5 *\r\n"), JSON.stringify(stripped));
    assert.equal(importPgn(stripped).tree.children[0].san, "e4");
    assert.equal(importPgn(stripped).tree.children[0].children[0].san, "e5");
  });
});

describe("pgnSiteHeader / hasThirdPartySite (SIG-1717)", () => {
  it("reads the leading Site value and ignores Site text in the movetext", () => {
    assert.equal(pgnSiteHeader('[Site "Chessly.com"]\n\n1. e4 *'), "Chessly.com");
    assert.equal(pgnSiteHeader('[Event "X"]\n\n1. e4 *'), null);
    assert.equal(pgnSiteHeader('1. e4 {[Site "Chessly.com"]} *'), null);
    assert.equal(pgnSiteHeader(""), null);
  });

  it("classifies third-party and own sites", () => {
    for (const site of [
      "Chessly.com",
      "https://chessly.com/courses/alapin",
      "www.chess.com",
      "lichess.org/training/abc",
      "xadrez.digital.evil.com",
      "notxadrez.digital",
      "https://user:pass@chessly.com/x",
    ]) {
      assert.equal(isThirdPartySite(site), true, site);
      assert.equal(hasThirdPartySite(`[Site "${site}"]\n\n1. e4 *`), true, site);
    }
    for (const site of [
      "xadrez.digital",
      "www.xadrez.digital",
      "https://xadrez.digital/courses/alapin",
      "http://www.xadrez.digital:443/cursos",
      "https://user:pass@xadrez.digital/curso",
      "user@xadrez.digital",
      "app.xadrez.digital",
      "XADREZ.DIGITAL",
      "Studio",
      "studio",
      "?",
      "-",
      "",
    ]) {
      assert.equal(isThirdPartySite(site), false, site);
    }
    assert.equal(hasThirdPartySite('[Site "xadrez.digital"]\n\n1. e4 *'), false);
    assert.equal(hasThirdPartySite("1. e4 *"), false);
  });
});

describe("stripSourceHeadersFromChapters (SIG-1717)", () => {
  it("strips every variation PGN and leaves chapter metadata alone", () => {
    const chapters: CourseChapter[] = [{
      id: "c1",
      title: "Sicilian",
      variations: [
        { id: "v1", title: "Alapin", pgn: `[Site "Chessly.com"]\n[FEN "${FEN}"]\n[SetUp "1"]\n\n1... c5 *` },
        { id: "v2", title: "Closed", pgn: "1. e4 e5 *" },
      ],
    }];
    const stripped = stripSourceHeadersFromChapters(chapters);
    assert.equal(stripped[0].variations[0].pgn, `[FEN "${FEN}"]\n[SetUp "1"]\n\n1... c5 *`);
    assert.equal(stripped[0].variations[1].pgn, "1. e4 e5 *");
    assert.equal(stripped[0].title, "Sicilian");
    // The source chapters are not mutated.
    assert.match(chapters[0].variations[0].pgn, /Chessly/);
  });
});
