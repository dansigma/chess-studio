-- SIG-1691: fingerprint of the course version submitted for review.
--
-- submitCourseForReview stores a SHA-256 of the normalised content in
-- review_hash when a course enters in_review, and approveCourse only
-- publishes when the queued hash still matches both this column and the
-- current row content. The column is cleared (null) whenever a course
-- leaves review by any other path (approve, reject, direct publish,
-- unpublish, archive, draft save).
--
-- Client access follows the courses column-grant pattern (SIG-1120):
-- anon/authenticated hold column-level SELECT grants on every public
-- column except chapters. review_hash is deliberately NOT granted:
-- new columns are invisible to session clients until granted, and the
-- explicit column revoke below keeps it ungranted at column level.
-- Writes stay service-role only exactly as for every other courses
-- column: no insert/update/delete policy exists for session clients,
-- so a client write attempt can affect no rows. Existing grants and
-- RLS policies are otherwise untouched.

alter table public.courses
  add column if not exists review_hash text;

revoke select (review_hash), insert (review_hash), update (review_hash) on public.courses from anon, authenticated;

notify pgrst, 'reload schema';
