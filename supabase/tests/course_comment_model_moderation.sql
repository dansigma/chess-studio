-- SIG-1662: model moderation for course line comments — no direct authenticated
-- inserts, service_role inserts with rate-limit trigger, author sees own
-- model-hidden comment with held=true, peers don't, report-hidden stays invisible
-- to author, and students cannot read moderation_* or needs_review columns.
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/course_comment_model_moderation.sql
-- Everything is rolled back at the end.

begin;

insert into auth.users (id)
values
  ('16620000-0000-4000-8000-000000000001'), -- author of course
  ('16620000-0000-4000-8000-000000000002'), -- student 1 (comment writer)
  ('16620000-0000-4000-8000-000000000003'); -- student 2 (peer)

insert into public.profiles (id, role)
values
  ('16620000-0000-4000-8000-000000000001', 'student'),
  ('16620000-0000-4000-8000-000000000002', 'student'),
  ('16620000-0000-4000-8000-000000000003', 'student')
on conflict (id) do update set role = excluded.role;

insert into public.courses (id, slug, title, summary, color, theme, chapters, access_tier, status, created_by)
values (
  '16620000-0000-4000-8000-000000000101', 'sig-1662-course', 'Model Moderation', '', 'white', 'openings',
  '[{"id":"ch1","title":"One","variations":[{"id":"l1","title":"Line 1","pgn":"1. e4 e5"}]}]',
  'free', 'published', '16620000-0000-4000-8000-000000000001'
);

create or replace function pg_temp.as_role(role_name text, user_id text) returns void
language plpgsql as $$
begin
  execute format('set local role %I', role_name);
  perform set_config('request.jwt.claims', case when user_id is null then '{}' else jsonb_build_object('sub', user_id)::text end, true);
end;
$$;

do $$
declare
  course_id uuid := '16620000-0000-4000-8000-000000000101';
  s1 text := '16620000-0000-4000-8000-000000000002';
  s2 text := '16620000-0000-4000-8000-000000000003';
  model_hidden_id uuid;
  report_hidden_id uuid;
  approved_id uuid;
  rec record;
  n integer;
  i integer;
begin
  -- 1. Authenticated cannot insert directly.
  perform pg_temp.as_role('authenticated', s1);
  begin
    insert into public.course_comments (course_id, variation_id, body)
    values (course_id, 'l1', 'Direct insert attempt');
    raise exception 'authenticated direct insert was allowed';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- 2. Service role insert with explicit user_id works, and rate-limit trigger applies.
  set local role service_role;
  insert into public.course_comments (
    course_id, variation_id, user_id, body, hidden, hidden_at, hidden_reason,
    moderation_label, moderation_score, moderation_model, needs_review
  )
  values (
    course_id, 'l1', s1::uuid, 'Buy cheap chess coins!', true, now(), 'model',
    'spam', 0.96, 'microsoft/microsoft-decision-1', false
  )
  returning id into model_hidden_id;

  insert into public.course_comments (
    course_id, variation_id, user_id, body, hidden, hidden_at, hidden_reason
  )
  values (
    course_id, 'l1', s1::uuid, 'Hidden by reports', true, now(), 'reports'
  )
  returning id into report_hidden_id;

  insert into public.course_comments (
    course_id, variation_id, user_id, body, needs_review,
    moderation_label, moderation_score, moderation_model
  )
  values (
    course_id, 'l1', s1::uuid, 'Mata o bispo em f7!', false,
    'ok', 0.02, 'microsoft/microsoft-decision-1'
  )
  returning id into approved_id;

  -- Fill up to 10 total comments for s1 in the last hour (already 3 above + 7 more).
  for i in 4..10 loop
    insert into public.course_comments (course_id, variation_id, user_id, body)
    values (course_id, 'l1', s1::uuid, format('Extra %s', i));
  end loop;

  begin
    insert into public.course_comments (course_id, variation_id, user_id, body)
    values (course_id, 'l1', s1::uuid, 'Eleventh comment');
    raise exception '11th service_role insert in an hour was allowed';
  exception when raise_exception then
    if sqlerrm <> 'rate_limited' then
      raise exception 'expected rate_limited, got: % (%)', sqlerrm, sqlstate;
    end if;
  end;
  reset role;

  -- 3. Author sees own model-hidden comment with held=true, and does NOT see report-hidden comment.
  perform pg_temp.as_role('authenticated', s1);
  select * into rec from public.course_comments_list(course_id, 'l1') where id = model_hidden_id;
  if rec.id is null or not rec.held or not rec.hidden or not rec.mine then
    raise exception 'author did not see model-hidden comment with held=true: %', rec;
  end if;

  select * into rec from public.course_comments_list(course_id, 'l1') where id = approved_id;
  if rec.id is null or rec.held or rec.hidden then
    raise exception 'approved comment should have held=false and hidden=false: %', rec;
  end if;

  select count(*) into n from public.course_comments_list(course_id, 'l1') where id = report_hidden_id;
  if n <> 0 then
    raise exception 'report-hidden comment visible to its author';
  end if;
  reset role;

  -- 4. Another student does NOT see the model-hidden comment.
  perform pg_temp.as_role('authenticated', s2);
  select count(*) into n from public.course_comments_list(course_id, 'l1') where id = model_hidden_id;
  if n <> 0 then
    raise exception 'model-hidden comment visible to another student in list';
  end if;
  select count(*) into n from public.course_comments where id = model_hidden_id;
  if n <> 0 then
    raise exception 'model-hidden comment visible to another student in table';
  end if;

  -- 5. Students cannot read moderation_label, moderation_score, moderation_model, or needs_review.
  begin
    execute 'select moderation_label from public.course_comments limit 1';
    raise exception 'authenticated could read moderation_label';
  exception when insufficient_privilege then null;
  end;
  begin
    execute 'select moderation_score from public.course_comments limit 1';
    raise exception 'authenticated could read moderation_score';
  exception when insufficient_privilege then null;
  end;
  begin
    execute 'select moderation_model from public.course_comments limit 1';
    raise exception 'authenticated could read moderation_model';
  exception when insufficient_privilege then null;
  end;
  begin
    execute 'select needs_review from public.course_comments limit 1';
    raise exception 'authenticated could read needs_review';
  exception when insufficient_privilege then null;
  end;
  reset role;
end $$;

rollback;
