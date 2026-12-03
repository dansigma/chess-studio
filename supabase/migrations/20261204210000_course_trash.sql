-- SIG-1652: author trash. Deleted lines and chapters stay recoverable for 30
-- days (purged by the app on save). A dedicated column keeps them out of
-- courses.chapters, so the outline, course_content, course_stats and the
-- position index never see them. Existing column-level grants (SIG-1120) leave
-- new columns unreadable by anon/authenticated; only the service role reads it.
alter table public.courses
  add column if not exists trash jsonb not null default '[]'::jsonb;
