-- SIG-1570: immutable board snapshots with revocable bearer links.
create table public.shared_boards (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  token_hash text not null unique check (length(token_hash) = 64 and token_hash ~ '^[0-9a-f]+$'),
  title text not null,
  pgn text not null constraint shared_boards_pgn_size check (octet_length(pgn) <= 2000000),
  orientation text not null check (orientation in ('white', 'black')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '90 days'),
  revoked_at timestamptz
);

create index shared_boards_owner_idx on public.shared_boards (owner_id);
create index shared_boards_live_owner_idx on public.shared_boards (owner_id, expires_at)
  where revoked_at is null;

alter table public.shared_boards enable row level security;

revoke all on public.shared_boards from public, anon, authenticated;
grant select on public.shared_boards to authenticated;
grant insert (owner_id, token_hash, title, pgn, orientation) on public.shared_boards to authenticated;
grant update (revoked_at) on public.shared_boards to authenticated;

create policy shared_boards_select_own on public.shared_boards
  for select to authenticated using ((select auth.uid()) = owner_id);
create policy shared_boards_insert_own on public.shared_boards
  for insert to authenticated with check ((select auth.uid()) = owner_id);
create policy shared_boards_revoke_own on public.shared_boards
  for update to authenticated
  using ((select auth.uid()) = owner_id and revoked_at is null)
  with check ((select auth.uid()) = owner_id and revoked_at is not null);

create function public.check_shared_boards_quota()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  -- Serialize inserts per owner so concurrent API requests cannot both take the last slot.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('shared_boards:' || new.owner_id::text, 0)
  );
  if (
    select count(*) from public.shared_boards
    where owner_id = new.owner_id and revoked_at is null and expires_at > now()
  ) >= 50 then
    raise exception using errcode = 'P0001', message = 'quota_shared_boards';
  end if;
  return new;
end;
$$;

revoke all on function public.check_shared_boards_quota() from public, anon, authenticated;

create trigger shared_boards_quota
  before insert on public.shared_boards
  for each row execute function public.check_shared_boards_quota();

create function public.shared_board_by_token(p_token_hash text)
returns table (title text, pgn text, orientation text)
language sql
stable
security definer
set search_path = ''
as $$
  select board.title, board.pgn, board.orientation
  from public.shared_boards as board
  where board.token_hash = p_token_hash
    and board.revoked_at is null
    and board.expires_at > now();
$$;

revoke all on function public.shared_board_by_token(text) from public, anon, authenticated;
grant execute on function public.shared_board_by_token(text) to anon, authenticated;
