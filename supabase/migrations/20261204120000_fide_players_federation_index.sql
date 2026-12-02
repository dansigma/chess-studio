-- SIG-1615 follow-up: match-fide reads fide_players by federation (~2M rows).
-- Without this index each page was a sequential scan and hit the statement timeout.
create index if not exists fide_players_federation_idx
  on public.fide_players (federation, fide_id);
