import { courseCoverSrcSet, courseImageUrl, uploadedCourseCoverParts } from "../media";

/**
 * SIG-1730: a course cover with responsive variants. Uploaded covers
 * (R2, SIG-1695) render a <picture> with AVIF then WebP srcsets derived
 * from the cover key (see media.ts) and the original as the <img>
 * fallback; external https covers render the plain original URL.
 * Returns null when there is no usable cover — the caller renders
 * CourseCoverFallback.
 *
 * `priority` is only for an above-the-fold cover (eager + high fetch
 * priority); everything else lazy-loads so below-the-fold cards (the
 * landing highlight, the catalog grid) never preload a 1024px JPEG
 * nobody has scrolled to yet.
 */
export function CourseCoverImg({
  coverUrl,
  sizes,
  priority = false,
  className,
  alt = "",
}: {
  coverUrl: string | null | undefined;
  sizes: string;
  priority?: boolean;
  className?: string;
  alt?: string;
}) {
  const src = courseImageUrl(coverUrl);
  if (!src) {
    return null;
  }
  const loading = priority ? "eager" : "lazy";
  const fetchPriority = priority ? "high" : undefined;
  if (!uploadedCourseCoverParts(src)) {
    // eslint-disable-next-line @next/next/no-img-element -- cover is an arbitrary user-supplied https URL; next/image would need a per-host remotePatterns allowlist
    return <img src={src} alt={alt} className={className} loading={loading} fetchPriority={fetchPriority} decoding="async" />;
  }
  const avifSrcSet = courseCoverSrcSet(src, "avif");
  const webpSrcSet = courseCoverSrcSet(src, "webp");
  return (
    <picture>
      {avifSrcSet ? <source type="image/avif" srcSet={avifSrcSet} sizes={sizes} /> : null}
      {webpSrcSet ? <source type="image/webp" srcSet={webpSrcSet} sizes={sizes} /> : null}
      <img
        src={src}
        alt={alt}
        className={className}
        loading={loading}
        fetchPriority={fetchPriority}
        decoding="async"
      />
    </picture>
  );
}
