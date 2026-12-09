// SIG-1710: shared per-page metadata for public routes — canonical URL
// plus a complete Open Graph/Twitter block on the apex host.
//
// vinext (like Next.js) merges metadata shallowly per top-level key: a
// page's `openGraph`/`twitter` object REPLACES the layout's entirely.
// Every public page must therefore carry the full social block itself;
// this helper is the one place that block is built.
//
// Two traps this helper guards against:
// - `images` must be OMITTED (no key at all — not `undefined`, not `[]`)
//   when a page has no image of its own. vinext only falls back to the
//   file-based `app/opengraph-image.png` when `openGraph` has no own
//   `images` property (hasOwnProperty check in file-based-metadata).
// - No `alternates.languages`: the same URL serves pt-BR and English
//   (the switch is client-side), so there is no hreflang to declare.

import type { Metadata } from "next";
import { SITE_NAME } from "@/src/site/sections";
import { SITE_URL } from "@/src/site/sitemap";

export const PAGE_LOCALE = "pt_BR" as const;

/** Meta descriptions longer than this are truncated (word-aware, with …). */
export const MAX_META_DESCRIPTION_LENGTH = 160;

/** A social image with optional dimensions/type (OG `og:image:width` etc.). */
export type PageMetadataImage = {
  url: string;
  width?: number;
  height?: number;
  type?: string;
  alt?: string;
};

export type PageMetadataInput = {
  /** Short page title; the root layout template appends `· Xadrez Digital`. */
  title: string;
  description: string;
  /** Canonical path (query string/hash are stripped). */
  path: string;
  /**
   * Social images (absolute or site-relative; resolved against
   * `metadataBase`). Omit — or pass an empty list — to inherit the
   * default `app/opengraph-image.png`.
   */
  images?: readonly (string | PageMetadataImage)[];
};

/** Clean canonical path for `path`: drops any query string and fragment. */
export function cleanCanonicalPath(path: string): string {
  return new URL(path, SITE_URL).pathname;
}

function truncateDescription(description: string): string {
  const text = description.replace(/\s+/g, " ").trim();
  if (text.length <= MAX_META_DESCRIPTION_LENGTH) {
    return text;
  }
  const cut = text.slice(0, MAX_META_DESCRIPTION_LENGTH - 1);
  const lastSpace = cut.lastIndexOf(" ");
  const head = (lastSpace > MAX_META_DESCRIPTION_LENGTH / 2 ? cut.slice(0, lastSpace) : cut).trimEnd();
  return `${head}…`;
}

export function buildPageMetadata({ title, description, path, images }: PageMetadataInput): Metadata {
  const canonicalPath = cleanCanonicalPath(path);
  const url = `${SITE_URL}${canonicalPath}`;
  const descriptionText = truncateDescription(description);
  const imageList = images && images.length > 0 ? [...images] : null;
  return {
    title,
    description: descriptionText,
    alternates: {
      canonical: url,
    },
    openGraph: {
      title,
      description: descriptionText,
      url,
      siteName: SITE_NAME,
      locale: PAGE_LOCALE,
      type: "website",
      ...(imageList ? { images: imageList } : {}),
    },
    twitter: {
      card: "summary_large_image",
      ...(imageList ? { images: imageList } : {}),
    },
  };
}
