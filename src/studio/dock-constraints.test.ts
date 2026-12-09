import assert from "node:assert/strict";
import test from "node:test";
import { groupMinimumHeight, groupMinimumWidth } from "./dock-constraints.ts";

test("groupMinimumHeight floors groups by their most demanding panel (SIG-1197)", () => {
  assert.equal(groupMinimumHeight(["board:abc"]), null);
  // Engine needs 60 + the 32px tab strip, under dockview's 100px floor.
  assert.equal(groupMinimumHeight(["engine", "evalGraph"]), 100);
  assert.equal(groupMinimumHeight(["notation", "repertoire"]), 152);
  assert.equal(groupMinimumHeight(["explorer:u1", "games"]), 172);
  assert.equal(groupMinimumHeight(["notation", "explorer"]), 172);
});

test("groupMinimumWidth floors groups by their widest panel (SIG-1746)", () => {
  assert.equal(groupMinimumWidth(["board:abc"]), 360);
  assert.equal(groupMinimumWidth(["engine", "evalGraph"]), 280);
  assert.equal(groupMinimumWidth(["notation", "repertoire"]), 280);
  assert.equal(groupMinimumWidth(["explorer:u1", "games"]), 300);
  assert.equal(groupMinimumWidth(["notation", "explorer"]), 300);
  assert.equal(groupMinimumWidth(["unknown-panel"]), null);
  assert.equal(groupMinimumWidth([]), null);
});
