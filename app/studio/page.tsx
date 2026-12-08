import type { Metadata } from "next";
import { StudioShell } from "@/src/studio/StudioShell";

export const metadata: Metadata = {
  title: "Studio",
  description:
    "Análise de xadrez com tabuleiro, engine, notação, explorador de aberturas, cursos e puzzles.",
};

export default function StudioPage() {
  return <StudioShell />;
}
