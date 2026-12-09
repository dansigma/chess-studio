import type { Metadata } from "next";
import type { ReactNode } from "react";

// SIG-1711: the login and update-password pages are client components and
// cannot export metadata themselves; this layout covers both routes.
// SIG-1743: /login gets its own title ("Entrar · Xadrez Digital" via the
// root title template) instead of the generic site default.
export const metadata: Metadata = {
  title: "Entrar",
  robots: { index: false, follow: false },
};

export default function LoginLayout({ children }: { children: ReactNode }) {
  return children;
}
