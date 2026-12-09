-- SIG-1688: admin course dashboard study milestones.
--
-- Per-student first train / first review timestamps from the append-only
-- study events recorded by SIG-1687, so the dashboard funnel can separate
-- students who only read from those who actually trained and came back to
-- review. Service-role-only, like admin_course_students /
-- admin_course_purchases (20261204220000_admin_course_dashboard.sql): the
-- server action checks the admin role first, then calls this function;
-- course_study_events itself stays insert-only for students with no read
-- policy at all.

create or replace function public.admin_course_study_milestones(p_course_id uuid)
returns table (
  user_id uuid,
  first_train_at timestamptz,
  first_review_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    e.user_id,
    min(e.created_at) filter (where e.mode = 'train') as first_train_at,
    min(e.created_at) filter (where e.mode = 'review') as first_review_at
  from public.course_study_events e
  where e.course_id = p_course_id
  group by e.user_id
  order by e.user_id;
$$;

revoke execute on function public.admin_course_study_milestones(uuid) from public, anon, authenticated;
grant execute on function public.admin_course_study_milestones(uuid) to service_role;

notify pgrst, 'reload schema';
