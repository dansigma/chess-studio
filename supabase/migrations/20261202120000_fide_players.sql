-- SIG-1615: Players 6/8 — FIDE player register, online-to-FIDE links, and FIDE-name search.

create table if not exists public.fide_players (
  fide_id bigint primary key,
  name text not null,
  federation text null,
  title text null,
  sex text null,
  birth_year int null,
  rating_standard int null,
  rating_rapid int null,
  rating_blitz int null,
  list_month date null
);

alter table public.fide_players enable row level security;

revoke all on public.fide_players from public, anon, authenticated;
grant select on public.fide_players to anon, authenticated;

drop policy if exists "fide_players_select_all" on public.fide_players;
create policy "fide_players_select_all" on public.fide_players
  for select to anon, authenticated
  using (true);

create table if not exists public.online_player_fide_links (
  source text not null,
  username text not null,
  fide_id bigint not null references public.fide_players(fide_id),
  method text not null check (method in ('titled-auto', 'national-auto', 'confirmed')),
  created_at timestamptz not null default now(),
  primary key (source, username),
  foreign key (source, username) references public.online_players(source, username) on delete cascade
);

create index if not exists online_player_fide_links_fide_id_idx
  on public.online_player_fide_links (fide_id);

alter table public.online_player_fide_links enable row level security;

revoke all on public.online_player_fide_links from public, anon, authenticated;
grant select on public.online_player_fide_links to anon, authenticated;

drop policy if exists "online_player_fide_links_select_all" on public.online_player_fide_links;
create policy "online_player_fide_links_select_all" on public.online_player_fide_links
  for select to anon, authenticated
  using (true);

-- Return type adds fide_id and rating_standard, so drop and recreate.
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

-- Also return fide_id and rating_standard from resolve_online_player_rename.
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
  limit 1;
$$;

revoke execute on function public.resolve_online_player_rename(text, text) from public;
grant execute on function public.resolve_online_player_rename(text, text) to anon, authenticated;
