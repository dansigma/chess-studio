-- SIG-1665: public display name for course comments and leaderboard.
-- Each student chooses a public display name (2-24 chars) stored in
-- public.public_profiles and moderated via /api/public-profile (service_role).
-- `course_comments.user_id` is revoked from authenticated SELECT so students
-- can never correlate comments to auth user ids.

create table public.public_profiles (
  user_id uuid primary key references auth.users (id) on delete cascade default auth.uid(),
  display_name text not null check (char_length(btrim(display_name)) between 2 and 24),
  updated_at timestamptz not null default now()
);

alter table public.public_profiles enable row level security;

create policy public_profiles_select_own on public.public_profiles
  for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.public_profiles from public, anon, authenticated;
grant select on public.public_profiles to authenticated;
grant select (user_id) on public.public_profiles to anon;

-- Migrate existing opted-in leaderboard nicknames to public_profiles.
insert into public.public_profiles (user_id, display_name)
select user_id, btrim(nickname)
from public.course_leaderboard_members
where char_length(btrim(nickname)) between 2 and 24
on conflict (user_id) do nothing;

-- Leaderboard membership becomes pure opt-in; display name lives in public_profiles.
revoke insert, update on public.course_leaderboard_members from authenticated;
drop policy if exists course_leaderboard_members_update_own on public.course_leaderboard_members;
drop policy if exists course_leaderboard_members_insert_own on public.course_leaderboard_members;
create policy course_leaderboard_members_insert_own on public.course_leaderboard_members
  for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.public_profiles pp
      where pp.user_id = (select auth.uid())
    )
  );

alter table public.course_leaderboard_members drop column nickname;
grant insert (user_id) on public.course_leaderboard_members to authenticated;

create or replace function public.course_leaderboard(p_course_id uuid, p_chapter_id text, p_period text)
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
    select p.user_id, p.data, pp.display_name as nickname
    from public.course_move_progress p
    join public.course_leaderboard_members lm on lm.user_id = p.user_id
    join public.public_profiles pp on pp.user_id = lm.user_id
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

-- Replace course_comments_list with SECURITY DEFINER so it can join public_profiles
-- without exposing user_id or allowing direct reads of other users' public_profiles.
drop function public.course_comments_list(uuid, text);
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
  report_count bigint,
  held boolean,
  author_name text
)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.body, c.is_private, c.hidden, c.created_at,
    c.user_id = (select auth.uid()),
    public.is_course_author(c.course_id, c.user_id),
    exists (
      select 1 from public.course_comment_reports r
      where r.comment_id = c.id and r.reporter_id = (select auth.uid())
    ),
    case
      when exists (
        select 1 from public.profiles p
        where p.id = (select auth.uid()) and p.role = 'admin'
      ) then (select count(*) from public.course_comment_reports r where r.comment_id = c.id)
      else (select count(*) from public.course_comment_reports r where r.comment_id = c.id and r.reporter_id = (select auth.uid()))
    end,
    (c.hidden and c.hidden_reason = 'model' and c.user_id = (select auth.uid())),
    pp.display_name
  from public.course_comments c
  left join public.public_profiles pp on pp.user_id = c.user_id
  where c.course_id = p_course_id
    and c.variation_id = p_variation_id
    and (select auth.uid()) is not null
    and (
      (c.user_id = (select auth.uid()) and (not c.hidden or c.hidden_reason = 'model'))
      or (not c.hidden and not c.is_private and public.can_access_course(c.course_id))
      or (
        not c.is_private
        and exists (
          select 1 from public.profiles p
          where p.id = (select auth.uid()) and p.role = 'admin'
        )
      )
    )
  order by c.created_at desc, c.id
  limit 100;
$$;

revoke all on function public.course_comments_list(uuid, text) from public, anon, authenticated;
grant execute on function public.course_comments_list(uuid, text) to authenticated;

-- Revoke user_id from authenticated column SELECT grant on course_comments.
revoke select on public.course_comments from authenticated;
grant select (
  id, course_id, variation_id, body, is_private,
  hidden, hidden_at, hidden_reason, created_at
) on public.course_comments to authenticated;

-- The reports insert policy read course_comments.user_id as the reporter, which
-- the column grant above no longer allows. Check through a definer helper.
create function public.course_comment_reportable(p_comment_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.course_comments c
    where c.id = p_comment_id
      and not c.is_private
      and c.user_id <> (select auth.uid())
  );
$$;

revoke all on function public.course_comment_reportable(uuid) from public, anon, authenticated;
grant execute on function public.course_comment_reportable(uuid) to authenticated;

drop policy course_comment_reports_insert on public.course_comment_reports;
create policy course_comment_reports_insert on public.course_comment_reports
  for insert to authenticated
  with check (
    reporter_id = (select auth.uid())
    and public.course_comment_reportable(comment_id)
  );

notify pgrst, 'reload schema';
