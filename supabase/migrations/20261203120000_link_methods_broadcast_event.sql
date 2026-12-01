-- SIG-1616: Players 7/8 — allow 'broadcast' and 'chesscom-event' link methods,
-- and 'broadcast' queue reason.

alter table public.online_player_fide_links
  drop constraint if exists online_player_fide_links_method_check;

alter table public.online_player_fide_links
  add constraint online_player_fide_links_method_check
  check (method in ('titled-auto', 'national-auto', 'confirmed', 'broadcast', 'chesscom-event'));

alter table public.online_player_queue
  drop constraint if exists online_player_queue_reason_check;

alter table public.online_player_queue
  add constraint online_player_queue_reason_check
  check (reason in ('search', 'games', 'opponent', 'linked', 'titled', 'event', 'broadcast'));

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
