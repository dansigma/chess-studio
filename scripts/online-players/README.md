# Online Players Index Seeder

Fills `online_players` from the public Chess.com and Lichess APIs, drains `online_player_queue`, refreshes stale profiles, marks 404/disabled accounts `unavailable`, and records Chess.com `player_id` renames in `online_player_renames`.

## Environment variables

Both variables are required (even with `--dry-run`, since the script reads existing rows):

- `SUPABASE_URL` — project URL
- `SUPABASE_SERVICE_ROLE_KEY` — service-role key (never commit the production service-role key to git or `.env*` files)

## Usage

```bash
SUPABASE_URL=https://... SUPABASE_SERVICE_ROLE_KEY=... \
  node scripts/online-players/seed.mjs [options]
```

### Flags

- `--only titled|linked|queue`: run only the Chess.com titled-lists enqueue step, the linked-accounts enqueue step, or queue draining
- `--limit N`: process at most `N` queue items (or enqueue at most `N` usernames when combined with `--only titled` or `--only linked`)
- `--dry-run`: print planned writes without modifying the database
- `--refresh-days N`: skip profiles whose `fetched_at` is newer than `N` days (default: `30`)

## Full initial run

The first full run fetches ~17,400 titled Chess.com profiles serially (to respect Chess.com's rate limit) and takes roughly **5 hours**. Launch it as a transient user service so it survives terminal disconnects:

```bash
# ~/.config/online-players.env (chmod 600) holds SUPABASE_URL=... and SUPABASE_SERVICE_ROLE_KEY=...
systemd-run --user --unit=online-players-seed \
  --working-directory="$PWD" \
  --property=EnvironmentFile="$HOME/.config/online-players.env" \
  node scripts/online-players/seed.mjs
```

The job is safe to stop and re-run at any point: processed queue rows are deleted only after upserting, and subsequent runs skip profiles fetched within `--refresh-days`.
