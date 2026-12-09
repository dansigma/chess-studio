import type { Metadata } from "next";
import { cache } from "react";
import { notFound } from "next/navigation";
import { SiteFooter } from "@/src/site/SiteFooter";
import { SiteHeader } from "@/src/site/SiteHeader";
import { SharedBoardView } from "@/src/studio/SharedBoardView";
import { sharedBoardPageMetadata } from "@/src/lib/shared-board-metadata";
import { loadSharedBoardSnapshot } from "@/src/lib/shared-board-server";

// SIG-1724: the shared page resolves the snapshot on the server so an
// unknown/revoked/expired token answers a real 404 (the branded not-found
// boundary) instead of a 200 shell, and the title/OG can name the game's
// players. Only the lookup-failure case falls back to the client-side fetch
// in SharedBoardView (e.g. a server without Supabase configured).
export const dynamic = "force-dynamic";

// One lookup per request, shared by generateMetadata and the page render.
const loadSnapshot = cache(loadSharedBoardSnapshot);

export async function generateMetadata({ params }: { params: Promise<{ token: string }> }): Promise<Metadata> {
  const { token } = await params;
  return sharedBoardPageMetadata(token, await loadSnapshot(token));
}

export default async function SharedBoardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const loaded = await loadSnapshot(token);
  if (loaded.status === "not_found") {
    notFound();
  }
  return (
    <div className="min-h-full bg-studio-bg text-studio-fg">
      <SiteHeader />
      {loaded.status === "ok" ? (
        <SharedBoardView key={token} token={token} initialSnapshot={loaded.snapshot} />
      ) : (
        <SharedBoardView key={token} token={token} />
      )}
      <SiteFooter />
    </div>
  );
}
