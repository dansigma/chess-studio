-- SIG-1648: course community — comments per line, anonymous most-missed moves,
-- opt-in leaderboard.
--
-- Privacy decisions (also in src/lib/legal/privacy.ts):
--   * Comments are tied to the account but the API never returns the author's
--     user id, e-mail or any name: readers only get "mine", "author" flags.
--     Private notes are readable by their writer only (not even admins).
--   * Most-missed moves are aggregated server-side from the per-move progress
--     JSON. A move is reported only when at least 3 distinct students missed
--     it (threshold below), and only (move key, students, mistakes) leave the
--     database — never who.
--   * The leaderboard is OPT-IN (LGPD): a student appears only after creating a
--     row in course_leaderboard_members with a pseudonym they chose. Deleting
--     the row (opt-out) removes them from every ranking immediately.

-- ---------------------------------------------------------------- helpers

-- Progress JSON is client-written, so it can hold anything. These helpers
-- never raise on malformed values; a bad row cannot break a shared aggregate.
create function private.json_int(p_value jsonb, p_cap integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(p_value) = 'number'
      then least(greatest(floor((p_value #>> '{}')::numeric), 0), p_cap)::integer
    else 0
  end;
$$;

create function private.safe_timestamptz(p_value text)
returns timestamptz
language plpgsql
stable
set search_path = ''
as $$
begin
  return p_value::timestamptz;
exception when others then
  return null;
end;
$$;

revoke all on function private.json_int(jsonb, integer), private.safe_timestamptz(text)
  from public, anon, authenticated;

-- Lets the invoker policies and list function check that the line exists
-- without reading the (column-gated) chapters.
create function public.course_has_line(p_course_id uuid, p_variation_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.courses c
    cross join lateral jsonb_array_elements(c.outline) as chapter
    cross join lateral jsonb_array_elements(chapter -> 'variations') as line
    where c.id = p_course_id and line ->> 'id' = p_variation_id
  );
$$;

-- True when the user wrote the course (owner) or is a co-author. Callable by
-- students with access only; it cannot be used to enumerate authors because the
-- API never returns user ids.
create function public.is_course_author(p_course_id uuid, p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and public.can_access_course(p_course_id)
    and exists (
      select 1 from public.courses c
      where c.id = p_course_id
        and (
          c.created_by = p_user_id
          or exists (
            select 1 from public.course_members m
            where m.course_id = c.id and m.user_id = p_user_id and m.role = 'coauthor'
          )
        )
    );
$$;

revoke all on function public.course_has_line(uuid, text), public.is_course_author(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.course_has_line(uuid, text), public.is_course_author(uuid, uuid)
  to authenticated;

-- ---------------------------------------------------------------- comments

create table public.course_comments (
  id uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses (id) on delete cascade,
  variation_id text not null check (char_length(variation_id) between 1 and 128),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  is_private boolean not null default false,
  hidden boolean not null default false,
  hidden_at timestamptz,
  created_at timestamptz not null default now()
);
create index course_comments_line_idx on public.course_comments (course_id, variation_id, created_at desc);
create index course_comments_user_idx on public.course_comments (user_id);

create table public.course_comment_reports (
  comment_id uuid not null references public.course_comments (id) on delete cascade,
  reporter_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  created_at timestamptz not null default now(),
  primary key (comment_id, reporter_id)
);
create index course_comment_reports_reporter_idx on public.course_comment_reports (reporter_id);

alter table public.course_comments enable row level security;
alter table public.course_comment_reports enable row level security;

-- Readable: own non-hidden comments (private notes included); public comments
-- of a course the student can access, unless hidden; admins read everything
-- that is not a private note.
create policy course_comments_select on public.course_comments
  for select to authenticated
  using (
    (not hidden and user_id = (select auth.uid()))
    or (not hidden and not is_private and public.can_access_course(course_id))
    or (
      not is_private
      and exists (
        select 1 from public.profiles p
        where p.id = (select auth.uid()) and p.role = 'admin'
      )
    )
  );

create policy course_comments_insert on public.course_comments
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and not hidden
    and public.can_access_course(course_id)
    and public.course_has_line(course_id, variation_id)
  );

-- Writers edit the text of their own comment; hiding goes through the admin
-- function below (column grants keep hidden/is_private immutable here).
create policy course_comments_update_own on public.course_comments
  for update to authenticated
  using (user_id = (select auth.uid()) and not hidden)
  with check (user_id = (select auth.uid()) and not hidden);

create policy course_comments_delete_own on public.course_comments
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- Reports: any user who can see a public comment of someone else may report it.
create policy course_comment_reports_select on public.course_comment_reports
  for select to authenticated
  using (
    reporter_id = (select auth.uid())
    or exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

create policy course_comment_reports_insert on public.course_comment_reports
  for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and exists (
      select 1 from public.course_comments c
      where c.id = comment_id and not c.is_private and c.user_id <> (select auth.uid())
    )
  );

revoke all on public.course_comments, public.course_comment_reports from public, anon, authenticated;
grant select on public.course_comments, public.course_comment_reports to authenticated;
grant insert (course_id, variation_id, body, is_private) on public.course_comments to authenticated;
grant update (body) on public.course_comments to authenticated;
grant delete on public.course_comments to authenticated;
grant insert (comment_id) on public.course_comment_reports to authenticated;
-- Schema probe columns (scripts/check-supabase-schema.mjs); no anon policy, so
-- anon sees zero rows.
grant select (id) on public.course_comments to anon;
grant select (comment_id) on public.course_comment_reports to anon;

-- Comments of one line with author flags, without user ids. Invoker: RLS
-- decides which rows the caller may see.
create function public.course_comments_list(p_course_id uuid, p_variation_id text)
returns table (
  id uuid,
  body text,
  is_private boolean,
  hidden boolean,
  created_at timestamptz,
  mine boolean,
  is_author boolean,
  reported boolean,
  report_count bigint
)
language sql
stable
set search_path = ''
as $$
  select c.id, c.body, c.is_private, c.hidden, c.created_at,
    c.user_id = (select auth.uid()),
    public.is_course_author(c.course_id, c.user_id),
    exists (
      select 1 from public.course_comment_reports r
      where r.comment_id = c.id and r.reporter_id = (select auth.uid())
    ),
    -- Report rows are visible to admins only (plus each reporter's own row).
    (select count(*) from public.course_comment_reports r where r.comment_id = c.id)
  from public.course_comments c
  where c.course_id = p_course_id and c.variation_id = p_variation_id
  order by c.created_at desc, c.id
  limit 100;
$$;

create function public.report_course_comment(p_comment_id uuid)
returns void
language sql
set search_path = ''
as $$
  insert into public.course_comment_reports (comment_id) values (p_comment_id)
  on conflict do nothing;
$$;

-- Admins hide or restore a comment; hidden comments disappear for everyone else.
create function public.moderate_course_comment(p_comment_id uuid, p_hidden boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  ) then
    raise exception 'admin only' using errcode = '42501';
  end if;
  update public.course_comments
  set hidden = p_hidden, hidden_at = case when p_hidden then now() end
  where id = p_comment_id;
end;
$$;

revoke all on function public.course_comments_list(uuid, text), public.report_course_comment(uuid),
  public.moderate_course_comment(uuid, boolean) from public, anon, authenticated;
grant execute on function public.course_comments_list(uuid, text), public.report_course_comment(uuid),
  public.moderate_course_comment(uuid, boolean) to authenticated;

-- ------------------------------------------------------- most-missed moves

create index if not exists course_move_progress_course_key_idx
  on public.course_move_progress (course_key);

-- Anonymous mistakes per move of a line. Threshold: a move is returned only
-- when at least 3 distinct students missed it, so a small class cannot be
-- de-anonymised. Only (move key, students, mistakes) leave the database; the
-- per-student cap (50) keeps a single account from skewing the total.
create function public.course_missed_moves(p_course_id uuid, p_variation_id text)
returns table (move_key text, students integer, mistakes bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select k.key, count(*)::integer, sum(k.n)::bigint
  from (
    select distinct p.user_id, mk as key,
      private.json_int(p.data -> 'moves' -> mk -> 'mistakeCount', 50) as n
    from public.course_move_progress p
    cross join lateral jsonb_array_elements_text(
      case when jsonb_typeof(p.data -> 'lines' -> p_variation_id) = 'array'
        then p.data -> 'lines' -> p_variation_id else '[]'::jsonb end
    ) as mk
    where p.course_key = p_course_id::text
      and (select auth.uid()) is not null
      and public.can_access_course(p_course_id)
  ) k
  where k.n > 0
  group by k.key
  having count(*) >= 3
  order by 3 desc, 2 desc, 1
  limit 10;
$$;

revoke all on function public.course_missed_moves(uuid, text) from public, anon, authenticated;
grant execute on function public.course_missed_moves(uuid, text) to authenticated;

-- ------------------------------------------------------------ leaderboard

-- Opt-in: a row exists only for students who joined, with a pseudonym they
-- chose. Never filled automatically.
create table public.course_leaderboard_members (
  user_id uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  nickname text not null check (char_length(btrim(nickname)) between 2 and 24),
  joined_at timestamptz not null default now()
);

alter table public.course_leaderboard_members enable row level security;

create policy course_leaderboard_members_select_own on public.course_leaderboard_members
  for select to authenticated using (user_id = (select auth.uid()));
create policy course_leaderboard_members_insert_own on public.course_leaderboard_members
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy course_leaderboard_members_update_own on public.course_leaderboard_members
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy course_leaderboard_members_delete_own on public.course_leaderboard_members
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.course_leaderboard_members from public, anon, authenticated;
grant select on public.course_leaderboard_members to authenticated;
grant insert (nickname) on public.course_leaderboard_members to authenticated;
grant update (nickname) on public.course_leaderboard_members to authenticated;
grant delete on public.course_leaderboard_members to authenticated;
grant select (user_id) on public.course_leaderboard_members to anon;

-- Points per opted-in student, for a course or one chapter. All time: 1 point
-- per learned move plus 1 per review level reached (capped at 10). Week/month
-- (last 7 / 30 days): 1 point per move learned or reviewed in the window,
-- from `lastReviewedAt`. Progress is self-reported by the client, so this is a
-- friendly ranking, not a prize basis. Returns the top 20 plus the caller.
create function public.course_leaderboard(p_course_id uuid, p_chapter_id text, p_period text)
returns table (place bigint, nickname text, points bigint, mine boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_since timestamptz;
begin
  if p_period not in ('week', 'month', 'all') then
    raise exception 'invalid period' using errcode = '22023';
  end if;
  if (select auth.uid()) is null or not public.can_access_course(p_course_id) then
    return;
  end if;
  v_since := case p_period
    when 'week' then now() - interval '7 days'
    when 'month' then now() - interval '30 days'
  end;
  return query
  with entrants as (
    select p.user_id, p.data, lm.nickname
    from public.course_move_progress p
    join public.course_leaderboard_members lm on lm.user_id = p.user_id
    where p.course_key = p_course_id::text
  ),
  line_ids as (
    select line ->> 'id' as id
    from public.courses c
    cross join lateral jsonb_array_elements(c.outline) as chapter
    cross join lateral jsonb_array_elements(chapter -> 'variations') as line
    where c.id = p_course_id
      and (p_chapter_id is null or chapter ->> 'id' = p_chapter_id)
  ),
  move_keys as (
    select distinct e.user_id, mk as key
    from entrants e
    cross join line_ids l
    cross join lateral jsonb_array_elements_text(
      case when jsonb_typeof(e.data -> 'lines' -> l.id) = 'array'
        then e.data -> 'lines' -> l.id else '[]'::jsonb end
    ) as mk
  ),
  scored as (
    select e.user_id, e.nickname,
      coalesce(sum(
        case
          when coalesce(jsonb_typeof(e.data -> 'moves' -> k.key), '') <> 'object' then 0
          when p_period = 'all'
            then 1 + private.json_int(e.data -> 'moves' -> k.key -> 'reviewLevel', 10)
          when private.safe_timestamptz(e.data -> 'moves' -> k.key ->> 'lastReviewedAt') >= v_since then 1
          else 0
        end
      ), 0)::bigint as pts
    from entrants e
    left join move_keys k on k.user_id = e.user_id
    group by e.user_id, e.nickname
  ),
  ranked as (
    select (rank() over (order by s.pts desc))::bigint as pl, s.nickname as nick, s.pts,
      s.user_id = (select auth.uid()) as me
    from scored s
    where s.pts > 0
  )
  select r.pl, r.nick, r.pts, r.me
  from ranked r
  where r.pl <= 20 or r.me
  order by r.pl, r.nick;
end;
$$;

revoke all on function public.course_leaderboard(uuid, text, text) from public, anon, authenticated;
grant execute on function public.course_leaderboard(uuid, text, text) to authenticated;

notify pgrst, 'reload schema';
