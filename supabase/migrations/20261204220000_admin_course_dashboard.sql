-- SIG-1655: admin course dashboard reads.
--
-- Own-row RLS stays untouched: admins read other students' enrollment,
-- progress and purchase rows only through these two service-role-only
-- functions, called from a server action that checks the admin role first
-- (app/admin/courses/[id]/painel/actions.ts). Same pattern as
-- admin_list_users (20261021130000_role_management_rpcs.sql): security
-- definer, empty search_path, revoked from every client role.
--
-- * admin_course_students: one row per user who opened the course, has
--   progress on one of its lines, or holds a purchase. Progress joins
--   course_progress through the variation ids in courses.outline.
-- * admin_course_purchases: every purchase row of the course (all
--   statuses), so the page can total gross revenue and refunds.

create or replace function public.admin_course_students(p_course_id uuid)
returns table (
  user_id uuid,
  email text,
  name text,
  first_opened_at timestamptz,
  completed_at timestamptz,
  last_activity_at timestamptz,
  learned_ids text[],
  started_ids text[],
  access_type text
)
language sql
stable
security definer
set search_path = ''
as $$
  with variation_ids as (
    select distinct v.variation ->> 'id' as id
    from public.courses c,
      jsonb_array_elements(coalesce(c.outline, '[]'::jsonb)) as ch(chapter),
      jsonb_array_elements(coalesce(ch.chapter -> 'variations', '[]'::jsonb)) as v(variation)
    where c.id = p_course_id and v.variation ->> 'id' is not null
  ),
  progress as (
    select
      cp.user_id,
      array_agg(cp.variation_id order by cp.variation_id) filter (where cp.learned) as learned_ids,
      array_agg(cp.variation_id order by cp.variation_id) as started_ids,
      max(cp.updated_at) as last_progress_at
    from public.course_progress cp
    where cp.variation_id in (select id from variation_ids)
    group by cp.user_id
  ),
  ids as (
    select e.user_id from public.course_enrollments e where e.course_id = p_course_id
    union
    select pr.user_id from progress pr
    union
    select p.user_id from public.course_purchases p where p.course_id = p_course_id
  )
  select
    i.user_id,
    u.email::text,
    nullif(btrim(coalesce(u.raw_user_meta_data ->> 'full_name', u.raw_user_meta_data ->> 'name', '')), '') as name,
    e.first_opened_at,
    e.completed_at,
    greatest(e.first_opened_at, pr.last_progress_at) as last_activity_at,
    coalesce(pr.learned_ids, '{}'::text[]),
    coalesce(pr.started_ids, '{}'::text[]),
    case
      when exists (
        select 1 from public.course_purchases p
        where p.user_id = i.user_id and p.course_id = p_course_id and p.status = 'paid'
      ) then 'purchase'
      when exists (
        select 1 from public.subscriptions s
        where s.user_id = i.user_id
          and (s.status <> 'canceled' or s.current_period_end > now())
      ) then 'subscription'
      else 'free'
    end as access_type
  from ids i
  join auth.users u on u.id = i.user_id
  left join public.course_enrollments e on e.user_id = i.user_id and e.course_id = p_course_id
  left join progress pr on pr.user_id = i.user_id
  order by i.user_id;
$$;

revoke execute on function public.admin_course_students(uuid) from public, anon, authenticated;
grant execute on function public.admin_course_students(uuid) to service_role;

create or replace function public.admin_course_purchases(p_course_id uuid)
returns table (
  user_id uuid,
  amount_cents integer,
  currency text,
  status text,
  purchased_at timestamptz,
  refunded_at timestamptz,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.user_id, p.amount_cents, p.currency, p.status, p.purchased_at, p.refunded_at, p.created_at
  from public.course_purchases p
  where p.course_id = p_course_id
  order by p.created_at;
$$;

revoke execute on function public.admin_course_purchases(uuid) from public, anon, authenticated;
grant execute on function public.admin_course_purchases(uuid) to service_role;
