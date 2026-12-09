// `next/link` stand-in for `node --test`: the real `Link` needs the Next
// router context, but component tests only need anchor rendering —
// `href`, `className`, and children pass straight through to an `<a>`.
import { createElement, type AnchorHTMLAttributes, type ReactNode } from "react";

export default function Link({
  href,
  prefetch,
  children,
  ...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  // Surfaced as `data-prefetch` so tests can assert the prefetch
  // convention (SIG-1728) without a real router: "false" | "true" |
  // "auto" | "null" (the Link default passed explicitly).
  prefetch?: boolean | "auto" | null;
  children: ReactNode;
}) {
  return createElement(
    "a",
    { href, ...(prefetch !== undefined ? { "data-prefetch": String(prefetch) } : {}), ...props },
    children,
  );
}
