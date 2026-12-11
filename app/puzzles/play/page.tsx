import { Suspense } from "react";
import type { Metadata } from "next";
import { PuzzleTrainer } from "@/src/puzzles/Trainer";
import { TrainerSkeleton } from "@/src/puzzles/TrainerSkeleton";
import { SiteHeader } from "@/src/site/SiteHeader";
import { SiteFooter } from "@/src/site/SiteFooter";

export const metadata: Metadata = {
  title: "Exercícios",
  description: "Tática ranqueada, exercício do dia, sequências e rush de 3 minutos.",
  // SIG-1711: duplicates the /puzzles title and has thin content — keep it
  // out of the index but let crawlers follow its links.
  robots: { index: false, follow: true },
};

export default function PuzzlePlayPage() {
  return (
    <Suspense
      fallback={
        // SIG-1779: same h-dvh shell (header + skeleton + footer) as the
        // hydrated trainer, so the first paint already shows the trainer
        // layout at its final size and 100cqh on lg+ matches once hydrated.
        // No boardTheme/locale props: neutral colours and the preferences
        // store locale, so this fallback never imports the Studio store.
        <div className="flex h-dvh flex-col overflow-hidden bg-studio-bg">
          <SiteHeader />
          <TrainerSkeleton />
          <SiteFooter hideBelowLg />
        </div>
      }
    >
      <PuzzleTrainer />
    </Suspense>
  );
}
