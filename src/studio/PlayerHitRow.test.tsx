import assert from "node:assert/strict";
import test from "node:test";
import type { PlayerHit } from "@/src/lib/player-types";
import { playerHitSubtitle } from "./PlayerHitRow";

const base: PlayerHit = {
  id: "chesscom:e_marra",
  source: "chesscom",
  username: "e_marra",
  displayName: "FM Eduardo Marra",
  subtitle: "Chess.com · E_Marra",
};

test("playerHitSubtitle keeps the subtitle when there is no former username", () => {
  assert.equal(playerHitSubtitle(base, "en"), "Chess.com · E_Marra");
});

test("playerHitSubtitle adds the translated former username", () => {
  const hit = { ...base, formerUsername: "slowdgehammer" };
  assert.equal(playerHitSubtitle(hit, "pt-br"), "Chess.com · E_Marra · antes slowdgehammer");
  assert.equal(playerHitSubtitle(hit, "en"), "Chess.com · E_Marra · formerly slowdgehammer");
});
