import { Tensor } from "onnxruntime-web/wasm";
import { BOARD_SQUARES, TOKEN_WIDTH } from "./encode";

export function createMaiaFeeds(tokens: Float32Array, elo: number, oppoElo = elo) {
  const rating = new Tensor("int64", BigInt64Array.of(BigInt(elo)), [1]);
  return {
    tokens: new Tensor("float32", tokens, [1, BOARD_SQUARES, TOKEN_WIDTH]),
    self_elo: rating,
    oppo_elo: oppoElo === elo ? rating : new Tensor("int64", BigInt64Array.of(BigInt(oppoElo)), [1]),
  };
}
