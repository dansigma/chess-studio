-- SIG-1765: deterministic fixture for the vinext smoke tests
-- (e2e-vinext/vinext-smoke.spec.ts). One published FREE course with a
-- single chapter/line, seeded into the local Supabase started by the
-- `vinext-smoke` CI job (same stack as the `migrations` job). The insert
-- goes through the privileged writer path, so the sync trigger populates
-- `outline` + `course_content` exactly like a published course in
-- production (see supabase/tests/can_access_course.sql for the shape).
-- Idempotent: re-running replaces the smoke course.

begin;

delete from public.courses where slug = 'vinext-smoke';

insert into public.courses (id, slug, title, summary, color, theme, chapters, access_tier, status, created_by)
values (
  '30000000-0000-0000-0000-000000000001',
  'vinext-smoke',
  'Vinext Smoke Course',
  'Deterministic seeded course for the vinext smoke tests.',
  'white',
  'openings',
  '[{"id":"ch1","title":"Smoke Chapter","variations":[{"id":"v1","title":"Smoke Line","pgn":"1. e4 e5 2. Nf3 Nc6"}]}]',
  'free',
  'published',
  null
);

commit;
