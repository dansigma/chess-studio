import type { Metadata } from "next";
import { SiteFooter } from "@/src/site/SiteFooter";
import { SiteHeader } from "@/src/site/SiteHeader";
import { SharedBoardView } from "@/src/studio/SharedBoardView";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function SharedBoardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  // SIG-1743: the shared viewer wears the same site header/footer now;
  // SIG-1724 will rebuild the viewer itself around this shell.
  return (
    <div className="min-h-full bg-studio-bg text-studio-fg">
      <SiteHeader />
      <SharedBoardView key={token} token={token} />
      <SiteFooter />
    </div>
  );
}
