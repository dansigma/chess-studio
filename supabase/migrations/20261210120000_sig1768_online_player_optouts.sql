-- SIG-1768: Online players index opt-out list.
--
-- A person who asks to leave the index must disappear from search and stay
-- out: `optout_online_player` (service role only) records the opt-out and
-- deletes the stored profile data, and the search / rename / queue RPCs
-- filter opted-out accounts so seed, search, games and FIDE link jobs
-- never write them again. Only the opt-out entry itself is kept.

create table public.online_player_optouts (
  source text not null check (source in ('chesscom', 'lichess')),
  username text not null check (username = lower(username)),
  player_id bigint null,
  reason text null,
  created_at timestamptz not null default now(),
  primary key (source, username)
);

alter table public.online_player_optouts enable row level security;

-- Service role only: no client access at all. The explicit deny-all policy
-- also satisfies the CI RLS contract (every public table needs a policy).
revoke all on public.online_player_optouts from public, anon, authenticated;

create policy "online_player_optouts_no_client_access" on public.online_player_optouts
  for all to anon, authenticated
  using (false)
  with check (false);

create or replace function public.optout_online_player(
  p_source text,
  p_username text,
  p_reason text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_username text;
  v_player_id bigint;
  v_current_username text;
begin
  if p_source is null or p_source not in ('chesscom', 'lichess') then
    raise exception 'Invalid source: %', p_source;
  end if;

  if p_username is null or btrim(p_username) = '' then
    raise exception 'Invalid username: %', p_username;
  end if;

  v_username := lower(btrim(p_username));

  select p.player_id into v_player_id
  from public.online_players p
  where p.source = p_source
    and p.username = v_username;

  -- Opting out by an old username: resolve to the current row's player_id.
  if v_player_id is null then
    select r.current_username, p.player_id into v_current_username, v_player_id
    from public.online_player_renames r
    join public.online_players p
      on p.source = r.source
     and p.username = r.current_username
    where r.source = p_source
      and r.old_username = v_username;
  end if;

  insert into public.online_player_optouts (source, username, player_id, reason)
  values (p_source, v_username, v_player_id, p_reason)
  on conflict (source, username) do update
  set player_id = coalesce(excluded.player_id, public.online_player_optouts.player_id),
      reason = coalesce(excluded.reason, public.online_player_optouts.reason);

  -- Renames first, while online_players still lists every username that
  -- shares the opted-out player_id (Chess.com renames).
  delete from public.online_player_renames r
  where r.source = p_source
    and (
      r.old_username = v_username
      or r.current_username = v_username
      or (
        v_player_id is not null
        and exists (
          select 1
          from public.online_players p
          where p.source = p_source
            and p.player_id = v_player_id
            and p.username in (r.old_username, r.current_username)
        )
      )
      -- Opting out by old username also removes renames pointing at the
      -- current username it resolved to.
      or (
        exists (
          select 1
          from public.online_player_renames r2
          where r2.source = p_source
            and r2.old_username = v_username
            and r2.current_username in (r.old_username, r.current_username)
        )
      )
    );

  delete from public.online_player_queue q
  where q.source = p_source
    and (
      q.username = v_username
      or q.username = v_current_username
      or (
        v_player_id is not null
        and exists (
          select 1
          from public.online_players p
          where p.source = p_source
            and p.player_id = v_player_id
            and p.username = q.username
        )
      )
    );

  -- Deleting the profile cascades to online_player_fide_links via its
  -- (source, username) foreign key (on delete cascade).
  delete from public.online_players p
  where p.source = p_source
    and (
      p.username = v_username
      or p.username = v_current_username
      or (v_player_id is not null and p.player_id = v_player_id)
    );
end;
$$;

-- Default privileges in `public` grant EXECUTE to anon/authenticated on new
-- functions, so revoke explicitly and grant only to service_role.
revoke execute on function public.optout_online_player(text, text, text) from public, anon, authenticated;
grant execute on function public.optout_online_player(text, text, text) to service_role;

-- search_online_players: latest body (20261202120000) plus the opt-out filter.
drop function if exists public.search_online_players(text, int);

create function public.search_online_players(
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
  last_online timestamptz,
  fide_id bigint,
  rating_standard int
)
language plpgsql
stable
-- SECURITY DEFINER (new in SIG-1768): the opt-out filter reads
-- online_player_optouts, which is service-role only, so as a plain invoker
-- function anon/authenticated search would fail with permission denied.
-- The body filters only active rows and has no user-specific logic.
security definer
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
      public.immutable_unaccent(
        lower(replace(replace(replace(coalesce(q, ''), ',', ' '), '''', ''), '.', ''))
      ),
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
  with matched as (
    select p.source, p.username
    from public.online_players p
    where p.status = 'active'
      and not exists (
        select 1
        from public.online_player_optouts o
        where o.source = p.source
          and (
            o.username = p.username
            or (o.player_id is not null and p.player_id is not null and o.player_id = p.player_id)
          )
      )
      and p.search_text like '%' || v_first_escaped || '%' escape '\'
      and not exists (
        select 1
        from unnest(v_words) as w(word)
        where p.search_text not like '%' || replace(replace(replace(w.word, '\', '\\'), '%', '\%'), '_', '\_') || '%' escape '\'
      )
    union
    -- Start from online_player_fide_links (only linked rows) so we never scan fide_players.
    select l.source, l.username
    from public.online_player_fide_links l
    join public.fide_players f
      on f.fide_id = l.fide_id
    join public.online_players p
      on p.source = l.source
     and p.username = l.username
    where p.status = 'active'
      and not exists (
        select 1
        from public.online_player_optouts o
        where o.source = p.source
          and (
            o.username = p.username
            or (o.player_id is not null and p.player_id is not null and o.player_id = p.player_id)
          )
      )
      and not exists (
        select 1
        from unnest(v_words) as w(word)
        where public.immutable_unaccent(
          lower(replace(replace(replace(f.name, ',', ' '), '''', ''), '.', ''))
        ) not like '%' || replace(replace(replace(w.word, '\', '\\'), '%', '\%'), '_', '\_') || '%' escape '\'
      )
  )
  select
    p.source,
    p.username,
    p.display_username,
    p.name,
    p.title,
    p.country,
    p.last_online,
    f.fide_id,
    f.rating_standard
  from matched m
  join public.online_players p
    on p.source = m.source
   and p.username = m.username
  left join public.online_player_fide_links l
    on l.source = p.source
   and l.username = p.username
  left join public.fide_players f
    on f.fide_id = l.fide_id
  order by
    greatest(
      similarity(p.search_text, v_norm),
      coalesce(
        similarity(
          public.immutable_unaccent(
            lower(replace(replace(replace(f.name, ',', ' '), '''', ''), '.', ''))
          ),
          v_norm
        ),
        0
      )
    ) desc,
    (p.title is not null) desc,
    p.username asc
  limit v_limit;
end;
$$;

revoke execute on function public.search_online_players(text, int) from public;
grant execute on function public.search_online_players(text, int) to anon, authenticated;

-- resolve_online_player_rename: latest body (20261202120000) plus the opt-out filter.
drop function if exists public.resolve_online_player_rename(text, text);

create function public.resolve_online_player_rename(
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
  old_username text,
  fide_id bigint,
  rating_standard int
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
    r.old_username,
    f.fide_id,
    f.rating_standard
  from public.online_player_renames r
  join public.online_players p
    on p.source = r.source
   and p.username = r.current_username
  left join public.online_player_fide_links l
    on l.source = p.source
   and l.username = p.username
  left join public.fide_players f
    on f.fide_id = l.fide_id
  where r.source = p_source
    and r.old_username = lower(btrim(p_username))
    and p.status = 'active'
    and not exists (
      select 1
      from public.online_player_optouts o
      where o.source = p.source
        and (
          o.username = p.username
          or o.username = r.old_username
          or (o.player_id is not null and p.player_id is not null and o.player_id = p.player_id)
        )
    )
  limit 1;
$$;

revoke execute on function public.resolve_online_player_rename(text, text) from public;
grant execute on function public.resolve_online_player_rename(text, text) to anon, authenticated;

-- queue_online_players: latest body (20261203120000) plus the opt-out filter.
-- Grants stay service-role only (SIG-1705); the old anon/authenticated grant
-- lines from earlier migrations must never be copied forward.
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

  if p_reason is null or p_reason not in ('search', 'games', 'opponent', 'linked', 'titled', 'event', 'broadcast') then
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
      and not exists (
        select 1
        from public.online_player_optouts o
        where o.source = p_source
          and (
            o.username = lower(u)
            or (
              o.player_id is not null
              and exists (
                select 1
                from public.online_players p
                where p.source = p_source
                  and p.username = lower(u)
                  and p.player_id = o.player_id
              )
            )
          )
      )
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

revoke execute on function public.queue_online_players(text, text[], text) from public, anon, authenticated;
grant execute on function public.queue_online_players(text, text[], text) to service_role;
