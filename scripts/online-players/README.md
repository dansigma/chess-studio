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

## Linking Lichess Accounts from Lichess Broadcasts

`link-broadcasts.mjs` streams Lichess broadcast PGN dumps (`https://database.lichess.org/broadcast/list.txt`, CC BY-SA 4.0), keeps games with `Site` pointing to a Lichess game (`https://lichess.org/<id>`) and `WhiteFideId`/`BlackFideId`, resolves Lichess usernames via `POST /api/games/export/_ids?moves=false`, fetches missing `online_players` rows via `POST /api/users`, writes `broadcast` links (never overwriting `confirmed`; replacing `titled-auto`/`national-auto` when the FIDE id differs), and queues linked accounts with reason `broadcast`:

```bash
# Stream monthly broadcast dumps from database.lichess.org:
systemd-run --user --unit=link-broadcasts \
  --working-directory="$PWD" \
  --property=EnvironmentFile=%h/.config/online-players.env \
  node scripts/online-players/link-broadcasts.mjs --months 2026-01..2026-11

# Or test against a local .pgn or .pgn.zst file:
node scripts/online-players/link-broadcasts.mjs --file /path/to/broadcast.pgn.zst --dry-run
```

### Broadcast script flags

- `--months SPEC`: month or inclusive range from `list.txt` (e.g. `2026-01..2026-11` or `2026-10`)
- `--file PATH`: local `.pgn` or `.pgn.zst` file (may be repeated)
- `--dry-run`: compute links and print conflicts, missing FIDE ids, and replacements without writing to Supabase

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

## Opt-out

Only the opt-out entry itself is kept; the person's stored profile (name, title, country, FIDE link, renames, queue rows) is deleted when they opt out. An admin opts someone out via the service role / SQL editor:

```sql
select public.optout_online_player('chesscom', 'username', 'e-mail request 2026-12-10');
```

The username is lower-cased and the account's `player_id` (when known) is stored with the opt-out entry, so follow-ups under a renamed username are recognised too. Afterwards the account no longer appears in "Buscar jogador" (by real name, username, or old username), is never queued again, and the seed and FIDE link jobs never write it again: `search_online_players`, `resolve_online_player_rename` and `queue_online_players` filter the opt-out list in SQL, and every script in this directory loads `online_player_optouts` once per run (`fetchOptouts`) and skips opted-out rows before writing (`filterOptedOut` in `lib.mjs`).
