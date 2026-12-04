-- SIG-1660: cheap anti-spam rules for course line comments.
--   1. Rate limit: max 10 comments (public or private) per rolling hour per user.
--   2. Link allowlist: refuse comments with links outside known chess sites.
--   3. Auto-hide: 3 distinct student reports hide a comment (hidden_reason = 'reports').

alter table public.course_comments
  add column hidden_reason text check (hidden_reason in ('admin', 'reports', 'model'));

-- Admins hide or restore a comment; record hidden_reason = 'admin' on hide and
-- clear it on restore.
create or replace function public.moderate_course_comment(p_comment_id uuid, p_hidden boolean)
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
  set hidden = p_hidden,
    hidden_at = case when p_hidden then now() end,
    hidden_reason = case when p_hidden then 'admin' else null end
  where id = p_comment_id;
end;
$$;

-- Single source of truth for allowed comment link domains (subdomains count).
create function private.course_comment_allowed_domains()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array[
    'xadrez.digital',
    'lichess.org',
    'chess.com',
    'fide.com',
    'youtube.com',
    'youtu.be'
  ]::text[];
$$;

-- Before insert on course_comments: enforce rolling-hour rate limit using
-- new.user_id (so future service-role inserts work too) and link allowlist.
create function private.course_comments_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_recent_count integer;
  v_host text;
  v_allowed text[] := private.course_comment_allowed_domains();
begin
  select count(*) into v_recent_count
  from public.course_comments c
  where c.user_id = new.user_id
    and c.created_at > now() - interval '1 hour';

  if v_recent_count >= 10 then
    raise exception 'rate_limited' using errcode = 'P0001';
  end if;

  for v_host in
    select distinct rtrim(lower(m[1]), '.')
    from (
      select regexp_matches(
        new.body,
        'https?://(?:[^\s/@?#]+@)?([a-z0-9-]+(?:\.[a-z0-9-]+)*)',
        'gi'
      ) as m
      union all
      select regexp_matches(
        new.body,
        -- Bare domains only count with a common TLD, so a missing space after a
        -- full stop ("Gostei muito.Obrigado") is not read as a link.
        '(?:^|[^a-z0-9.-])((?:[0-9-]*[a-z][a-z0-9-]*\.)+(?:com|net|org|br|io|gg|tv|me|info|xyz|co|ly|app|dev|site|online|link|club|shop|store|bet|live|biz|us|uk|pt|es|de|fr|ru|digital|be|to|cc|ai|gl|vip|top|win|click))(?=$|[^a-z0-9.-])',
        'gi'
      ) as m
    ) extracted
  loop
    if v_host = '' or not exists (
      select 1
      from unnest(v_allowed) as d
      where v_host = d or v_host like ('%.' || d)
    ) then
      raise exception 'links_not_allowed' using errcode = 'P0001';
    end if;
  end loop;

  return new;
end;
$$;

-- After insert on course_comment_reports: auto-hide once 3 distinct students
-- have reported the comment.
create function private.course_comment_reports_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_report_count bigint;
begin
  select count(distinct r.reporter_id) into v_report_count
  from public.course_comment_reports r
  where r.comment_id = new.comment_id;

  if v_report_count >= 3 then
    update public.course_comments
    set hidden = true,
      hidden_reason = 'reports',
      hidden_at = now()
    where id = new.comment_id
      and not hidden;
  end if;

  return null;
end;
$$;

revoke all on function
  private.course_comment_allowed_domains(),
  private.course_comments_before_insert(),
  private.course_comment_reports_after_insert()
  from public, anon, authenticated;

create trigger course_comments_enforce_rules
  before insert on public.course_comments
  for each row
  execute function private.course_comments_before_insert();

create trigger course_comment_reports_auto_hide
  after insert on public.course_comment_reports
  for each row
  execute function private.course_comment_reports_after_insert();

notify pgrst, 'reload schema';
