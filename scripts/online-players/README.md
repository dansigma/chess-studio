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

- `--only titled|queue`: run only the Chess.com titled-lists enqueue step or only queue draining
- `--limit N`: process at most `N` queue items (or enqueue at most `N` titled usernames when combined with `--only titled`)
- `--dry-run`: print planned writes without modifying the database
- `--refresh-days N`: skip profiles whose `fetched_at` is newer than `N` days (default: `30`)

## Full initial run

The first full run fetches ~17,400 titled Chess.com profiles serially (to respect Chess.com's rate limit) and takes roughly **5 hours**. Launch it as a transient user service so it survives terminal disconnects:

```bash
# ~/.config/online-players.env (chmod 600) holds SUPABASE_URL=... and SUPABASE_SERVICE_ROLE_KEY=...
systemd-run --user --unit=online-players-seed \
  --working-directory="$PWD" \
  --property=EnvironmentFile=%h/.config/online-players.env \
  node scripts/online-players/seed.mjs
```

The job is safe to stop and re-run at any point: processed queue rows are deleted only after upserting, and subsequent runs skip profiles fetched within `--refresh-days`.

## Monthly FIDE Register Import & Linking

FIDE publishes its full player register monthly at `https://ratings.fide.com/download/players_list_xml.zip`. Because FIDE's download endpoint may block or time out from automated environments, download the archive by hand first, then import and match:

```bash
# 1. Download players_list_xml.zip by hand, then import into fide_players:
systemd-run --user --unit=fide-import \
  --working-directory="$PWD" \
  --property=EnvironmentFile=%h/.config/online-players.env \
  node scripts/online-players/import-fide.mjs /path/to/players_list_xml.zip --list-month 2026-12

# 2. Match active titled Chess.com accounts to fide_players:
systemd-run --user --unit=fide-match \
  --working-directory="$PWD" \
  --property=EnvironmentFile=%h/.config/online-players.env \
  node scripts/online-players/match-fide.mjs
```

### FIDE script flags

- `import-fide.mjs <path>`: accepts `.zip` (streamed via `unzip -p`) or extracted `.xml`. Supports `--list-month YYYY-MM` (default: current UTC month), `--limit N`, and `--dry-run`.
- `match-fide.mjs`: links unique `titled-auto` (FIDE titles) and `national-auto` (Brazilian `NM`/`WNM`) matches without overwriting `confirmed` links. Supports `--limit N` and `--dry-run`.

## Titled Tuesday Event Linking (`chesscom-event`)

Links Chess.com accounts to `fide_players` using Chess.com's Titled Tuesday events data (which carries FIDE ids) and resolves each game's username on the day of the tournament to the current PubAPI username via `chesscomGameId`. Also records detected renames (`evidence = 'event'`) in `online_player_renames` and queues resolved usernames with `reason = 'event'`.

```bash
# Link a full season index (serial requests, 1s pause):
systemd-run --user --unit=chesscom-events-link \
  --working-directory="$PWD" \
  --property=EnvironmentFile=%h/.config/online-players.env \
  node scripts/online-players/link-chesscom-events.mjs --index 2025-2026-titled-tuesday-grand-prix

# Link or dry-run a single room:
SUPABASE_URL=https://... SUPABASE_SERVICE_ROLE_KEY=... \
  node scripts/online-players/link-chesscom-events.mjs --room 2026-titled-tuesday-blitz-february-17 --dry-run
```

### Event script flags

- `--index <slug>`: fetch all rooms in a Chess.com events index (e.g. `2025-2026-titled-tuesday-grand-prix`)
- `--room <slug>`: process a single Chess.com events room
- `--dry-run`: fetch and plan links/renames without writing to Supabase (never overwrites `confirmed` links; replaces `titled-auto`/`national-auto` links when the FIDE id differs)
