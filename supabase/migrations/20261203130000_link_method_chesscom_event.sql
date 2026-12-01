-- SIG-1617: Players 8/8 — allow 'chesscom-event' (and 'broadcast') in online_player_fide_links.method.

alter table public.online_player_fide_links
  drop constraint if exists online_player_fide_links_method_check;

alter table public.online_player_fide_links
  add constraint online_player_fide_links_method_check
  check (method in ('titled-auto', 'national-auto', 'confirmed', 'broadcast', 'chesscom-event'));
