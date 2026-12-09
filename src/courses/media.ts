export type CourseVideo =
  | { kind: "youtube" | "vimeo"; src: string }
  | { kind: "file"; src: string };

const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

function httpsUrl(value: string | null | undefined): URL | null {
  const trimmed = value?.trim() ?? "";
  if (!trimmed || trimmed.length > 2000) {
    return null;
  }
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" || !url.hostname) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

// SIG-1695: an uploaded cover is stored in R2 and referenced by a
// site-relative path `/media/course-covers/<courseId>/<sha256>.<ext>` —
// never an absolute URL — so it works on localhost, previews and prod.
const COURSE_ID_PATTERN = "[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}";

/** R2 key of an uploaded cover: `course-covers/<courseId>/<sha256>.<ext>`. */
export const COURSE_COVER_KEY_RE = new RegExp(
  `^course-covers/${COURSE_ID_PATTERN}/[0-9a-f]{64}\\.(jpg|png|webp)$`,
);

/** Site-relative path of an uploaded cover (the stored `cover_url` shape). */
export const COURSE_COVER_PATH_RE = new RegExp(
  `^/media/course-covers/${COURSE_ID_PATTERN}/[0-9a-f]{64}\\.(jpg|png|webp)$`,
);

/** SIG-1695: the uploaded-cover path when `value` is exactly one, else null. */
export function uploadedCourseCoverPath(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return COURSE_COVER_PATH_RE.test(trimmed) ? trimmed : null;
}

// SIG-1730: optimized variants of an uploaded cover live next to the
// original in R2, with keys derived from its content hash —
// `course-covers/<courseId>/<sha256>-w480.webp`, `-w960.webp`,
// `-w480.avif`, `-w960.avif` and `-og.jpg` (the 1200×630 social image) —
// so the stored `cover_url` never changes and no migration is needed.
// Variants are generated in the admin's browser on upload (Canvas
// encode, since sharp cannot run on Cloudflare Workers) and for
// existing covers by scripts/backfill-course-cover-variants.mjs. They
// are best-effort: the media route falls back to the original bytes
// when a variant object is missing, and non-uploaded (external https)
// covers simply render the original URL with no srcset.

/** Widths (px) of the responsive WebP/AVIF variants of a cover. */
export const COURSE_COVER_VARIANT_WIDTHS = [480, 960] as const;

/** SIG-1730: the 1200×630 og:image variant of an uploaded cover. */
export const COURSE_COVER_OG_WIDTH = 1200;
export const COURSE_COVER_OG_HEIGHT = 630;

/** R2 key of a responsive variant: `course-covers/<courseId>/<sha256>-w<480|960>.<webp|avif>`. */
export const COURSE_COVER_VARIANT_KEY_RE = new RegExp(
  `^course-covers/${COURSE_ID_PATTERN}/[0-9a-f]{64}-w(480|960)\\.(webp|avif)$`,
);

/** R2 key of the og:image variant: `course-covers/<courseId>/<sha256>-og.jpg`. */
export const COURSE_COVER_OG_KEY_RE = new RegExp(
  `^course-covers/${COURSE_ID_PATTERN}/[0-9a-f]{64}-og\\.jpg$`,
);

/** Any key the media route may serve: original, responsive variant or og image. */
export const COURSE_COVER_MEDIA_KEY_RE = new RegExp(
  `^course-covers/${COURSE_ID_PATTERN}/[0-9a-f]{64}(\\.(jpg|png|webp)|-w(480|960)\\.(webp|avif)|-og\\.jpg)$`,
);

export type UploadedCourseCover = {
  courseId: string;
  sha256: string;
  extension: "jpg" | "png" | "webp";
  /** The site-relative path of the original (`cover_url` shape). */
  path: string;
};

/** SIG-1730: parts of an uploaded-cover path, else null (external covers have no variants). */
export function uploadedCourseCoverParts(value: string | null | undefined): UploadedCourseCover | null {
  const path = uploadedCourseCoverPath(value);
  if (!path) {
    return null;
  }
  const match = new RegExp(
    `^/media/course-covers/(${COURSE_ID_PATTERN})/([0-9a-f]{64})\\.(jpg|png|webp)$`,
  ).exec(path);
  if (!match) {
    return null;
  }
  return { courseId: match[1], sha256: match[2], extension: match[3] as UploadedCourseCover["extension"], path };
}

/** Site-relative path of a variant of an uploaded cover (`<sha>-w480.webp`, `<sha>-og.jpg`, …). */
export function courseCoverVariantPath(
  value: string | null | undefined,
  suffix: string,
): string | null {
  const parts = uploadedCourseCoverParts(value);
  if (!parts) {
    return null;
  }
  return `/media/course-covers/${parts.courseId}/${parts.sha256}-${suffix}`;
}

/**
 * SIG-1730: `srcset` of the `format` variants of an uploaded cover, or
 * null for external covers (which keep rendering their original URL).
 */
export function courseCoverSrcSet(
  value: string | null | undefined,
  format: "webp" | "avif",
): string | null {
  const parts = uploadedCourseCoverParts(value);
  if (!parts) {
    return null;
  }
  return COURSE_COVER_VARIANT_WIDTHS.map(
    (width) => `${courseCoverVariantPath(parts.path, `w${width}.${format}`)} ${width}w`,
  ).join(", ");
}

/** SIG-1730: the 1200×630 og:image of an uploaded cover (object form for OG/Twitter tags). */
export function courseCoverOgImage(
  value: string | null | undefined,
): { url: string; width: number; height: number; type: "image/jpeg" } | null {
  const url = courseCoverVariantPath(value, "og.jpg");
  if (!url) {
    return null;
  }
  return { url, width: COURSE_COVER_OG_WIDTH, height: COURSE_COVER_OG_HEIGHT, type: "image/jpeg" };
}

/**
 * SIG-1730: resize plan for a decoded cover — the variant widths strictly
 * below the source width (never upscale) plus the center-crop source
 * rectangle for the 1200×630 og:image.
 */
export function planCoverVariants(sourceWidth: number, sourceHeight: number): {
  widths: number[];
  ogSource: { sx: number; sy: number; sw: number; sh: number };
} {
  const widths = COURSE_COVER_VARIANT_WIDTHS.filter((width) => width < sourceWidth);
  const targetAspect = COURSE_COVER_OG_WIDTH / COURSE_COVER_OG_HEIGHT;
  let sw = sourceWidth;
  let sh = sourceWidth / targetAspect;
  if (sh > sourceHeight) {
    sh = sourceHeight;
    sw = sourceHeight * targetAspect;
  }
  sw = Math.floor(sw);
  sh = Math.floor(sh);
  return {
    widths: [...widths],
    ogSource: {
      sx: Math.floor((sourceWidth - sw) / 2),
      sy: Math.floor((sourceHeight - sh) / 2),
      sw,
      sh,
    },
  };
}

/** SIG-1730: true for AVIF bytes (ISO-BMFF `ftyp` box with an `avif`/`avis` brand). */
export function isAvifBytes(bytes: Uint8Array): boolean {
  if (bytes.length < 12) {
    return false;
  }
  const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]);
  return (
    bytes[4] === 0x66 && // f
    bytes[5] === 0x74 && // t
    bytes[6] === 0x79 && // y
    bytes[7] === 0x70 && // p
    (brand === "avif" || brand === "avis")
  );
}

export function courseImageUrl(value: string | null | undefined): string | null {
  return uploadedCourseCoverPath(value) ?? httpsUrl(value)?.toString() ?? null;
}

/** SIG-1695: upload cap for a course cover (5 MB), enforced client- and server-side. */
export const MAX_COURSE_COVER_BYTES = 5 * 1024 * 1024;

export type SniffedCoverImage = {
  contentType: "image/jpeg" | "image/png" | "image/webp";
  extension: "jpg" | "png" | "webp";
};

/**
 * SIG-1695: cover type from magic bytes only — never the declared
 * Content-Type or the file name, so an SVG/HTML renamed `.png` is rejected.
 */
export function sniffCourseCover(bytes: Uint8Array): SniffedCoverImage | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { contentType: "image/jpeg", extension: "jpg" };
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { contentType: "image/png", extension: "png" };
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x45 && // E
    bytes[10] === 0x42 && // B
    bytes[11] === 0x50 // P
  ) {
    return { contentType: "image/webp", extension: "webp" };
  }
  return null;
}

/** Hosts new course covers may come from at publish time. */
export const COURSE_COVER_HOSTS: ReadonlySet<string> = new Set(["images.unsplash.com"]);

/** Storage hostname derived from the configured Supabase URL (if any). */
function supabaseStorageHost(): string | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? process.env.SUPABASE_URL;
  if (!url) {
    return null;
  }
  try {
    const host = new URL(url).hostname;
    return host || null;
  } catch {
    return null;
  }
}

/**
 * Strict cover validator for the publish gate: an uploaded-cover path
 * (SIG-1695) or https + allowlisted host. `courseImageUrl` stays lenient
 * so existing published covers keep rendering.
 */
export function courseCoverUrl(value: string | null | undefined): string | null {
  const uploaded = uploadedCourseCoverPath(value);
  if (uploaded) {
    return uploaded;
  }
  const url = httpsUrl(value);
  if (!url) {
    return null;
  }
  const host = url.hostname.toLowerCase();
  if (COURSE_COVER_HOSTS.has(host)) {
    return url.toString();
  }
  const storageHost = supabaseStorageHost()?.toLowerCase();
  if (storageHost && (host === storageHost || host.endsWith(`.${storageHost.replace(/^\./, "")}`))) {
    return url.toString();
  }
  return null;
}

function youtubeId(url: URL): string | null {
  const host = url.hostname.replace(/^www\./, "").replace(/^m\./, "");
  if (host === "youtu.be") {
    const id = url.pathname.split("/").filter(Boolean)[0] ?? "";
    return YOUTUBE_ID.test(id) ? id : null;
  }
  if (host !== "youtube.com" && host !== "youtube-nocookie.com") {
    return null;
  }
  const fromQuery = url.searchParams.get("v");
  if (fromQuery && YOUTUBE_ID.test(fromQuery)) {
    return fromQuery;
  }
  const parts = url.pathname.split("/").filter(Boolean);
  const marker = parts[0];
  const id = parts[1] ?? "";
  if ((marker === "embed" || marker === "shorts") && YOUTUBE_ID.test(id)) {
    return id;
  }
  return null;
}

export function courseVideo(value: string | null | undefined): CourseVideo | null {
  const url = httpsUrl(value);
  if (!url) {
    return null;
  }
  const youtube = youtubeId(url);
  if (youtube) {
    return { kind: "youtube", src: `https://www.youtube-nocookie.com/embed/${youtube}` };
  }
  const host = url.hostname.replace(/^www\./, "");
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = url.pathname.split("/").filter(Boolean).find((part) => /^\d+$/.test(part));
    if (id) {
      return { kind: "vimeo", src: `https://player.vimeo.com/video/${id}` };
    }
  }
  if (/\.(mp4|webm)$/i.test(url.pathname)) {
    return { kind: "file", src: url.toString() };
  }
  return null;
}
