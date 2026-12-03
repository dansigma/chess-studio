begin;

insert into auth.users (id) values
  ('16440000-0000-4000-8000-000000000001'),
  ('16440000-0000-4000-8000-000000000002');

insert into public.courses (id, slug, title, status, color, chapters) values
  ('16440000-0000-4000-8000-000000000101', 'sig-1644-free', 'Stats', 'published', 'white', $json$
    [
      {"id":"ch1","title":"First","variations":[
        {"id":"sig1644-v1","title":"Main","priority":true,"quickstart":true,
         "pgn":"[Event \"Ignore this tag\"]\n\n1.e4 {Control the center [%cal Ge2e4]} (1.d4 {Another option}) e5 $1 2.Nf3 *"},
        {"id":"sig1644-v2","title":"From FEN","kind":"trainable",
         "pgn":"[FEN \"4k3/8/8/8/8/8/8/4K3 b - - 0 1\"]\n\n1... Kf7 *"}
      ]},
      {"id":"ch2","title":"Notes","variations":[
        {"id":"sig1644-v3","title":"Notes","kind":"informational","priority":true,
         "pgn":"{Peças bem colocadas} *"}
      ]}
    ]
  $json$::jsonb);
insert into public.courses (id, slug, title, status, color, access_tier) values
  ('16440000-0000-4000-8000-000000000102', 'sig-1644-restricted', 'Restricted', 'published', 'white', 'premium'),
  ('16440000-0000-4000-8000-000000000103', 'sig-1644-draft', 'Draft', 'draft', 'white', 'free');

do $$
declare
  actual jsonb;
begin
  select stats into actual from public.courses where slug = 'sig-1644-free';
  if actual is distinct from '{"trainable":2,"informational":1,"priority":1,"quickstart":1,"averageDepth":1,"instructionWords":8}'::jsonb then
    raise exception 'Unexpected course stats: %', actual;
  end if;
  update public.courses set chapters = '[]' where slug = 'sig-1644-free';
  if (select stats ->> 'trainable' from public.courses where slug = 'sig-1644-free') <> '0' then
    raise exception 'Stats did not refresh after a content edit';
  end if;
end;
$$;

insert into public.course_move_progress (user_id, course_key, data)
values ('16440000-0000-4000-8000-000000000001', '16440000-0000-4000-8000-000000000102', '{"moves":{"one":{}}}');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"16440000-0000-4000-8000-000000000001"}', true);

do $$
begin
  begin
    perform public.save_course_rating('16440000-0000-4000-8000-000000000101', 5, 'No progress');
    raise exception 'Rating without progress was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.save_course_rating('16440000-0000-4000-8000-000000000102', 5, 'No access');
    raise exception 'Rating without access was accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;

insert into public.course_move_progress (user_id, course_key, data)
values ('16440000-0000-4000-8000-000000000001', '16440000-0000-4000-8000-000000000101', '{"moves":{"one":{}}}');
select public.save_course_rating('16440000-0000-4000-8000-000000000101', 5, ' First review ');
select public.save_course_rating('16440000-0000-4000-8000-000000000101', 4, ' Updated review ');

reset role;
update public.courses
set chapters = '[{"id":"ch1","title":"One","variations":[{"id":"sig1644-v1","title":"Line","pgn":"1.e4 e5"}]}]'
where slug = 'sig-1644-free';
insert into public.course_progress (user_id, variation_id, step)
values ('16440000-0000-4000-8000-000000000002', 'sig1644-v1', 1);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"16440000-0000-4000-8000-000000000002"}', true);

do $$
begin
  if exists (select 1 from public.course_ratings) then
    raise exception 'Another student can read a private rating row';
  end if;
  update public.course_ratings set stars = 1;
  if found then
    raise exception 'Another student edited a private rating row';
  end if;
  begin
    perform public.save_course_rating('16440000-0000-4000-8000-000000000101', 6, null);
    raise exception 'Rating outside the allowed range was accepted';
  exception when check_violation then null;
  end;
end;
$$;

select public.save_course_rating('16440000-0000-4000-8000-000000000101', 5, '   ');

set local role anon;
select set_config('request.jwt.claims', '{}', true);

do $$
declare
  rated uuid := '16440000-0000-4000-8000-000000000101';
  unrated uuid := '16440000-0000-4000-8000-000000000102';
  draft uuid := '16440000-0000-4000-8000-000000000103';
begin
  if not exists (select 1 from public.course_rating_summaries(array[rated]) where count = 2 and average = 4.5) then
    raise exception 'Expected the mean of two unique student ratings';
  end if;
  if not exists (select 1 from public.course_rating_summaries(array[unrated]) where count = 0 and average is null) then
    raise exception 'Expected a zero count and no average';
  end if;
  if exists (select 1 from public.course_rating_summaries(array[draft])) then
    raise exception 'Draft course exposed in public ratings';
  end if;
  if (select array_agg(review) from public.course_reviews(rated)) is distinct from array['Updated review'] then
    raise exception 'Public review list should show the updated text and omit blank reviews';
  end if;
  begin
    perform stars from public.course_ratings;
    raise exception 'Anonymous direct read of student ratings was allowed';
  exception when insufficient_privilege then null;
  end;
end;
$$;

rollback;
