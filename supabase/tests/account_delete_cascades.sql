-- SIG-1741: account deletion must take the user's rows with it.
--
-- Every FK referencing auth.users must be ON DELETE CASCADE, except the
-- five audit/authorship references that intentionally SET NULL (the row —
-- a course, an invite, an activity entry — survives the account, only the
-- pointer to the departed user is cleared). The catalog assertions below
-- fail loudly on any FK that is missing, misclassified, or newly added
-- without being classified here; the functional section then proves a
-- real user delete cascades (and nulls) as catalogued.
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/account_delete_cascades.sql
-- Everything is rolled back at the end, so the test is side-effect free.

begin;

do $$
declare
  r record;
  total integer := 0;
  set_null_refs text[] := '{}';
  sorted_set_null text[];
  -- The complete SET NULL allowlist, sorted. Anything else must cascade.
  expected_set_null constant text[] := array[
    'coach_invites.invited_by',
    'course_activity.actor_id',
    'course_members.invited_by',
    'courses.created_by',
    'role_changes.changed_by'
  ];
  -- Derived-data chains that must keep cascading so a user delete reaches
  -- games/positions/content nested under the user's own rows.
  chain record;
begin
  for r in
    select rel.relname as tbl, att.attname as col, con.confdeltype, con.conkey
    from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace relns on relns.oid = rel.relnamespace
    join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
    join pg_class ref on ref.oid = con.confrelid
    join pg_namespace refns on refns.oid = ref.relnamespace
    where con.contype = 'f'
      and relns.nspname = 'public'
      and refns.nspname = 'auth'
      and ref.relname = 'users'
  loop
    total := total + 1;
    if cardinality(r.conkey) <> 1 then
      raise exception 'FK %.% references auth.users as part of a composite key — classify it in this test', r.tbl, r.col;
    end if;
    if r.confdeltype = 'n' then
      set_null_refs := set_null_refs || (r.tbl || '.' || r.col);
    elsif r.confdeltype <> 'c' then
      raise exception 'FK %.% % auth.users with confdeltype ''%'' (expected cascade, or set null if allowlisted)',
        r.tbl, r.col, 'does not cascade on delete from', r.confdeltype;
    end if;
  end loop;

  if total <> 35 then
    raise exception 'expected 35 FKs referencing auth.users, found % — classify any new FK in this test', total;
  end if;

  select array_agg(x order by x) into sorted_set_null from unnest(set_null_refs) as x;
  if sorted_set_null is distinct from expected_set_null then
    raise exception 'SET NULL references to auth.users are %, expected % — update the allowlist deliberately',
      sorted_set_null, expected_set_null;
  end if;

  for chain in
    select * from (values
      ('games', 'database_id', 'game_databases'),
      ('game_positions', 'game_id', 'games'),
      ('my_game_positions', 'game_id', 'my_games'),
      ('course_content', 'course_id', 'courses')
    ) as expected(tbl, col, ref)
  loop
    if not exists (
      select 1
      from pg_constraint con
      join pg_class rel on rel.oid = con.conrelid
      join pg_namespace relns on relns.oid = rel.relnamespace
      join pg_attribute att on att.attrelid = con.conrelid and att.attnum = con.conkey[1]
      join pg_class ref on ref.oid = con.confrelid
      join pg_namespace refns on refns.oid = ref.relnamespace
      where con.contype = 'f'
        and relns.nspname = 'public' and rel.relname = chain.tbl
        and att.attname = chain.col
        and refns.nspname = 'public' and ref.relname = chain.ref
        and con.confdeltype = 'c'
    ) then
      raise exception 'derived chain %.% -> %.% no longer cascades on delete', chain.tbl, chain.col, chain.ref, chain.col;
    end if;
  end loop;

  raise notice 'account_delete_cascades catalog ok: % FKs to auth.users (30 cascade, % set null allowlisted)',
    total, cardinality(sorted_set_null);
end;
$$;

-- ---------------------------------------------------------------------------
-- Functional proof: rows owned by (or pointing at) a deleted user.
insert into auth.users (id)
values
  ('17410000-0000-4000-8000-000000000001'),
  ('17410000-0000-4000-8000-000000000002');

insert into public.boards (user_id)
values ('17410000-0000-4000-8000-000000000001');

insert into public.user_settings (user_id)
values ('17410000-0000-4000-8000-000000000001');

insert into public.course_progress (user_id, variation_id)
values ('17410000-0000-4000-8000-000000000001', 'sig1741-v1');

insert into public.game_databases (id, user_id, name, kind)
values ('17410000-0000-4000-8000-000000000101', '17410000-0000-4000-8000-000000000001', 'SIG-1741', 'personal');

insert into public.games (database_id, white, black, pgn)
values ('17410000-0000-4000-8000-000000000101', 'White', 'Black', '1. e4 e5');

insert into public.courses (id, slug, title, status, color, access_tier, theme, chapters, created_by)
values (
  '17410000-0000-4000-8000-000000000102', 'sig-1741-course', 'SIG-1741', 'published',
  'white', 'free', 'openings', '[]', '17410000-0000-4000-8000-000000000002'
);

delete from auth.users where id = '17410000-0000-4000-8000-000000000001';
delete from auth.users where id = '17410000-0000-4000-8000-000000000002';

do $$
declare
  remaining integer;
  survivor_created_by uuid;
begin
  -- Cascade side: every row owned by user 1 is gone, games included via
  -- the game_databases -> games chain. (profiles rows are created by the
  -- handle_new_user trigger, so a leftover would show up here too.)
  for remaining in
    select count(*) from public.boards where user_id = '17410000-0000-4000-8000-000000000001'
    union all select count(*) from public.user_settings where user_id = '17410000-0000-4000-8000-000000000001'
    union all select count(*) from public.profiles where id = '17410000-0000-4000-8000-000000000001'
    union all select count(*) from public.course_progress where user_id = '17410000-0000-4000-8000-000000000001'
    union all select count(*) from public.game_databases where id = '17410000-0000-4000-8000-000000000101'
    union all select count(*) from public.games where database_id = '17410000-0000-4000-8000-000000000101'
  loop
    if remaining <> 0 then
      raise exception 'case failed: % owned rows survived deleting their auth.users row', remaining;
    end if;
  end loop;

  -- SET NULL side: the authored course survives, its author pointer nulls.
  select created_by into survivor_created_by
  from public.courses where id = '17410000-0000-4000-8000-000000000102';
  if not found then
    raise exception 'case failed: authored course was deleted with its author (expected SET NULL)';
  end if;
  if survivor_created_by is not null then
    raise exception 'case failed: courses.created_by kept pointing at the deleted user %', survivor_created_by;
  end if;

  raise notice 'account_delete_cascades functional ok: owned rows cascaded, authored course nulled';
end;
$$;

rollback;
