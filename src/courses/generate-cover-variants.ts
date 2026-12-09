import { COURSE_COVER_OG_HEIGHT, COURSE_COVER_OG_WIDTH, planCoverVariants } from "./media";

/**
 * SIG-1730: responsive/OG variants of a cover, generated in the
 * author's browser before upload. sharp (and every other native/WASM
 * encoder worth using) cannot run on Cloudflare Workers, but Canvas
 * encode can: WebP is encodable in all modern browsers, AVIF where
 * the browser supports it (Chrome/Edge/Firefox; Safari may decline,
 * in which case the variant is simply skipped — the media route falls
 * back to the original bytes).
 *
 * Returns a field-name -> Blob map for the upload route
 * (`w480webp`, `w960avif`, `og`, …). Never throws: any failure yields
 * fewer (or no) variants and the original upload proceeds as before.
 */
export type CoverVariantBlobs = Partial<
  Record<"w480webp" | "w960webp" | "w480avif" | "w960avif" | "og", Blob>
>;

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  if (typeof canvas.toBlob !== "function") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob && blob.type === type ? blob : null), type, quality);
  });
}

/**
 * Decode `file` and encode every variant the browser can. The blob's
 * declared type is checked against the requested one because some
 * browsers silently substitute PNG for an unencodable WebP/AVIF.
 */
export async function generateCoverVariantBlobs(file: Blob): Promise<CoverVariantBlobs> {
  const blobs: CoverVariantBlobs = {};
  if (typeof createImageBitmap !== "function") {
    return blobs;
  }
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" } as ImageBitmapOptions);
  } catch {
    try {
      bitmap = await createImageBitmap(file);
    } catch {
      return blobs;
    }
  }
  try {
    const plan = planCoverVariants(bitmap.width, bitmap.height);
    const encodeAtWidth = async (width: number, type: "image/webp" | "image/avif", quality: number) => {
      const height = Math.round((bitmap.height * width) / bitmap.width);
      const canvas = new OffscreenCanvas(width, height);
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        return null;
      }
      ctx.drawImage(bitmap, 0, 0, width, height);
      const blob = await (async () => {
        if (typeof canvas.convertToBlob === "function") {
          try {
            const converted = await canvas.convertToBlob({ type, quality });
            return converted.type === type ? converted : null;
          } catch {
            return null;
          }
        }
        return null;
      })();
      return blob ?? canvasToBlob(canvas as unknown as HTMLCanvasElement, type, quality);
    };
    for (const width of plan.widths) {
      const webp = await encodeAtWidth(width, "image/webp", 0.82);
      if (webp) {
        blobs[width === 480 ? "w480webp" : "w960webp"] = webp;
      }
      const avif = await encodeAtWidth(width, "image/avif", 0.6);
      if (avif) {
        blobs[width === 480 ? "w480avif" : "w960avif"] = avif;
      }
    }
    // og:image: center-crop to 1200×630 (planCoverVariants), JPEG for
    // the widest social-scraper compatibility.
    const ogCanvas = new OffscreenCanvas(COURSE_COVER_OG_WIDTH, COURSE_COVER_OG_HEIGHT);
    const ogCtx = ogCanvas.getContext("2d");
    if (ogCtx) {
      const { sx, sy, sw, sh } = plan.ogSource;
      ogCtx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, COURSE_COVER_OG_WIDTH, COURSE_COVER_OG_HEIGHT);
      const og =
        (await canvasToBlob(ogCanvas as unknown as HTMLCanvasElement, "image/jpeg", 0.85)) ??
        (typeof ogCanvas.convertToBlob === "function"
          ? await ogCanvas.convertToBlob({ type: "image/jpeg", quality: 0.85 }).catch(() => null)
          : null);
      if (og) {
        blobs.og = og;
      }
    }
  } catch {
    // Variants are best-effort; the original upload proceeds alone.
  } finally {
    bitmap.close?.();
  }
  return blobs;
}
