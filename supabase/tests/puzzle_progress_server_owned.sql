-- SIG-1734: puzzle_progress is server-owned.
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/puzzle_progress_server_owned.sql
-- Everything is rolled back at the end, so the test is side-effect free.
--
-- Signed-in clients keep SELECT on their own row but can no longer insert
-- or update it: rating/XP writes happen only through the server attempt
-- route (service role), which validates the played moves and computes the
-- totals. Anonymous callers have no access at all. Existing rows stay
-- valid and readable by their owner.
--
-- Requires: 20261005120000_puzzle_progress.sql and
-- 20261209173400_sig1734_puzzle_progress_server_owned.sql.

begin;

insert into auth.users (id)
values
  ('17340000-0000-4000-8000-000000000001'), -- progress owner
  ('17340000-0000-4000-8000-000000000002'); -- other user

-- Seed an existing row (as it looked before this migration): rating/XP in
-- the jsonb payload. It must remain readable by its owner afterwards.
insert into public.puzzle_progress (user_id, data)
values ('17340000-0000-4000-8000-000000000001', '{"rating": 1500, "xp": 400}'::jsonb);

create or replace function pg_temp.as_role(role_name text, user_id text) returns void
language plpgsql as $$
begin
  execute format('set local role %I', role_name);
  perform set_config('request.jwt.claims', case when user_id is null then '{}' else jsonb_build_object('sub', user_id)::text end, true);
end;
$$;

do $$
declare
  owner_id text := '17340000-0000-4000-8000-000000000001';
  other_id text := '17340000-0000-4000-8000-000000000002';
  n integer;
  v_rating integer;
begin
  -- ------------------------------------------------------------- grants
  if not has_table_privilege('authenticated', 'public.puzzle_progress', 'SELECT') then
    raise exception 'authenticated lost SELECT on puzzle_progress';
  end if;
  if has_table_privilege('authenticated', 'public.puzzle_progress', 'INSERT')
     or has_table_privilege('authenticated', 'public.puzzle_progress', 'UPDATE')
     or has_table_privilege('authenticated', 'public.puzzle_progress', 'DELETE') then
    raise exception 'authenticated must not insert, update or delete puzzle_progress';
  end if;
  if has_table_privilege('anon', 'public.puzzle_progress', 'SELECT')
     or has_table_privilege('anon', 'public.puzzle_progress', 'INSERT')
     or has_table_privilege('anon', 'public.puzzle_progress', 'UPDATE') then
    raise exception 'anon must not access puzzle_progress';
  end if;

  -- -------------------------------------------------- own row stays readable
  perform pg_temp.as_role('authenticated', owner_id);
  select (data ->> 'rating')::integer into v_rating
  from public.puzzle_progress
  where user_id = owner_id::uuid;
  if v_rating is distinct from 1500 then
    raise exception 'owner cannot read their existing puzzle_progress row (rating %) ', v_rating;
  end if;

  -- Another user cannot read the owner's row.
  perform pg_temp.as_role('authenticated', other_id);
  select count(*) into n from public.puzzle_progress where user_id = owner_id::uuid;
  if n <> 0 then
    raise exception 'other user can read puzzle_progress row of %', owner_id;
  end if;

  -- ------------------------------------------- direct rating write rejected
  perform pg_temp.as_role('authenticated', owner_id);
  begin
    update public.puzzle_progress
    set data = jsonb_set(data, '{rating}', '3000'::jsonb)
    where user_id = owner_id::uuid;
    raise exception 'authenticated updated puzzle_progress directly';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.puzzle_progress (user_id, data)
    values (other_id::uuid, '{"rating": 3000, "xp": 99999}'::jsonb);
    raise exception 'authenticated inserted a puzzle_progress row directly';
  exception when insufficient_privilege then null;
  end;

  reset role;

  -- ---------------------------------------------------- service role writes
  perform pg_temp.as_role('service_role', null);
  update public.puzzle_progress
  set data = jsonb_set(data, '{rating}', '1516'::jsonb)
  where user_id = owner_id::uuid;
  select (data ->> 'rating')::integer into v_rating
  from public.puzzle_progress
  where user_id = owner_id::uuid;
  if v_rating is distinct from 1516 then
    raise exception 'service role could not update puzzle_progress (rating %) ', v_rating;
  end if;

  reset role;
  raise notice 'puzzle_progress server-owned ok';
end;
$$;

rollback;
