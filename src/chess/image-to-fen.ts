"use client";

import { placementToFen, resolveOrientation, type BoardScanResult, type Recognizer } from "@scoriiu/fenshot";
import packageJson from "../../package.json" with { type: "json" };
import { buildSetupFen, parseSetupFen } from "./setup-fen";

export function scanToPosition(scan: BoardScanResult) {
  const { placement, orientation } = resolveOrientation(scan.placement);
  return {
    fen: buildSetupFen(parseSetupFen(placementToFen(placement, "w"))),
    /** Weakest square's probability, 0..1 (fenshot `minConfidence`). */
    confidence: scan.minConfidence,
    reliable: scan.reliable && scan.plausible,
    plausible: scan.plausible,
    orientation,
  };
}

export type ImagePosition = ReturnType<typeof scanToPosition>;

let recognizer: Promise<Recognizer> | undefined;
let warmed: Promise<void> | undefined;
let runtimeReady = false;

function getRecognizer() {
  return recognizer ??= (async () => {
    const { createRecognizer } = await import("@scoriiu/fenshot");
    const ort = await import("onnxruntime-web/wasm");
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    const runtime = `${location.origin}/engine/maia/ort/${packageJson.dependencies["onnxruntime-web"]}/ort-wasm-simd-threaded`;
    const wasmPaths = { mjs: `${runtime}.mjs`, wasm: `${runtime}.wasm` };

    if (!runtimeReady) {
      // ORT remembers a backend initialization failure for the life of the page.
      // Fill the HTTP cache before starting it so failed downloads can be retried.
      await Promise.all(Object.values(wasmPaths).map(async (url) => {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`Could not load ${url} (HTTP ${response.status})`);
        await response.arrayBuffer();
      }));
      runtimeReady = true;
    }

    return createRecognizer({ modelUrl: "/models/chess-tiles-v2.onnx", wasmPaths });
  })();
}

function discardRecognizer(attempt: Promise<Recognizer>) {
  if (recognizer === attempt) {
    recognizer = undefined;
    warmed = undefined;
    // A later failure (session/model) may have left ORT unusable too: refetch next time.
    runtimeReady = false;
  }
}

export function warmUpImageScan() {
  return warmed ??= (async () => {
    const attempt = getRecognizer();
    try {
      (await attempt).warmUp();
    } catch (error) {
      discardRecognizer(attempt);
      console.error("Could not warm up image recognition", error);
    }
  })();
}

export class UnreadablePositionImage extends Error {}

async function decodeImage(source: Blob) {
  try {
    const image = await createImageBitmap(source);
    return { image, dispose: () => image.close() };
  } catch {
    const url = URL.createObjectURL(source);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return { image, dispose: () => URL.revokeObjectURL(url) };
    } catch (error) {
      URL.revokeObjectURL(url);
      throw new UnreadablePositionImage("Could not decode image", { cause: error });
    }
  }
}

export async function recognizePositionImage(source: Blob): Promise<ImagePosition | null> {
  const { image, dispose } = await decodeImage(source);
  const attempt = getRecognizer();
  try {
    const scan = await (await attempt).recognize(image);
    return scan ? scanToPosition(scan) : null;
  } catch (error) {
    discardRecognizer(attempt);
    throw error;
  } finally {
    dispose();
  }
}
