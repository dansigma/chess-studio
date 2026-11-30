import type { MaiaModel } from "./protocol";

export const MAIA_MODEL_URLS: Record<MaiaModel, string> = {
  base: "/engine/maia/maia3-23m-int8-v1.onnx",
  ft: "/engine/maia/maia3-23m-ft-int8-v1.onnx",
};

export function createMaiaSessions<T>(create: (url: string) => Promise<T>) {
  const sessions: Partial<Record<MaiaModel, Promise<T>>> = {};
  return (model: MaiaModel) => sessions[model] ??= create(MAIA_MODEL_URLS[model]).catch((error: unknown) => {
    delete sessions[model];
    throw error;
  });
}
