import type { Metadata } from "next";
import { PuzzleDashboard } from "@/src/puzzles/Dashboard";

export const metadata: Metadata = {
  title: "Puzzles",
  description: "Tática ranqueada, problema do dia, sequências e rush de 3 minutos.",
};

export default function PuzzlesPage() {
  return <PuzzleDashboard />;
}
