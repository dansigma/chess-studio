"use client";

import Link from "next/link";
import { useState, type ComponentProps } from "react";

// SIG-1728: links to the heavy app routes (/studio, /puzzles) must not
// prefetch on load, so a first visit to a public page does not download
// the Studio/puzzles bundles. Prefetching starts on intent (hover,
// focus, or touch) instead: flipping `prefetch` from false to the
// default re-enables the viewport prefetch in next/link (and vinext's
// shim, which honors prefetch={false} for viewport prefetching).
type HoverPrefetchLinkProps = Omit<ComponentProps<typeof Link>, "prefetch">;

export function HoverPrefetchLink({
  onMouseEnter,
  onFocus,
  onTouchStart,
  ...props
}: HoverPrefetchLinkProps) {
  const [active, setActive] = useState(false);
  const activate = () => setActive(true);

  return (
    <Link
      {...props}
      prefetch={active ? null : false}
      onMouseEnter={(event) => {
        onMouseEnter?.(event);
        activate();
      }}
      onFocus={(event) => {
        onFocus?.(event);
        activate();
      }}
      onTouchStart={(event) => {
        onTouchStart?.(event);
        activate();
      }}
    />
  );
}
