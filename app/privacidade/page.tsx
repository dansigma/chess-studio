import type { Metadata } from "next";
import { PRIVACY_EN, PRIVACY_PT } from "@/src/lib/legal/privacy";
import { LegalDocument } from "@/src/site/LegalDocument";
import { buildPageMetadata } from "@/src/site/page-metadata";

export const metadata: Metadata = buildPageMetadata({
  title: "Política de Privacidade",
  description: "Como o Xadrez Digital trata dados pessoais, conforme a LGPD.",
  path: "/privacidade",
});

export default function PrivacyPage() {
  return <LegalDocument pt={PRIVACY_PT} en={PRIVACY_EN} />;
}
