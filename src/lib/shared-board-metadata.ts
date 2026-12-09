// SIG-1724: metadata policy for the public shared-board page, extracted from
// the page component so the branch policy is unit-testable (same pattern as
// src/courses/course-metadata.ts).
//
// A live link gets a full social block titled with the game's players (or
// the snapshot title when the PGN has no real names), but stays noindex: a
// shared link is a bearer URL people paste into chats, not a landing page.
// A missing link gets the noindex "unavailable" title and no social block,
// mirroring the courses not-found branch. Server metadata cannot follow the
// visitor's client-side locale switch, so the fallback copy uses the site
// default (pt-BR), like the courses fallbacks.
import type { Metadata } from "next";
import { buildPageMetadata } from "@/src/site/page-metadata.ts";
import { sharedBoardDisplayTitle, type SharedBoardSnapshot } from "./shared-board-snapshot.ts";

const FALLBACK_TITLE = "Tabuleiro compartilhado indisponível";

const FALLBACK_DESCRIPTION =
  "Veja este tabuleiro compartilhado lance a lance: notação clicável, comentários e variações no Studio.";

export function sharedBoardPageMetadata(
  token: string,
  loaded: { status: "ok"; snapshot: SharedBoardSnapshot } | { status: "not_found" | "unavailable" },
): Metadata {
  if (loaded.status !== "ok") {
    return {
      title: FALLBACK_TITLE,
      robots: { index: false, follow: false },
      referrer: "no-referrer",
    };
  }
  return {
    ...buildPageMetadata({
      title: sharedBoardDisplayTitle(loaded.snapshot),
      description: FALLBACK_DESCRIPTION,
      path: `/shared/${encodeURIComponent(token)}`,
    }),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}
