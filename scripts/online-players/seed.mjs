import { pathToFileURL } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { parseArgs, runSeedJob } from "./lib.mjs";

function printUsage() {
  console.log(`Usage: node scripts/online-players/seed.mjs [options]

Options:
  --only titled|linked|queue   Run only the titled list import, linked accounts enqueue, or queue draining
  --limit N                    Process at most N queue items (or N usernames with --only titled|linked)
  --dry-run             Print what would be written without modifying the database
  --refresh-days N      Skip profiles fetched within the last N days (default: 30)
  -h, --help            Show this help message

Required environment variables:
  SUPABASE_URL
  SUPABASE_SERVICE_ROLE_KEY`);
}

export function createSupabaseDb(supabase) {
  return {
    async fetchOptouts() {
      const rows = [];
      const pageSize = 1000;
      let offset = 0;

      while (true) {
        const { data, error } = await supabase
          .from("online_player_optouts")
          .select("source, username, player_id")
          .order("source", { ascending: true })
          .order("username", { ascending: true })
          .range(offset, offset + pageSize - 1);

        if (error) {
          throw new Error(`fetchOptouts: ${error.message}`);
        }
        if (!data || data.length === 0) {
          break;
        }
        rows.push(...data);
        if (data.length < pageSize) {
          break;
        }
        offset += pageSize;
      }

      return rows;
    },
    async enqueueTitled(rows) {
      if (rows.length === 0) return;
      const { error } = await supabase
        .from("online_player_queue")
        .upsert(rows, { onConflict: "source,username", ignoreDuplicates: true });
      if (error) {
        throw new Error(`enqueueTitled: ${error.message}`);
      }
    },

    async fetchLinkedAccounts() {
      const rows = [];
      const pageSize = 1000;
      let offset = 0;

      while (true) {
        const { data, error } = await supabase
          .from("linked_accounts")
          .select("source, username")
          .order("created_at", { ascending: true })
          .order("user_id", { ascending: true })
          .order("source", { ascending: true })
          .range(offset, offset + pageSize - 1);

        if (error) {
          throw new Error(`fetchLinkedAccounts: ${error.message}`);
        }
        if (!data || data.length === 0) {
          break;
        }
        rows.push(...data);
        if (data.length < pageSize) {
          break;
        }
        offset += pageSize;
      }

      return rows;
    },

    async enqueueLinked(rows) {
      if (rows.length === 0) return;
      const { error } = await supabase
        .from("online_player_queue")
        .upsert(rows, { onConflict: "source,username", ignoreDuplicates: true });
      if (error) {
        throw new Error(`enqueueLinked: ${error.message}`);
      }
    },

    async fetchQueueBatch({ source, limit, excludeUsernames }) {
      const results = [];
      let offset = 0;
      const pageSize = Math.max(limit * 2, 300);

      while (results.length < limit) {
        const { data, error } = await supabase
          .from("online_player_queue")
          .select("source, username, requested_at, reason")
          .eq("source", source)
          .order("requested_at", { ascending: true })
          .order("username", { ascending: true })
          .range(offset, offset + pageSize - 1);

        if (error) {
          throw new Error(`fetchQueueBatch(${source}): ${error.message}`);
        }
        if (!data || data.length === 0) {
          break;
        }

        for (const row of data) {
          if (!excludeUsernames.has(`${source}:${row.username}`)) {
            results.push(row);
            if (results.length >= limit) {
              break;
            }
          }
        }

        if (data.length < pageSize) {
          break;
        }
        offset += pageSize;
      }

      return results;
    },

    async getExistingPlayers(source, usernames) {
      const map = new Map();
      if (usernames.length === 0) {
        return map;
      }
      const { data, error } = await supabase
        .from("online_players")
        .select("source, username, status, fetched_at, player_id, last_online")
        .eq("source", source)
        .in("username", usernames);

      if (error) {
        throw new Error(`getExistingPlayers(${source}): ${error.message}`);
      }
      for (const row of data ?? []) {
        map.set(row.username, row);
      }
      return map;
    },

    async upsertPlayer(row) {
      const { error } = await supabase
        .from("online_players")
        .upsert(row, { onConflict: "source,username" });
      if (error) {
        throw new Error(`upsertPlayer(${row.source}:${row.username}): ${error.message}`);
      }
    },

    async upsertPlayers(rows) {
      if (rows.length === 0) return;
      const { error } = await supabase
        .from("online_players")
        .upsert(rows, { onConflict: "source,username" });
      if (error) {
        throw new Error(`upsertPlayers(${rows.length}): ${error.message}`);
      }
    },

    async markPlayerUnavailable(source, username, fetchedAt) {
      const { error } = await supabase
        .from("online_players")
        .update({ status: "unavailable", fetched_at: fetchedAt })
        .eq("source", source)
        .eq("username", username);
      if (error) {
        throw new Error(`markPlayerUnavailable(${source}:${username}): ${error.message}`);
      }
    },

    async deleteQueueRows(source, usernames) {
      if (usernames.length === 0) return;
      const { error } = await supabase
        .from("online_player_queue")
        .delete()
        .eq("source", source)
        .in("username", usernames);
      if (error) {
        throw new Error(`deleteQueueRows(${source}): ${error.message}`);
      }
    },

    async findPlayersByPlayerId(source, playerId) {
      const { data, error } = await supabase
        .from("online_players")
        .select("source, username, status, player_id, last_online")
        .eq("source", source)
        .eq("player_id", playerId);
      if (error) {
        throw new Error(`findPlayersByPlayerId(${source}, ${playerId}): ${error.message}`);
      }
      return data ?? [];
    },

    async applyRenames(renamesToUpsert, repointFromUsernames, currentUsername) {
      if (renamesToUpsert.length > 0) {
        const { error } = await supabase
          .from("online_player_renames")
          .upsert(renamesToUpsert, { onConflict: "source,old_username" });
        if (error) {
          throw new Error(`applyRenames upsert: ${error.message}`);
        }
      }
      if (repointFromUsernames.length > 0) {
        const { error } = await supabase
          .from("online_player_renames")
          .update({ current_username: currentUsername })
          .eq("source", "chesscom")
          .in("current_username", repointFromUsernames)
          .neq("old_username", currentUsername);
        if (error) {
          throw new Error(`applyRenames repoint: ${error.message}`);
        }
      }
    },
  };
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  const options = parseArgs(argv);
  if (options.help) {
    printUsage();
    return;
  }

  const supabaseUrl = env.SUPABASE_URL?.trim();
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl || !serviceRoleKey) {
    throw new Error("Missing required environment variables: SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  }

  const supabase = createClient(supabaseUrl, serviceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const db = createSupabaseDb(supabase);

  const summary = await runSeedJob({
    options,
    fetchFn: fetch,
    db,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: console.log,
  });

  console.log("Done:", JSON.stringify(summary));
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    await main();
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
