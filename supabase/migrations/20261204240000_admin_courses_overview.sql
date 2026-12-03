-- SIG-1656: admin courses overview (one row per course).
--
-- Service-role-only, like admin_course_students / admin_course_purchases
-- (SIG-1655): called from an admin-checked server action
-- (app/admin/courses/overview-actions.ts), revoked from every client role.
--
-- Every number reuses the dashboard's definitions so both screens agree:
-- * students/active/completed/progress come from admin_course_students(c.id)
--   itself ("student" = first_opened_at is not null; active = last activity
--   or first open inside the window; progress = 100 when completed, else
--   learned / total outline lines, rounded, capped at 100);
-- * purchases count paid and refunded/chargeback rows, revenue is the gross
--   amount per currency (src/admin/course-dashboard.ts buildDashboard);
-- * rating comes from course_rating_summaries (published courses only).
-- purchases_total counts every purchase row of any status and ignores p_days:
-- it feeds the archive-vs-delete rule (src/courses/course-removal.ts).
-- p_days limits "active" and the purchase columns to the last N days; null
-- means all time. Students, completion and rating are always all-time.

create or replace function public.admin_courses_overview(p_days integer default null)
returns table (
  course_id uuid,
  title text,
  status text,
  access_tier text,
  price_cents integer,
  currency text,
  author_name text,
  updated_at timestamptz,
  students bigint,
  active bigint,
  completed bigint,
  progress_sum bigint,
  paid_purchases bigint,
  refunded_purchases bigint,
  purchases_total bigint,
  money jsonb,
  rating_average numeric,
  rating_count bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    c.id,
    c.title,
    c.status,
    c.access_tier,
    c.price_cents,
    c.currency,
    c.author_display_name,
    c.updated_at,
    coalesce(st.students, 0),
    coalesce(st.active, 0),
    coalesce(st.completed, 0),
    coalesce(st.progress_sum, 0),
    coalesce(pu.paid, 0),
    coalesce(pu.refunded, 0),
    (select count(*) from public.course_purchases a where a.course_id = c.id),
    coalesce(pu.money, '[]'::jsonb),
    rs.average,
    coalesce(rs.count, 0)
  from public.courses c
  cross join lateral (
    select count(distinct v.variation ->> 'id')::integer as total_lines
    from jsonb_array_elements(coalesce(c.outline, '[]'::jsonb)) as ch(chapter),
      jsonb_array_elements(coalesce(ch.chapter -> 'variations', '[]'::jsonb)) as v(variation)
    where v.variation ->> 'id' is not null
  ) tl
  left join lateral (
    select
      count(*) as students,
      count(*) filter (
        where p_days is null
          or (
            coalesce(s.last_activity_at, s.first_opened_at) >= now() - make_interval(days => p_days)
            and coalesce(s.last_activity_at, s.first_opened_at) <= now() + interval '1 day'
          )
      ) as active,
      count(*) filter (where s.completed_at is not null) as completed,
      coalesce(sum(
        case
          when s.completed_at is not null then 100
          when tl.total_lines <= 0 or cardinality(s.learned_ids) <= 0 then 0
          else least(100, round(cardinality(s.learned_ids)::numeric / tl.total_lines * 100))
        end
      ), 0)::bigint as progress_sum
    from public.admin_course_students(c.id) s
    where s.first_opened_at is not null
  ) st on true
  left join lateral (
    select
      count(*) filter (where q.status = 'paid') as paid,
      count(*) filter (where q.status in ('refunded', 'chargeback')) as refunded,
      (
        select coalesce(jsonb_agg(jsonb_build_object(
          'currency', m.currency, 'gross_cents', m.gross, 'refunded_cents', m.refunded
        ) order by m.currency), '[]'::jsonb)
        from (
          select
            q2.currency,
            sum(q2.amount_cents)::bigint as gross,
            coalesce(sum(q2.amount_cents) filter (where q2.status in ('refunded', 'chargeback')), 0)::bigint as refunded
          from public.course_purchases q2
          where q2.course_id = c.id
            and q2.status in ('paid', 'refunded', 'chargeback')
            and (p_days is null or coalesce(q2.purchased_at, q2.created_at) >= now() - make_interval(days => p_days))
          group by q2.currency
        ) m
      ) as money
    from public.course_purchases q
    where q.course_id = c.id
      and q.status in ('paid', 'refunded', 'chargeback')
      and (p_days is null or coalesce(q.purchased_at, q.created_at) >= now() - make_interval(days => p_days))
  ) pu on true
  left join lateral public.course_rating_summaries(array[c.id]) rs on true
  order by c.updated_at desc, c.id;
$$;

revoke execute on function public.admin_courses_overview(integer) from public, anon, authenticated;
grant execute on function public.admin_courses_overview(integer) to service_role;

notify pgrst, 'reload schema';
