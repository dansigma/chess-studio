import { Suspense } from "react";
import type { Metadata } from "next";
import { PuzzleTrainer } from "@/src/puzzles/Trainer";

export const metadata: Metadata = {
  title: "Exercícios",
  description: "Tática ranqueada, exercício do dia, sequências e rush de 3 minutos.",
  // SIG-1711: duplicates the /puzzles title and has thin content — keep it
  // out of the index but let crawlers follow its links.
  robots: { index: false, follow: true },
};

export default function PuzzlePlayPage() {
  return (
    <Suspense fallback={<div className="min-h-dvh bg-studio-bg" />}>
      <PuzzleTrainer />
    </Suspense>
  );
}
