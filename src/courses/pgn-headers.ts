// SIG-1717: source PGN headers stripped from published course content.
// A chapter line imported from a third party often carries [Site "..."],
// [Event ...], [White ...] etc. naming its origin; publishing those texts
// to students exposes that origin in lesson HTML and in Studio. Published
// content therefore keeps only [FEN]/[SetUp] (the position setup) and drops
// every other leading tag line. The stripping is purely textual over the
// leading tag block: movetext, comments and NAGs after it stay byte-for-byte
// (re-exporting through exportPgn would rewrite formatting). Author reads
// keep the original PGNs — only published writes and the public lesson
// parser (parseContentChapters) strip.
import type { CourseChapter } from "./types";

const TAG_LINE = /^\s*\[([A-Za-z0-9_]+)\s+"((?:\\.|[^"\\])*)"\]\s*$/;

type LeadingTag = { name: string; value: string };

function scanLeadingTags(pgn: string): { tags: LeadingTag[]; keptTagLines: string[]; movetextLines: string[]; sawTag: boolean } {
  const lines = pgn.split("\n");
  const tags: LeadingTag[] = [];
  const keptTagLines: string[] = [];
  let sawTag = false;
  let index = 0;
  for (; index < lines.length; index++) {
    const rawLine = lines[index];
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (line.trim() === "") continue;
    const match = TAG_LINE.exec(line);
    if (!match) break;
    sawTag = true;
    const value = match[2].replace(/\\(.)/g, "$1");
    tags.push({ name: match[1], value });
    const lowered = match[1].toLowerCase();
    if (lowered === "fen" || lowered === "setup") keptTagLines.push(rawLine);
  }
  return { tags, keptTagLines, movetextLines: lines.slice(index), sawTag };
}

/** Remove every leading PGN tag line except FEN/SetUp, preserving the movetext byte-for-byte. */
export function stripSourcePgnHeaders(pgn: string): string {
  const { keptTagLines, movetextLines, sawTag } = scanLeadingTags(pgn);
  if (!sawTag) return pgn;
  const lines = [...keptTagLines];
  if (keptTagLines.length > 0 && movetextLines.length > 0) lines.push("");
  lines.push(...movetextLines);
  return lines.join("\n");
}

/** The `[Site "..."]` value of the leading tag block, or null when absent. */
export function pgnSiteHeader(pgn: string): string | null {
  const { tags } = scanLeadingTags(pgn);
  const site = tags.find((tag) => tag.name.toLowerCase() === "site");
  return site ? site.value : null;
}

const OWN_DOMAIN = "xadrez.digital";

/**
 * Whether a Site header value names a third party: anything other than our
 * own domain (with/without www, protocol, userinfo, port or path) and
 * other than "Studio", which our own export writes (see exportPgn).
 * Placeholders ("", "?", "-") name nobody.
 */
export function isThirdPartySite(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed === "?" || trimmed === "-") return false;
  if (trimmed.toLowerCase() === "studio") return false;
  // Strip scheme, then any "userinfo@" authority prefix (up to the last "@"
  // before the first path/query/fragment delimiter) BEFORE splitting the
  // host — otherwise "https://user:pass@xadrez.digital/..." would split at
  // the credentials' ":" and misread "user" as the host.
  const authority = trimmed
    .toLowerCase()
    .replace(/^\/+/, "")
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, "")
    .split(/[\s/?#]/)[0];
  const hostPort = authority.includes("@") ? authority.slice(authority.lastIndexOf("@") + 1) : authority;
  const host = hostPort
    .split(":")[0]
    .replace(/\.$/, "")
    .replace(/^www\./, "");
  return host !== OWN_DOMAIN && !host.endsWith(`.${OWN_DOMAIN}`);
}

/** Whether the PGN's leading Site header names a third-party site (SIG-1717). */
export function hasThirdPartySite(pgn: string): boolean {
  const site = pgnSiteHeader(pgn);
  return site !== null && isThirdPartySite(site);
}

/** Strip source headers from every line PGN in a chapter list (published writes / public reads). */
export function stripSourceHeadersFromChapters(chapters: readonly CourseChapter[]): CourseChapter[] {
  return chapters.map((chapter) => {
    let changed = false;
    const variations = chapter.variations.map((variation) => {
      const pgn = stripSourcePgnHeaders(variation.pgn);
      if (pgn === variation.pgn) return variation;
      changed = true;
      return { ...variation, pgn };
    });
    return changed ? { ...chapter, variations } : chapter;
  });
}
