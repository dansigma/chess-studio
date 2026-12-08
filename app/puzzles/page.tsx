import type { Metadata } from "next";
import { PuzzleDashboard } from "@/src/puzzles/Dashboard";
import { buildPageMetadata } from "@/src/site/page-metadata";

export const metadata: Metadata = buildPageMetadata({
  title: "Puzzles",
  description: "Tática ranqueada, problema do dia, sequências e rush de 3 minutos.",
  path: "/puzzles",
});

export default function PuzzlesPage() {
  return <PuzzleDashboard />;
}
