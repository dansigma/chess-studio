import type { Metadata } from "next";
import { SharedBoardView } from "@/src/studio/SharedBoardView";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function SharedBoardPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <SharedBoardView key={token} token={token} />;
}
