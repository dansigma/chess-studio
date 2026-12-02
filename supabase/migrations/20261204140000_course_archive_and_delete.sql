-- SIG-1654: keep archived lessons available to existing students.
create or replace function public.can_access_course(p_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.courses c
    where c.id = p_course_id
      and (
        -- Owner (includes drafts). Plain = fails closed when created_by is
        -- NULL: anonymous callers own nothing, so ownerless rows grant them
        -- nothing via this clause. (A NULL created_by row can still be
        -- visible through the free/premium tiers below; see the
        -- orphan-course regression case.)
        c.created_by = (select auth.uid())
        -- Admin.
        or exists (
          select 1 from public.profiles p
          where p.id = (select auth.uid()) and p.role = 'admin'
        )
        -- Paid purchase of this course, any tier; refunded/chargeback
        -- purchases grant nothing.
        or exists (
          select 1 from public.course_purchases cp
          where cp.course_id = p_course_id
            and cp.user_id = (select auth.uid())
            and cp.status = 'paid'
        )
        or (
          c.status = 'archived'
          and exists (
            select 1 from public.course_enrollments e
            where e.course_id = c.id and e.user_id = (select auth.uid())
          )
        )
        -- Public tiers on published rows.
        or (
          c.status = 'published'
          and (
            c.access_tier = 'free'
            or (
              c.access_tier = 'premium'
              and exists (
                select 1 from public.subscriptions s
                where s.user_id = (select auth.uid())
                  and (
                    (s.status <> 'canceled' and s.current_period_end > now() - interval '3 days')
                    or s.current_period_end > now()
                  )
              )
            )
          )
        )
      )
  );
$$;

revoke all on function public.can_access_course(uuid) from public;
grant execute on function public.can_access_course(uuid) to anon, authenticated;

create policy "courses_select_archived_students" on public.courses
  for select to authenticated
  using (status = 'archived' and public.can_access_course(id));

-- Enrollments confer archived access. Only students accessing a published
-- course can create one, and course/user IDs cannot be moved on update.
drop policy "course_enrollments_insert_own" on public.course_enrollments;
create policy "course_enrollments_insert_own" on public.course_enrollments
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.courses c
      where c.id = course_id and c.status = 'published'
    )
    and public.can_access_course(course_id)
  );

revoke update on public.course_enrollments from authenticated;
grant update (completed_at) on public.course_enrollments to authenticated;

create index if not exists course_purchases_course_id_idx on public.course_purchases (course_id);

-- Only paid purchases count as usage: a paid buyer keeps access to an archived
-- course. Refunded/chargeback purchases grant nothing (see can_access_course),
-- so they must not block deletion.
create function public.admin_course_usage(p_ids uuid[])
returns table (course_id uuid, students bigint, purchases bigint)
language sql
stable
set search_path = ''
as $$
  select c.id,
    (select count(*) from public.course_enrollments e where e.course_id = c.id),
    (select count(*) from public.course_purchases p where p.course_id = c.id and p.status = 'paid')
  from public.courses c
  where c.id = any(p_ids);
$$;

revoke all on function public.admin_course_usage(uuid[]) from public, anon, authenticated;
grant execute on function public.admin_course_usage(uuid[]) to service_role;

create function public.admin_delete_unused_course(p_id uuid, p_title text)
returns table (outcome text, slug text, students bigint, purchases bigint)
language plpgsql
set search_path = ''
as $$
declare
  target public.courses%rowtype;
  usage record;
begin
  -- FOR UPDATE conflicts with the key-share lock taken by FK inserts.
  -- Count in a subsequent statement so committed concurrent inserts are seen.
  select * into target from public.courses c where c.id = p_id for update;
  if not found then
    return query select 'missing'::text, null::text, 0::bigint, 0::bigint;
    return;
  end if;

  select u.students, u.purchases into usage from public.admin_course_usage(array[p_id]) u;
  if usage.students > 0 or usage.purchases > 0 then
    return query select 'retained'::text, target.slug, usage.students, usage.purchases;
  elsif target.title is distinct from p_title then
    return query select 'title_mismatch'::text, target.slug, usage.students, usage.purchases;
  else
    -- course_purchases.course_id is ON DELETE RESTRICT, so refunded/chargeback
    -- rows (non-blocking, they grant no access) would still make the course
    -- delete fail. We delete them first, in the same transaction, instead of
    -- blocking: the course being removed was never accessible through them.
    delete from public.course_purchases cp where cp.course_id = p_id and cp.status <> 'paid';
    delete from public.courses c where c.id = p_id;
    return query select 'deleted'::text, target.slug, usage.students, usage.purchases;
  end if;
end;
$$;

revoke all on function public.admin_delete_unused_course(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_delete_unused_course(uuid, text) to service_role;
