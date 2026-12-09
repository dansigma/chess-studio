import type { Metadata } from "next";
import { StudioShell } from "@/src/studio/StudioShell";
import { buildPageMetadata } from "@/src/site/page-metadata";

export const metadata: Metadata = buildPageMetadata({
  title: "Studio",
  description:
    "Análise de xadrez com tabuleiro, engine, notação, explorador de aberturas, cursos e exercícios.",
  path: "/studio",
});

export default function StudioPage() {
  return <StudioShell />;
}
