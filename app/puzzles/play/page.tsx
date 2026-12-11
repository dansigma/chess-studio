import { Suspense } from "react";
import type { Metadata } from "next";
import { PuzzleTrainer } from "@/src/puzzles/Trainer";
import { TrainerShell, TrainerSkeleton } from "@/src/puzzles/TrainerSkeleton";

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
        // SIG-1779: shared h-dvh TrainerShell (header + skeleton + footer)
        // matches the hydrated trainer by construction so first paint shows
        // the final geometry and 100cqh on lg+ matches with no layout jump.
        // No boardTheme/locale props: neutral colours and the preferences
        // store locale, so this fallback never imports the Studio store.
        <TrainerShell>
          <TrainerSkeleton />
        </TrainerShell>
      }
    >
      <PuzzleTrainer />
    </Suspense>
  );
}
