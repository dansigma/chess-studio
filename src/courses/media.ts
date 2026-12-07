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
  "i",
);

/** Site-relative path of an uploaded cover (the stored `cover_url` shape). */
export const COURSE_COVER_PATH_RE = new RegExp(
  `^/media/course-covers/${COURSE_ID_PATTERN}/[0-9a-f]{64}\\.(jpg|png|webp)$`,
  "i",
);

/** SIG-1695: the uploaded-cover path when `value` is exactly one, else null. */
export function uploadedCourseCoverPath(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? "";
  return COURSE_COVER_PATH_RE.test(trimmed) ? trimmed : null;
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
