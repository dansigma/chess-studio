-- SIG-1796: per-user course wishlist (save-for-later) for the catalog.
--
-- One row per (user, course) saved from a CourseCard bookmark toggle.
-- Account holders persist here under own-row RLS (the course_enrollments
-- grain); guests keep their saved ids in localStorage and the client
-- union-merges them into this table on sign-in. Anonymous visitors have no
-- access (no grants, no permissive policy) — their saves never reach SQL.
--
-- Inserts additionally require the course to be published, under the same
-- existence rule as the catalog (status = 'published'): a draft/archived
-- course cannot be saved, and a course unpublished after being saved simply
-- stops matching the catalog, so its row disappears from the Saved filter
-- without any client cleanup. Deleting the course row cascades its wishlist
-- rows away. There is no update path (created_at is the only stamp), so no
-- update policy or grant is issued.

create table if not exists public.course_wishlist (
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null references public.courses (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, course_id)
);

create index if not exists course_wishlist_course_id_idx
  on public.course_wishlist (course_id);

alter table public.course_wishlist enable row level security;

create policy "course_wishlist_select_own" on public.course_wishlist
  for select to authenticated using ((select auth.uid()) = user_id);
create policy "course_wishlist_insert_own" on public.course_wishlist
  for insert to authenticated with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.courses c
      where c.id = course_id and c.status = 'published'
    )
  );
create policy "course_wishlist_delete_own" on public.course_wishlist
  for delete to authenticated using ((select auth.uid()) = user_id);

revoke all on public.course_wishlist from public, anon, authenticated;
grant select, insert, delete on public.course_wishlist to authenticated;

notify pgrst, 'reload schema';
