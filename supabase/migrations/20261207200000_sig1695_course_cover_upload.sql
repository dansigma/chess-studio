-- SIG-1695: uploaded course covers live in R2 (MEDIA binding) and are
-- stored as site-relative paths /media/course-covers/<courseId>/<sha256>.<ext>;
-- https covers from allowlisted hosts are unchanged. The previous check
-- required every cover to look like https://%, which the relative path
-- would violate at save/publish time.

alter table public.courses
  drop constraint if exists courses_cover_url_https;

alter table public.courses
  add constraint courses_cover_url_https
  check (
    cover_url is null
    or (
      char_length(cover_url) between 8 and 2000
      and (
        cover_url like 'https://%'
        or cover_url ~ '^/media/course-covers/[0-9a-f-]{36}/[0-9a-f]{64}\.(jpg|png|webp)$'
      )
    )
  );
