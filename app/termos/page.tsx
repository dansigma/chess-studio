import type { Metadata } from "next";
import { TERMS_EN, TERMS_PT } from "@/src/lib/legal/terms";
import { LegalDocument } from "@/src/site/LegalDocument";
import { buildPageMetadata } from "@/src/site/page-metadata";

export const metadata: Metadata = buildPageMetadata({
  title: "Termos de Uso",
  description: "Condições de uso do Xadrez Digital.",
  path: "/termos",
});

export default function TermsPage() {
  return <LegalDocument pt={TERMS_PT} en={TERMS_EN} />;
}
