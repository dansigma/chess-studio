alter table public.courses
  add column elo_best_min integer,
  add column elo_best_max integer,
  add column author_title text check (char_length(author_title) <= 80),
  add column author_rating integer check (author_rating between 0 and 3500),
  add column author_photo_url text check (char_length(author_photo_url) <= 2048),
  add column stats jsonb not null default '{}'::jsonb,
  add constraint courses_best_elo_range check (
    (elo_best_min is null and elo_best_max is null)
    or (elo_best_min is not null and elo_best_max is not null
      and elo_min is not null and elo_max is not null
      and elo_min <= elo_best_min and elo_best_min <= elo_best_max and elo_best_max <= elo_max)
  );

grant select (elo_best_min, elo_best_max, author_title, author_rating, author_photo_url, stats)
  on public.courses to anon, authenticated;

-- Saved lines are validated PGN. Count main-line plies and all instructional
-- comments, including comments in alternatives. Tags, NAGs and drawing
-- directives do not contribute to the totals.
create function private.course_line_stats(pgn text, student_color text)
returns table (student_moves integer, words integer)
language plpgsql
immutable
set search_path = ''
as $$
declare
  token text;
  branch_depth integer := 0;
  white_to_move boolean := coalesce(
    (regexp_match(pgn, '(?m)^\s*\[FEN\s+"[^" ]+\s+([wb])\s'))[1] = 'w', true
  );
begin
  student_moves := 0;
  words := 0;
  for token in
    select match[1]
    from regexp_matches(pgn,
      '(?m)(^%[^\r\n]*|^\s*\[[A-Za-z0-9_]+\s+"(?:[^"\\]|\\.)*"\s*\]|\{[^}]*\}|;[^\r\n]*|[()]|\$[0-9]+|[0-9]+\.+|[^\s.{}();$]+)', 'g'
    ) as match
  loop
    case
      when left(token, 1) in ('{', ';') then
        words := words + regexp_count(
          regexp_replace(token, '\[%[^]]*\]', ' ', 'g'),
          '[[:alnum:]]+([''’‐-][[:alnum:]]+)*'
        );
      when token = '(' then branch_depth := branch_depth + 1;
      when token = ')' then branch_depth := greatest(branch_depth - 1, 0);
      when branch_depth = 0 and token ~ '^(?:(?:[KQRBN]?[a-h1-8]{0,2}x?[a-h][1-8](?:=?[QRBN])?)|[O0]-[O0](?:-[O0])?|--|Z0)[+#?!]*$' then
        if white_to_move = (student_color = 'white') then
          student_moves := student_moves + 1;
        end if;
        white_to_move := not white_to_move;
      else null;
    end case;
  end loop;
  return next;
end;
$$;

create function private.course_stats(chapters jsonb, student_color text)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'trainable', count(*) filter (where trainable),
    'informational', count(*) filter (where not trainable),
    'priority', count(*) filter (where trainable and variation -> 'priority' = 'true'::jsonb),
    'quickstart', count(*) filter (where trainable and variation -> 'quickstart' = 'true'::jsonb),
    'averageDepth', round(avg(student_moves) filter (where trainable), 1),
    'instructionWords', coalesce(sum(words), 0)
  )
  from jsonb_array_elements(chapters) as chapter
  cross join lateral jsonb_array_elements(chapter -> 'variations') as variation
  cross join lateral (select variation ->> 'kind' is distinct from 'informational' as trainable) as kind
  cross join lateral private.course_line_stats(coalesce(variation ->> 'pgn', ''), student_color);
$$;

create function private.sync_course_stats()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.stats := private.course_stats(new.chapters, new.color);
  return new;
end;
$$;

revoke all on function private.course_line_stats(text, text), private.course_stats(jsonb, text),
  private.sync_course_stats() from public, anon, authenticated;

create trigger courses_sync_stats
  before insert or update of chapters, color on public.courses
  for each row execute function private.sync_course_stats();

update public.courses set stats = private.course_stats(chapters, color);

create table public.course_ratings (
  course_id uuid not null references public.courses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  stars integer not null check (stars between 1 and 5),
  review text check (char_length(review) <= 1000),
  updated_at timestamptz not null default now(),
  primary key (course_id, user_id)
);

alter table public.course_ratings enable row level security;

-- Recent progress is keyed by course and moves. Legacy progress is keyed
-- by variation, so match those IDs against the course's public outline.
create function public.can_rate_course(p_course_id uuid)
returns boolean
language sql
stable
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and public.can_access_course(p_course_id)
    and exists (
      select 1 from public.courses c
      where c.id = p_course_id and c.status = 'published'
      and (
        exists (
          select 1 from public.course_move_progress p
          where p.user_id = (select auth.uid()) and p.course_key = c.id::text
            and jsonb_typeof(p.data -> 'moves') = 'object'
            and p.data -> 'moves' <> '{}'::jsonb
        )
        or exists (
          select 1 from jsonb_array_elements(c.outline) as chapter
          cross join lateral jsonb_array_elements(chapter -> 'variations') as line
          join public.course_progress p on p.variation_id = line ->> 'id'
          where p.user_id = (select auth.uid()) and (p.step > 0 or p.learned)
            and (p.course_id is null or p.course_id = c.id)
        )
      )
    );
$$;

create policy course_ratings_select_own on public.course_ratings
  for select to authenticated using (user_id = (select auth.uid()));
create policy course_ratings_insert_own on public.course_ratings
  for insert to authenticated with check (
    user_id = (select auth.uid()) and public.can_rate_course(course_id)
  );
create policy course_ratings_update_own on public.course_ratings
  for update to authenticated using (
    user_id = (select auth.uid()) and public.can_rate_course(course_id)
  ) with check (
    user_id = (select auth.uid()) and public.can_rate_course(course_id)
  );

revoke all on public.course_ratings from public, anon, authenticated;
grant select on public.course_ratings to authenticated;
grant insert (course_id, stars, review, updated_at), update (stars, review, updated_at)
  on public.course_ratings to authenticated;

-- PostgREST upsert ordinarily updates the conflict key too. Keep key updates
-- out of client grants by writing through this invoker RPC.
create function public.save_course_rating(p_course_id uuid, p_stars integer, p_review text)
returns void
language sql
set search_path = ''
as $$
  insert into public.course_ratings (course_id, stars, review)
  values (p_course_id, p_stars, nullif(btrim(p_review), ''))
  on conflict (course_id, user_id) do update
    set stars = excluded.stars, review = excluded.review, updated_at = now();
$$;

create function public.course_rating_summaries(p_course_ids uuid[])
returns table (course_id uuid, average numeric, count bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, round(avg(r.stars), 1), count(r.stars)
  from public.courses c
  left join public.course_ratings r on r.course_id = c.id
  where c.status = 'published' and c.id = any(p_course_ids)
  group by c.id;
$$;

-- Profiles have no public display name. Return review text without account
-- identifiers or private profile metadata.
create function public.course_reviews(p_course_id uuid)
returns table (stars integer, review text)
language sql
stable
security definer
set search_path = ''
as $$
  select r.stars, r.review
  from public.course_ratings r
  join public.courses c on c.id = r.course_id
  where c.id = p_course_id and c.status = 'published' and nullif(btrim(r.review), '') is not null
  order by r.updated_at desc, r.user_id
  limit 10;
$$;

revoke all on function public.can_rate_course(uuid), public.save_course_rating(uuid, integer, text),
  public.course_rating_summaries(uuid[]), public.course_reviews(uuid) from public, anon, authenticated;
grant execute on function public.can_rate_course(uuid), public.save_course_rating(uuid, integer, text) to authenticated;
grant execute on function public.course_rating_summaries(uuid[]), public.course_reviews(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
