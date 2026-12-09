import type { Metadata } from "next";
import { PuzzleDashboard } from "@/src/puzzles/Dashboard";
import { buildPageMetadata } from "@/src/site/page-metadata";

export const metadata: Metadata = buildPageMetadata({
  title: "Exercícios",
  description: "Tática ranqueada, exercício do dia, sequências e rush de 3 minutos.",
  path: "/puzzles",
});

export default function PuzzlesPage() {
  return <PuzzleDashboard />;
}
