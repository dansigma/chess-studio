import { dependencies } from "../../../package.json";
import { env, InferenceSession } from "onnxruntime-web/wasm";
import { analyzeMaia, type RunMaiaModel } from "./inference";
import { createMaiaFeeds } from "./model-feeds";
import { createMaiaSessions } from "./model-sessions";
import type { MaiaModel, MaiaPosition, MaiaResponse } from "./protocol";

env.wasm.numThreads = 1;
env.wasm.proxy = false;
const runtime = new URL(`/engine/maia/ort/${dependencies["onnxruntime-web"]}/`, self.location.origin);
env.wasm.wasmPaths = {
  mjs: new URL("ort-wasm-simd-threaded.mjs", runtime).href,
  wasm: new URL("ort-wasm-simd-threaded.wasm", runtime).href,
};

const getSession = createMaiaSessions((url) => InferenceSession.create(url, { executionProviders: ["wasm"] }));

const run = (variant: MaiaModel, timing: { inferenceMs?: number }): RunMaiaModel => async (tokens, elo, oppoElo) => {
  const model = await getSession(variant);
  const feeds = createMaiaFeeds(tokens, elo, oppoElo);
  const start = process.env.NODE_ENV === "development" ? performance.now() : undefined;
  const result = await model.run(feeds, ["move_logits", "value_logits"]);
  if (start !== undefined) timing.inferenceMs = performance.now() - start;
  return {
    moveLogits: result.move_logits.data as Float32Array,
    valueLogits: result.value_logits.data as Float32Array,
  };
};

self.onmessage = async ({ data }: MessageEvent<MaiaPosition>) => {
  let response: MaiaResponse;
  try {
    const timing = {};
    const result = await analyzeMaia(data, run(data.model ?? "base", timing));
    response = { result: { ...result, ...timing } };
  } catch (error) {
    response = { error: error instanceof Error ? error.message : String(error) };
  }
  self.postMessage(response);
};
