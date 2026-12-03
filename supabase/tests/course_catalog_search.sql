begin;

insert into auth.users (id) values ('16450000-0000-4000-8000-000000000001');

insert into public.courses (id, slug, title, status, color, chapters, access_tier, position_keys)
select
  id, slug, 'Catalog search', status, 'white',
  '[{"id":"chapter","title":"Chapter","variations":[{"id":"line","title":"Line","pgn":"1. e4 *"}]}]'::jsonb,
  'premium', array['rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -']
from (values
  ('16450000-0000-4000-8000-000000000101'::uuid, 'sig-1645-published', 'published'),
  ('16450000-0000-4000-8000-000000000102'::uuid, 'sig-1645-draft', 'draft'),
  ('16450000-0000-4000-8000-000000000103'::uuid, 'sig-1645-archived', 'archived')
) as fixtures(id, slug, status);

insert into public.course_enrollments (user_id, course_id) values
  ('16450000-0000-4000-8000-000000000001', '16450000-0000-4000-8000-000000000101'),
  ('16450000-0000-4000-8000-000000000001', '16450000-0000-4000-8000-000000000102');

set local role anon;
select set_config('request.jwt.claims', '{}', true);

do $$
declare
  published uuid := '16450000-0000-4000-8000-000000000101';
  draft uuid := '16450000-0000-4000-8000-000000000102';
  target text := 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -';
begin
  if public.courses_with_position(target) is distinct from array[published] then
    raise exception 'Position search should return only the published course ID';
  end if;
  if public.courses_with_position(replace(target, ' b ', ' w ')) is distinct from array[]::uuid[] then
    raise exception 'Position search ignored side to move';
  end if;
  if (select count from public.course_enrollment_counts(array[published, draft])) is distinct from 1::bigint then
    raise exception 'Enrollment aggregate should only return the published count';
  end if;
  if exists (select 1 from public.course_content where course_id = published) then
    raise exception 'Position match exposed gated PGN';
  end if;
  begin
    perform chapters from public.courses where id = published;
    raise exception 'Anonymous direct read of PGN was allowed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform position_keys from public.courses where id = published;
    raise exception 'Anonymous direct read of the position index was allowed';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;
update public.courses
set chapters = '[]', position_keys = '{}'
where slug = 'sig-1645-published';
set local role anon;

do $$
begin
  if cardinality(public.courses_with_position('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq -')) <> 0 then
    raise exception 'Position search retained removed content';
  end if;
end;
$$;

rollback;
