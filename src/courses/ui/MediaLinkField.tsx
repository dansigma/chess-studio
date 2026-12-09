"use client";

import { useEffect, useRef, useState } from "react";
import { tCourseAdmin, type CourseAdminErrorKey } from "@/src/i18n/course-admin-strings";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { Button } from "@/src/studio/ui/Button";
import { FieldError, fieldControlProps, fieldErrorDomId } from "../FieldError";
import { validateMediaLink, type MediaLinkKind } from "../media-link";
import { generateCoverVariantBlobs } from "../generate-cover-variants";
import { MAX_COURSE_COVER_BYTES } from "../media";
import type { CourseField, LocatedError } from "../validate-draft";
import { VideoEmbed } from "./VideoEmbed";

const DEBOUNCE_MS = 300;

// SIG-1695: client-side pre-checks for fast feedback (the server re-checks
// size and sniffs the real type from magic bytes — it stays authoritative).
const COVER_UPLOAD_TYPES: ReadonlySet<string> = new Set(["image/jpeg", "image/png", "image/webp"]);

/** Server error keys the upload may surface; anything else becomes the generic failure. */
const COVER_UPLOAD_ERROR_KEYS: ReadonlySet<string> = new Set([
  "course.admin.error.coverUploadType",
  "course.admin.error.coverUploadTooLarge",
  "course.admin.error.coverUploadFailed",
  "course.admin.error.coverUploadUnavailable",
  "course.admin.error.coverUploadForbidden",
  "course.admin.error.signinRequired",
]);

/**
 * A link input with live validation and a preview of what the student will
 * see. For `kind="cover"` with a saved `courseId`, an upload button and
 * drop zone sit next to the link input (SIG-1695): the chosen image goes
 * to /api/course-media and the returned site-relative path becomes the
 * field value, so the author still saves the draft as usual.
 */
export function MediaLinkField({
  kind,
  field,
  label,
  value,
  onChange,
  placeholder,
  disabled = false,
  error,
  onRemove,
  courseId,
  debounceMs = DEBOUNCE_MS,
}: {
  kind: MediaLinkKind;
  field: CourseField;
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  disabled?: boolean;
  /** The save-time error, shown for this field when it points here. */
  error: LocatedError | null;
  /** Shows a Remover button (when there is a value) that clears the link. */
  onRemove?: () => void;
  /** SIG-1695: saved course id enabling cover upload; undefined disables it with a save-first hint. */
  courseId?: string;
  debounceMs?: number;
}) {
  const locale = usePreferencesStore((state) => state.locale);
  const [settled, setSettled] = useState(value);
  const [uploading, setUploading] = useState(false);
  const [uploadErrorKey, setUploadErrorKey] = useState<CourseAdminErrorKey | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), debounceMs);
    return () => clearTimeout(timer);
  }, [value, debounceMs]);

  const result = validateMediaLink(kind, debounceMs <= 0 ? value : settled);
  const savedError = error?.field === field;
  const liveError = !savedError && result.state === "invalid" ? result.errorKey : null;
  const control = fieldControlProps(field, error);
  const hasValue = value.trim().length > 0;
  const showUpload = kind === "cover" && !disabled;
  const canUpload = showUpload && Boolean(courseId) && !uploading;

  async function handleCoverFile(file: File | null | undefined) {
    if (!file || !courseId || uploading) {
      return;
    }
    setUploadErrorKey(null);
    // Some OS/browser pairs report an empty type for valid images; let the
    // server's magic-byte check decide then.
    if (file.type && !COVER_UPLOAD_TYPES.has(file.type)) {
      setUploadErrorKey("course.admin.error.coverUploadType");
      return;
    }
    if (file.size > MAX_COURSE_COVER_BYTES) {
      setUploadErrorKey("course.admin.error.coverUploadTooLarge");
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.set("courseId", courseId);
      form.set("file", file);
      // SIG-1730: responsive/OG variants, generated here because no
      // image encoder runs on Cloudflare Workers. Best-effort — a
      // browser that cannot encode WebP/AVIF just uploads the original.
      const variants = await generateCoverVariantBlobs(file).catch(() => ({}));
      for (const [field, blob] of Object.entries(variants)) {
        if (blob) {
          form.set(field, blob, field);
        }
      }
      const response = await fetch("/api/course-media", { method: "POST", body: form });
      if (!response.ok) {
        let key: CourseAdminErrorKey = "course.admin.error.coverUploadFailed";
        try {
          const body: unknown = await response.json();
          const serverKey = (body as { error?: unknown } | null)?.error;
          if (typeof serverKey === "string" && COVER_UPLOAD_ERROR_KEYS.has(serverKey)) {
            key = serverKey as CourseAdminErrorKey;
          }
        } catch {
          // Non-JSON error body: keep the generic failure message.
        }
        setUploadErrorKey(key);
        return;
      }
      const body: unknown = await response.json();
      const url = (body as { url?: unknown } | null)?.url;
      if (typeof url === "string" && url) {
        onChange(url);
      } else {
        setUploadErrorKey("course.admin.error.coverUploadFailed");
      }
    } catch {
      setUploadErrorKey("course.admin.error.coverUploadFailed");
    } finally {
      setUploading(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
    }
  }

  return (
    <div
      className={
        showUpload
          ? `block rounded-lg border border-dashed p-2 text-caption text-studio-muted transition-colors ${
              dragging ? "border-studio-accent bg-studio-hover" : "border-studio-border"
            }`
          : "block text-caption text-studio-muted"
      }
      aria-busy={uploading || undefined}
      onDragOver={
        showUpload
          ? (event) => {
              event.preventDefault();
              setDragging(true);
            }
          : undefined
      }
      onDragLeave={showUpload ? () => setDragging(false) : undefined}
      onDrop={
        showUpload
          ? (event) => {
              event.preventDefault();
              setDragging(false);
              void handleCoverFile(event.dataTransfer.files?.[0]);
            }
          : undefined
      }
    >
      <label>
        {label}
        <input
          {...control}
          aria-invalid={control["aria-invalid"] ?? (liveError ? true : undefined)}
          aria-describedby={control["aria-describedby"] ?? (liveError ? fieldErrorDomId(field) : undefined)}
          value={value}
          disabled={disabled || uploading}
          onChange={(event) => onChange(event.target.value)}
          placeholder={placeholder}
          className="mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
        />
      </label>
      <FieldError field={field} error={error} locale={locale} />
      {liveError ? (
        <p id={fieldErrorDomId(field)} role="alert" className="mt-1 text-caption text-studio-warning-fg">
          {tCourseAdmin(locale, liveError)}
        </p>
      ) : null}
      {uploadErrorKey ? (
        <p role="alert" className="mt-1 text-caption text-studio-warning-fg">
          {tCourseAdmin(locale, uploadErrorKey)}
        </p>
      ) : null}
      {result.state === "valid" && result.kind === "cover" ? (
        // eslint-disable-next-line @next/next/no-img-element -- author-supplied https cover or uploaded /media path, same as the catalog card
        <img
          src={result.url}
          alt={tCourseAdmin(locale, "course.admin.media.coverPreview")}
          className="mt-2 aspect-video w-full max-w-md rounded-xl border border-studio-border object-cover"
        />
      ) : null}
      {result.state === "valid" && result.kind === "video" ? <VideoEmbed url={result.url} title={label} /> : null}
      {showUpload ? (
        <>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              aria-label={tCourseAdmin(locale, "course.admin.media.upload")}
              className="hidden"
              disabled={!canUpload}
              onChange={(event) => void handleCoverFile(event.target.files?.[0])}
            />
            <Button
              variant="secondary"
              disabled={!canUpload}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading
                ? tCourseAdmin(locale, "course.admin.media.uploading")
                : hasValue
                  ? tCourseAdmin(locale, "course.admin.media.replace")
                  : tCourseAdmin(locale, "course.admin.media.upload")}
            </Button>
            {onRemove && hasValue ? (
              <Button variant="ghost" disabled={uploading} onClick={onRemove}>
                {tCourseAdmin(locale, "course.admin.media.remove")}
              </Button>
            ) : null}
            <span className="text-caption text-studio-faint">
              {tCourseAdmin(locale, "course.admin.media.coverHint")}
            </span>
            <span className="text-caption text-studio-faint">{tCourseAdmin(locale, "course.admin.media.drop")}</span>
          </div>
          {!courseId ? (
            <p className="mt-1 text-caption text-studio-faint">{tCourseAdmin(locale, "course.admin.media.saveFirst")}</p>
          ) : null}
        </>
      ) : onRemove && hasValue && !disabled ? (
        <div className="mt-2">
          <Button variant="ghost" onClick={onRemove}>
            {tCourseAdmin(locale, "course.admin.media.remove")}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
