-- SIG-1653: co-authors, closed beta and activity log for unpublished courses.
--
-- Writes to courses stay service-role-only (server actions after a permission
-- check in src/courses/publish.ts). This migration adds the data model and the
-- read side: members see their own membership rows, the owner sees the whole
-- team, co-authors and admins read the activity log and beta feedback, and
-- members read the course (and its gated content) they were added to.
-- Members are never written from the client: no insert/update/delete grants.

-- Owner/admin choice: keep beta testers' access after the course is published.
-- Column grants on courses (SIG-1120) leave this unreadable by anon and
-- authenticated; only the service role and the definer functions below read it.
alter table public.courses
  add column if not exists beta_keep_access boolean not null default false;

create table public.course_members (
  course_id uuid not null references public.courses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('coauthor', 'beta')),
  invited_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  primary key (course_id, user_id)
);
create index course_members_user_id_idx on public.course_members (user_id);

create table public.course_activity (
  id bigint generated always as identity primary key,
  course_id uuid not null references public.courses (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  action text not null check (char_length(action) between 1 and 60),
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index course_activity_course_idx on public.course_activity (course_id, created_at desc);

create table public.course_beta_feedback (
  course_id uuid not null references public.courses (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 4000),
  updated_at timestamptz not null default now(),
  primary key (course_id, user_id)
);

alter table public.course_members enable row level security;
alter table public.course_activity enable row level security;
alter table public.course_beta_feedback enable row level security;

-- Definer helpers: policies on course_members and courses reference each
-- other, so the lookups run as the function owner to avoid RLS recursion.
create function public.is_course_owner(p_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.courses c
    where c.id = p_course_id and c.created_by = (select auth.uid())
  );
$$;

-- True when the caller is a co-author of the course, or a beta tester whose
-- access is live: the course is unpublished, or the owner kept beta access.
create function public.is_course_member(p_course_id uuid, p_role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.course_members m
    join public.courses c on c.id = m.course_id
    where m.course_id = p_course_id
      and m.user_id = (select auth.uid())
      and m.role = p_role
      and (
        m.role = 'coauthor'
        or c.status in ('draft', 'in_review', 'rejected')
        or c.beta_keep_access
      )
  );
$$;

-- Owner, co-author or admin: may read the activity log and beta feedback.
create function public.can_view_course_team(p_course_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select public.is_course_owner(p_course_id)
    or public.is_course_member(p_course_id, 'coauthor')
    or exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    );
$$;

revoke all on function public.is_course_owner(uuid) from public, anon;
revoke all on function public.is_course_member(uuid, text) from public, anon;
revoke all on function public.can_view_course_team(uuid) from public, anon;
grant execute on function public.is_course_owner(uuid) to authenticated;
grant execute on function public.is_course_member(uuid, text) to authenticated;
grant execute on function public.can_view_course_team(uuid) to authenticated;

-- Members: own rows, the owner sees the whole team, admins see everything.
create policy course_members_select on public.course_members
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or public.is_course_owner(course_id)
    or exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

create policy course_activity_select on public.course_activity
  for select to authenticated
  using (public.can_view_course_team(course_id));

create policy course_beta_feedback_select on public.course_beta_feedback
  for select to authenticated
  using (user_id = (select auth.uid()) or public.can_view_course_team(course_id));

-- Writes happen in server actions with the service role after the permission
-- check; clients get read access only.
revoke all on public.course_members from public, anon, authenticated;
revoke all on public.course_activity from public, anon, authenticated;
revoke all on public.course_beta_feedback from public, anon, authenticated;
grant select on public.course_members to authenticated;
grant select on public.course_activity to authenticated;
grant select on public.course_beta_feedback to authenticated;
-- Schema probe columns (scripts/check-supabase-schema.mjs, SIG-1188). RLS has
-- no anon policy, so anon sees zero rows.
grant select (course_id) on public.course_members to anon;
grant select (course_id) on public.course_activity to anon;
grant select (course_id) on public.course_beta_feedback to anon;

-- Members read the course row they were added to (column grants still hide
-- the chapters column; lesson content comes from course_content below).
create policy courses_select_members on public.courses
  for select to authenticated
  using (
    public.is_course_member(id, 'coauthor')
    or public.is_course_member(id, 'beta')
  );

-- can_access_course: unchanged from SIG-1654 plus a membership clause. Co-
-- authors always read the gated content; beta testers read it while the course
-- is unpublished (or after, when the owner kept beta access). The rating guard
-- still requires status = 'published', so beta testers cannot rate early.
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
        -- NULL: anonymous callers own nothing.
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
        -- SIG-1653: co-authors, and beta testers while their access is live.
        or exists (
          select 1 from public.course_members m
          where m.course_id = c.id
            and m.user_id = (select auth.uid())
            and (
              m.role = 'coauthor'
              or (
                m.role = 'beta'
                and (c.status in ('draft', 'in_review', 'rejected') or c.beta_keep_access)
              )
            )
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

-- Server-side lookups for the team actions (service role only): find an
-- account by e-mail, and resolve member ids to e-mails for the owner's list.
create function public.course_find_user_by_email(p_email text)
returns table (id uuid, role text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, p.role
  from auth.users u
  left join public.profiles p on p.id = u.id
  where lower(u.email) = lower(btrim(p_email))
  limit 1;
$$;

create function public.course_user_emails(p_ids uuid[])
returns table (id uuid, email text)
language sql
stable
security definer
set search_path = ''
as $$
  select u.id, u.email::text
  from auth.users u
  where u.id = any(p_ids);
$$;

revoke all on function public.course_find_user_by_email(text) from public, anon, authenticated;
revoke all on function public.course_user_emails(uuid[]) from public, anon, authenticated;
grant execute on function public.course_find_user_by_email(text) to service_role;
grant execute on function public.course_user_emails(uuid[]) to service_role;

notify pgrst, 'reload schema';
