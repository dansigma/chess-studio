import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveMaiaRun } from "./calibration";
import { createMaiaSessions } from "./model-sessions";

test("Maia lazily opens and reuses the worker session for each mode", async () => {
  const loaded: string[] = [];
  const getSession = createMaiaSessions(async (url) => {
    loaded.push(url);
    return { url };
  });
  const online = resolveMaiaRun(2000, "online").model;
  const classical = resolveMaiaRun(2000, "classical").model;
  assert.deepEqual(loaded, []);
  const base = await getSession(online);
  assert.equal(await getSession(online), base);
  assert.deepEqual(loaded, ["/engine/maia/maia3-23m-int8-v1.onnx"]);
  const ft = await getSession(classical);
  assert.notEqual(base, ft);
  assert.equal(await getSession(classical), ft);
  assert.equal(await getSession(online), base);
  assert.deepEqual(loaded, [
    "/engine/maia/maia3-23m-int8-v1.onnx",
    "/engine/maia/maia3-23m-ft-int8-v1.onnx",
  ]);
});
