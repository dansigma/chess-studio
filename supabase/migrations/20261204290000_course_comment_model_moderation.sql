-- SIG-1662: pre-publication OpenRouter Decisions moderation for public course
-- line comments. Direct client inserts are removed so every comment goes
-- through the server route (service_role); authors see their own model-held
-- comments (never report/admin-hidden ones), and moderation metadata columns
-- are never readable by students.

alter table public.course_comments
  add column moderation_label text,
  add column moderation_score real,
  add column moderation_model text,
  add column needs_review boolean not null default false;

-- Direct inserts now happen only via the server route (service_role).
-- Restrict authenticated SELECT to safe columns so students can never read
-- moderation_label, moderation_score, moderation_model, or needs_review.
revoke select, insert on public.course_comments from authenticated;
grant select (
  id, course_id, variation_id, user_id, body, is_private,
  hidden, hidden_at, hidden_reason, created_at
) on public.course_comments to authenticated;

drop policy if exists course_comments_insert on public.course_comments;

-- Editing would let a student swap an approved text for spam without going
-- through the model. No screen edits comments, so remove the path entirely.
revoke update on public.course_comments from authenticated;
drop policy if exists course_comments_update_own on public.course_comments;

drop policy if exists course_comments_select on public.course_comments;
create policy course_comments_select on public.course_comments
  for select to authenticated
  using (
    (user_id = (select auth.uid()) and (not hidden or hidden_reason = 'model'))
    or (not hidden and not is_private and public.can_access_course(course_id))
    or (
      not is_private
      and exists (
        select 1 from public.profiles p
        where p.id = (select auth.uid()) and p.role = 'admin'
      )
    )
  );

-- Recreate course_comments_list with `held` (author's own model-hidden comment).
-- Keeps security invoker so RLS continues to gate visibility.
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
  held boolean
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
    (select count(*) from public.course_comment_reports r where r.comment_id = c.id),
    (c.hidden and c.hidden_reason = 'model' and c.user_id = (select auth.uid()))
  from public.course_comments c
  where c.course_id = p_course_id and c.variation_id = p_variation_id
  order by c.created_at desc, c.id
  limit 100;
$$;

revoke all on function public.course_comments_list(uuid, text) from public, anon, authenticated;
grant execute on function public.course_comments_list(uuid, text) to authenticated;

notify pgrst, 'reload schema';
