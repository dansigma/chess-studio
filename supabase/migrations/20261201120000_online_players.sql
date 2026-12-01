-- SIG-1611: Players 2/8 — online profiles index, name search, rename history, and queue.

create extension if not exists unaccent with schema extensions;

-- Declared immutable so it can feed the stored search_text column. If the
-- unaccent dictionary ever changes, recompute search_text (e.g. update
-- online_players set name = name) so stored values match runtime queries.
create or replace function public.immutable_unaccent(text)
returns text
language sql
immutable
parallel safe
strict
set search_path = ''
as $$
  select extensions.unaccent('extensions.unaccent'::regdictionary, $1);
$$;

create table if not exists public.online_players (
  source text not null check (source in ('chesscom', 'lichess')),
  username text not null check (username = lower(username)),
  display_username text not null,
  player_id bigint null,
  name text null,
  title text null,
  country text null,
  status text not null default 'active' check (status in ('active', 'unavailable')),
  last_online timestamptz null,
  fetched_at timestamptz not null,
  search_text text generated always as (
    public.immutable_unaccent(lower(replace(coalesce(name, '') || ' ' || username, ',', ' ')))
  ) stored,
  primary key (source, username)
);

-- pg_trgm was created without an explicit schema (20261007120000), so its
-- schema differs between environments; resolve it through the search path.
create index if not exists online_players_search_text_trgm_idx
  on public.online_players using gin (search_text gin_trgm_ops);

create index if not exists online_players_source_player_id_idx
  on public.online_players (source, player_id);

alter table public.online_players enable row level security;

revoke all on public.online_players from public, anon, authenticated;
grant select on public.online_players to anon, authenticated;

drop policy if exists "online_players_select_all" on public.online_players;
create policy "online_players_select_all" on public.online_players
  for select to anon, authenticated
  using (true);

create table if not exists public.online_player_queue (
  source text not null check (source in ('chesscom', 'lichess')),
  username text not null check (username = lower(username)),
  requested_at timestamptz not null default now(),
  reason text not null check (reason in ('search', 'games', 'opponent', 'linked', 'titled', 'event')),
  primary key (source, username)
);

alter table public.online_player_queue enable row level security;

revoke all on public.online_player_queue from public, anon, authenticated;

drop policy if exists "online_player_queue_no_client_access" on public.online_player_queue;
create policy "online_player_queue_no_client_access" on public.online_player_queue
  for all to anon, authenticated
  using (false)
  with check (false);

create table if not exists public.online_player_renames (
  source text not null default 'chesscom' check (source = 'chesscom'),
  old_username text not null check (old_username = lower(old_username)),
  current_username text not null check (current_username = lower(current_username)),
  evidence text not null check (evidence in ('event', 'player_id')),
  old_last_seen date null,
  found_at timestamptz not null default now(),
  primary key (source, old_username),
  check (old_username <> current_username)
);

create index if not exists online_player_renames_source_current_idx
  on public.online_player_renames (source, current_username);

alter table public.online_player_renames enable row level security;

revoke all on public.online_player_renames from public, anon, authenticated;

drop policy if exists "online_player_renames_no_client_access" on public.online_player_renames;
create policy "online_player_renames_no_client_access" on public.online_player_renames
  for all to anon, authenticated
  using (false)
  with check (false);

create or replace function public.search_online_players(
  q text,
  max_rows int default 20
)
returns table (
  source text,
  username text,
  display_username text,
  name text,
  title text,
  country text,
  last_online timestamptz
)
language plpgsql
stable
set search_path = public, extensions
as $$
declare
  v_norm text;
  v_words text[];
  v_first_escaped text;
  v_limit int;
begin
  v_norm := btrim(
    regexp_replace(
      public.immutable_unaccent(lower(replace(coalesce(q, ''), ',', ' '))),
      '\s+',
      ' ',
      'g'
    )
  );

  if v_norm = '' then
    return;
  end if;

  v_words := array_remove(regexp_split_to_array(v_norm, '\s+'), '');
  if v_words is null or coalesce(array_length(v_words, 1), 0) = 0 then
    return;
  end if;

  v_first_escaped := replace(replace(replace(v_words[1], '\', '\\'), '%', '\%'), '_', '\_');
  v_limit := least(greatest(coalesce(max_rows, 20), 1), 50);

  return query
  select
    p.source,
    p.username,
    p.display_username,
    p.name,
    p.title,
    p.country,
    p.last_online
  from public.online_players p
  where p.status = 'active'
    and p.search_text like '%' || v_first_escaped || '%' escape '\'
    and not exists (
      select 1
      from unnest(v_words) as w(word)
      where p.search_text not like '%' || replace(replace(replace(w.word, '\', '\\'), '%', '\%'), '_', '\_') || '%' escape '\'
    )
  order by
    similarity(p.search_text, v_norm) desc,
    (p.title is not null) desc,
    p.username asc
  limit v_limit;
end;
$$;

revoke execute on function public.search_online_players(text, int) from public;
grant execute on function public.search_online_players(text, int) to anon, authenticated;

create or replace function public.resolve_online_player_rename(
  p_source text,
  p_username text
)
returns table (
  source text,
  username text,
  display_username text,
  name text,
  title text,
  country text,
  last_online timestamptz,
  old_username text
)
language sql
security definer
stable
set search_path = ''
as $$
  select
    p.source,
    p.username,
    p.display_username,
    p.name,
    p.title,
    p.country,
    p.last_online,
    r.old_username
  from public.online_player_renames r
  join public.online_players p
    on p.source = r.source
   and p.username = r.current_username
  where r.source = p_source
    and r.old_username = lower(btrim(p_username))
    and p.status = 'active'
  limit 1;
$$;

revoke execute on function public.resolve_online_player_rename(text, text) from public;
grant execute on function public.resolve_online_player_rename(text, text) to anon, authenticated;

create or replace function public.queue_online_players(
  p_source text,
  p_usernames text[],
  p_reason text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inserted integer;
begin
  if p_source is null or p_source not in ('chesscom', 'lichess') then
    raise exception 'Invalid source: %', p_source;
  end if;

  if p_reason is null or p_reason not in ('search', 'games', 'opponent', 'linked', 'titled', 'event') then
    raise exception 'Invalid reason: %', p_reason;
  end if;

  if p_usernames is null or coalesce(cardinality(p_usernames), 0) = 0 then
    return 0;
  end if;

  if cardinality(p_usernames) > 50 then
    raise exception 'Too many usernames (max 50, got %)', cardinality(p_usernames);
  end if;

  with valid as (
    select distinct lower(u) as username
    from unnest(p_usernames) as u
    where u is not null
      and u ~ '^[A-Za-z0-9_-]{2,30}$'
  ),
  inserted as (
    insert into public.online_player_queue (source, username, reason)
    select p_source, v.username, p_reason
    from valid v
    on conflict (source, username) do nothing
    returning 1
  )
  select count(*)::integer into v_inserted from inserted;

  return v_inserted;
end;
$$;

revoke execute on function public.queue_online_players(text, text[], text) from public;
grant execute on function public.queue_online_players(text, text[], text) to anon, authenticated;
