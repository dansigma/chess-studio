export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

/**
 * Convert an unknown value into Supabase-compatible JSON, mirroring how
 * JSON.stringify treats edge cases (drops `undefined` object values,
 * maps non-finite numbers to null). Use at the cache↔DB boundary instead
 * of `as unknown as Json` casts so the type is earned, not asserted.
 */
export function toJson(value: unknown): Json {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === "string" || typeof value === "boolean") {
    return value;
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === "bigint") {
    return value.toString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map((item) => toJson(item));
  }
  if (typeof value === "object") {
    const out: { [key: string]: Json | undefined } = {};
    for (const [key, entry] of Object.entries(value)) {
      if (entry === undefined) {
        continue;
      }
      if (typeof entry === "function" || typeof entry === "symbol") {
        continue;
      }
      out[key] = toJson(entry);
    }
    return out;
  }
  return null;
}

export type Database = {
  public: {
    Tables: {
      ask_master_conversations: {
        Row: {
          id: string;
          user_id: string;
          position_key: string;
          fen: string;
          game_title: string | null;
          messages: Json;
          model: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          user_id: string;
          position_key: string;
          fen: string;
          game_title?: string | null;
          messages?: Json;
          model: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          position_key?: string;
          fen?: string;
          game_title?: string | null;
          messages?: Json;
          model?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      ask_master_usage: {
        Row: {
          user_id: string | null;
          day: string;
          questions: number;
          model_requests: number;
        };
        Insert: {
          user_id?: string | null;
          day: string;
          questions?: number;
          model_requests?: number;
        };
        Update: {
          user_id?: string | null;
          day?: string;
          questions?: number;
          model_requests?: number;
        };
        Relationships: [];
      };
      boards: {
        Row: {
          id: string;
          user_id: string;
          title: string;
          pgn: string;
          current_node_path: number[];
          orientation: "white" | "black";
          repertoire_color: "white" | "black" | null;
          updated_at: string;
          closed_at: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          title: string;
          pgn: string;
          current_node_path?: number[];
          orientation?: "white" | "black";
          repertoire_color?: "white" | "black" | null;
          updated_at?: string;
          closed_at?: string | null;
        };
        Update: {
          title?: string;
          pgn?: string;
          current_node_path?: number[];
          orientation?: "white" | "black";
          repertoire_color?: "white" | "black" | null;
          updated_at?: string;
          closed_at?: string | null;
        };
        Relationships: [];
      };
      shared_boards: {
        Row: {
          id: string;
          owner_id: string;
          token_hash: string;
          title: string;
          pgn: string;
          orientation: "white" | "black";
          created_at: string;
          expires_at: string;
          revoked_at: string | null;
        };
        Insert: {
          id?: string;
          owner_id: string;
          token_hash: string;
          title: string;
          pgn: string;
          orientation: "white" | "black";
          created_at?: string;
          expires_at?: string;
          revoked_at?: string | null;
        };
        Update: {
          revoked_at?: string | null;
        };
        Relationships: [];
      };
      user_settings: {
        Row: {
          user_id: string;
          show_coordinates: boolean;
          piece_theme: string;
          board_theme: string;
          layout: Json | null;
          layouts: Json | null;
          engine_depth: number;
          multi_pv: number;
          locale: string;
        };
        Insert: {
          user_id: string;
          show_coordinates?: boolean;
          piece_theme?: string;
          board_theme?: string;
          layout?: Json | null;
          layouts?: Json | null;
          engine_depth?: number;
          multi_pv?: number;
          locale?: string;
        };
        Update: {
          show_coordinates?: boolean;
          piece_theme?: string;
          board_theme?: string;
          layout?: Json | null;
          layouts?: Json | null;
          engine_depth?: number;
          multi_pv?: number;
          locale?: string;
        };
        Relationships: [];
      };
      explorer_cache: {
        Row: {
          source: string;
          fen: string;
          payload: Json;
          fetched_at: string;
        };
        Insert: {
          source: string;
          fen: string;
          payload: Json;
          fetched_at?: string;
        };
        Update: {
          payload?: Json;
          fetched_at?: string;
        };
        Relationships: [];
      };
      user_folders: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          parent_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          parent_id?: string | null;
          created_at?: string;
        };
        Update: {
          name?: string;
          parent_id?: string | null;
        };
        Relationships: [];
      };
      game_databases: {
        Row: {
          id: string;
          user_id: string | null;
          name: string;
          kind: "ultra" | "online" | "personal";
          game_count: number;
          folder_id: string | null;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          name: string;
          kind: "ultra" | "online" | "personal";
          game_count?: number;
          folder_id?: string | null;
        };
        Update: {
          name?: string;
          game_count?: number;
          folder_id?: string | null;
        };
        Relationships: [];
      };
      games: {
        Row: {
          id: string;
          database_id: string;
          pending: boolean;
          white: string;
          black: string;
          white_elo: number | null;
          black_elo: number | null;
          event: string | null;
          date: string | null;
          eco: string | null;
          opening: string | null;
          result: string | null;
          ply_count: number | null;
          pgn: string;
        };
        Insert: {
          id?: string;
          database_id: string;
          pending?: boolean;
          white: string;
          black: string;
          white_elo?: number | null;
          black_elo?: number | null;
          event?: string | null;
          date?: string | null;
          eco?: string | null;
          opening?: string | null;
          result?: string | null;
          ply_count?: number | null;
          pgn: string;
        };
        Update: {
          white?: string;
          black?: string;
          pending?: boolean;
          pgn?: string;
        };
        Relationships: [];
      };
      game_positions: {
        Row: {
          game_id: string;
          seq: number;
          ply: number;
          // pg bigint maps to string in postgrest-js (precision safety);
          // code writes positionKey(fen).toString() and reads coerce String().
          zkey: string;
          next_uci: string | null;
        };
        Insert: {
          game_id: string;
          seq: number;
          ply: number;
          zkey: string;
          next_uci?: string | null;
        };
        Update: {
          next_uci?: string | null;
        };
        Relationships: [];
      };
      position_stats: {
        Row: {
          database_id: string;
          zkey: string;
          next_uci: string;
          games: number;
          white_wins: number;
          draws: number;
          black_wins: number;
        };
        Insert: {
          database_id: string;
          zkey: string;
          next_uci: string;
          games?: number;
          white_wins?: number;
          draws?: number;
          black_wins?: number;
        };
        Update: {
          games?: number;
          white_wins?: number;
          draws?: number;
          black_wins?: number;
        };
        Relationships: [];
      };
      courses: {
        Row: {
          id: string;
          slug: string;
          title: string;
          summary: string;
          color: "white" | "black";
          theme: "openings" | "strategy" | "tactics" | "endgames";
          chapters: Json;
          trash: Json;
          beta_keep_access: boolean;
          position_keys: string[];
          cover_url: string | null;
          video_url: string | null;
          created_by: string | null;
          updated_at: string;
          // SIG-861: publication timestamp, kept in sync with status by the
          // courses_sync_published_at trigger (null unless published).
          published_at: string | null;
          // SIG-1050: review workflow; status is the source of truth for
          // visibility (published = visible to anon via
          // courses_select_published).
          status: "draft" | "in_review" | "published" | "rejected" | "archived";
          review_note: string | null;
          // SIG-1691: SHA-256 of the content version submitted for review;
          // null outside in_review. Not granted to anon/authenticated.
          review_hash: string | null;
          // SIG-1050: access_tier free/premium/paid; price_cents non-null
          // exactly when paid; currency is BRL-only.
          access_tier: "free" | "premium" | "paid";
          price_cents: number | null;
          currency: string;
          author_display_name: string | null;
          // SIG-1349: catalog fit fields.
          level: "beginner" | "intermediate" | "advanced";
          elo_min: number | null;
          elo_max: number | null;
          elo_best_min: number | null;
          elo_best_max: number | null;
          author_title: string | null;
          author_rating: number | null;
          author_photo_url: string | null;
          language: "pt-br" | "en";
          duration_minutes: number | null;
          // SIG-1052: content-free outline (chapter/variation titles, no
          // PGN). Full lesson content requires course_content access.
          outline: Json;
          stats: Json;
        };
        Insert: {
          id: string;
          slug: string;
          title: string;
          summary?: string;
          color: "white" | "black";
          theme?: "openings" | "strategy" | "tactics" | "endgames";
          chapters?: Json;
          trash?: Json;
          beta_keep_access?: boolean;
          position_keys?: string[];
          outline?: Json;
          cover_url?: string | null;
          video_url?: string | null;
          created_by?: string | null;
          updated_at?: string;
          published_at?: string | null;
          status?: "draft" | "in_review" | "published" | "rejected" | "archived";
          review_note?: string | null;
          review_hash?: string | null;
          access_tier?: "free" | "premium" | "paid";
          price_cents?: number | null;
          currency?: string;
          author_display_name?: string | null;
          level?: "beginner" | "intermediate" | "advanced";
          elo_min?: number | null;
          elo_max?: number | null;
          elo_best_min?: number | null;
          elo_best_max?: number | null;
          author_title?: string | null;
          author_rating?: number | null;
          author_photo_url?: string | null;
          language?: "pt-br" | "en";
          duration_minutes?: number | null;
        };
        Update: {
          slug?: string;
          title?: string;
          summary?: string;
          color?: "white" | "black";
          theme?: "openings" | "strategy" | "tactics" | "endgames";
          chapters?: Json;
          trash?: Json;
          beta_keep_access?: boolean;
          position_keys?: string[];
          outline?: Json;
          cover_url?: string | null;
          video_url?: string | null;
          updated_at?: string;
          published_at?: string | null;
          status?: "draft" | "in_review" | "published" | "rejected" | "archived";
          review_note?: string | null;
          review_hash?: string | null;
          access_tier?: "free" | "premium" | "paid";
          price_cents?: number | null;
          currency?: string;
          author_display_name?: string | null;
          level?: "beginner" | "intermediate" | "advanced";
          elo_min?: number | null;
          elo_max?: number | null;
          elo_best_min?: number | null;
          elo_best_max?: number | null;
          author_title?: string | null;
          author_rating?: number | null;
          author_photo_url?: string | null;
          language?: "pt-br" | "en";
          duration_minutes?: number | null;
        };
        Relationships: [];
      };
      // SIG-1052: gated lesson content (full chapters with PGN). Read
      // access is decided by public.can_access_course.
      course_ratings: {
        Row: { course_id: string; user_id: string; stars: number; review: string | null; updated_at: string };
        Insert: { course_id: string; user_id?: string; stars: number; review?: string | null; updated_at?: string };
        Update: { stars?: number; review?: string | null; updated_at?: string };
        Relationships: [];
      };
      // SIG-1653: co-authors and closed-beta testers. Written only by server
      // actions (service role); clients read through RLS.
      course_members: {
        Row: { course_id: string; user_id: string; role: "coauthor" | "beta"; invited_by: string | null; created_at: string };
        Insert: { course_id: string; user_id: string; role: "coauthor" | "beta"; invited_by?: string | null; created_at?: string };
        Update: { role?: "coauthor" | "beta" };
        Relationships: [];
      };
      course_activity: {
        Row: { id: number; course_id: string; actor_id: string | null; action: string; detail: Json; created_at: string };
        Insert: { course_id: string; actor_id?: string | null; action: string; detail?: Json; created_at?: string };
        Update: Record<string, never>;
        Relationships: [];
      };
      course_beta_feedback: {
        Row: { course_id: string; user_id: string; body: string; updated_at: string };
        Insert: { course_id: string; user_id: string; body: string; updated_at?: string };
        Update: { body?: string; updated_at?: string };
        Relationships: [];
      };
      // SIG-1648: comments per line, reports and the opt-in leaderboard. Moderation
      // (hidden) goes through moderate_course_comment, never a client update.
      course_comments: {
        Row: {
          id: string; course_id: string; variation_id: string; user_id: string; body: string;
          is_private: boolean; hidden: boolean; hidden_at: string | null;
          hidden_reason: "admin" | "reports" | "model" | null;
          moderation_label: string | null; moderation_score: number | null;
          moderation_model: string | null; needs_review: boolean; created_at: string;
        };
        Insert: {
          course_id: string; variation_id: string; user_id?: string; body: string;
          is_private?: boolean; hidden?: boolean; hidden_at?: string | null;
          hidden_reason?: "admin" | "reports" | "model" | null;
          moderation_label?: string | null; moderation_score?: number | null;
          moderation_model?: string | null; needs_review?: boolean;
        };
        Update: { body?: string };
        Relationships: [];
      };
      course_comment_reports: {
        Row: { comment_id: string; reporter_id: string; created_at: string };
        Insert: { comment_id: string };
        Update: Record<string, never>;
        Relationships: [];
      };
      course_leaderboard_members: {
        Row: { user_id: string; joined_at: string };
        Insert: { user_id?: string };
        Update: Record<string, never>;
        Relationships: [];
      };
      public_profiles: {
        Row: { user_id: string; display_name: string; updated_at: string };
        Insert: { user_id?: string; display_name: string; updated_at?: string };
        Update: { display_name?: string; updated_at?: string };
        Relationships: [];
      };
      course_content: {
        Row: {
          course_id: string;
          chapters: Json;
          updated_at: string;
        };
        Insert: {
          course_id: string;
          chapters?: Json;
          updated_at?: string;
        };
        Update: {
          chapters?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      // SIG-1052: per-user per-course enrollment (first open + completion).
      // Client-written under own-row RLS; anonymous visitors are never counted.
      course_enrollments: {
        Row: {
          user_id: string;
          course_id: string;
          first_opened_at: string;
          completed_at: string | null;
        };
        Insert: {
          user_id: string;
          course_id: string;
          first_opened_at?: string;
          completed_at?: string | null;
        };
        Update: {
          completed_at?: string | null;
        };
        Relationships: [];
      };
      // SIG-1796: per-user save-for-later course wishlist. Own-row RLS;
        // clients insert/delete their own rows only.
      course_wishlist: {
        Row: { user_id: string; course_id: string; created_at: string };
        Insert: { user_id: string; course_id: string; created_at?: string };
        Update: Record<string, never>;
        Relationships: [];
      };
      // SIG-1051: billing tables. Users read their own rows; only the
      // server (service role, from verified payment webhooks) writes.
      subscriptions: {
        Row: {
          id: string;
          user_id: string;
          provider: string;
          provider_customer_id: string | null;
          provider_subscription_id: string;
          plan: "premium_monthly" | "premium_yearly";
          status: "active" | "trialing" | "past_due" | "canceled";
          current_period_end: string | null;
          cancel_at_period_end: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          provider: string;
          provider_customer_id?: string | null;
          provider_subscription_id: string;
          plan: "premium_monthly" | "premium_yearly";
          status: "active" | "trialing" | "past_due" | "canceled";
          current_period_end?: string | null;
          cancel_at_period_end?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          user_id?: string;
          provider?: string;
          provider_customer_id?: string | null;
          provider_subscription_id?: string;
          plan?: "premium_monthly" | "premium_yearly";
          status?: "active" | "trialing" | "past_due" | "canceled";
          current_period_end?: string | null;
          cancel_at_period_end?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      course_purchases: {
        Row: {
          id: string;
          user_id: string;
          course_id: string;
          provider: string;
          provider_payment_id: string;
          amount_cents: number;
          currency: string;
          status: "pending" | "paid" | "refunded" | "chargeback";
          purchased_at: string | null;
          refunded_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          course_id: string;
          provider: string;
          provider_payment_id: string;
          amount_cents: number;
          currency?: string;
          status: "pending" | "paid" | "refunded" | "chargeback";
          purchased_at?: string | null;
          refunded_at?: string | null;
          created_at?: string;
        };
        Update: {
          user_id?: string;
          course_id?: string;
          provider?: string;
          provider_payment_id?: string;
          amount_cents?: number;
          currency?: string;
          status?: "pending" | "paid" | "refunded" | "chargeback";
          purchased_at?: string | null;
          refunded_at?: string | null;
        };
        Relationships: [];
      };
      // SIG-1051: webhook idempotency log (no card or personal data).
      payment_events: {
        Row: {
          provider: string;
          event_id: string;
          kind: string | null;
          received_at: string;
          processed_at: string | null;
        };
        Insert: {
          provider: string;
          event_id: string;
          kind?: string | null;
          received_at?: string;
          processed_at?: string | null;
        };
        Update: {
          kind?: string | null;
          processed_at?: string | null;
        };
        Relationships: [];
      };
      // SIG-861: course_progress.variation_id targets variation ids embedded
      // in courses.chapters jsonb, not a FK. Enforced by
      // normalizeChapters/parseChapters, not by the DB.
      course_progress: {
        Row: {
          user_id: string;
          variation_id: string;
          step: number;
          learned: boolean;
          course_id: string | null;
          review_level: number;
          review_due_at: string | null;
          last_reviewed_at: string | null;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          variation_id: string;
          step?: number;
          learned?: boolean;
          course_id?: string | null;
          review_level?: number;
          review_due_at?: string | null;
          last_reviewed_at?: string | null;
          updated_at?: string;
        };
        Update: {
          step?: number;
          learned?: boolean;
          course_id?: string | null;
          review_level?: number;
          review_due_at?: string | null;
          last_reviewed_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      course_move_progress: {
        Row: { user_id: string; course_key: string; data: Json; revision: number };
        Insert: { user_id: string; course_key: string; data: Json; revision?: number };
        Update: { data?: Json; revision?: number };
        Relationships: [];
      };
      // SIG-1687: append-only per-move study attempts. Clients may only
      // insert their own rows (no select/update/delete grant or policy);
      // admins read through server functions later (SIG-1688).
      course_study_events: {
        Row: {
          id: number;
          user_id: string;
          course_id: string;
          variation_id: string;
          move_key: string;
          mode: "learn" | "train" | "review";
          mistakes: number;
          created_at: string;
        };
        Insert: {
          id?: number;
          user_id: string;
          course_id: string;
          variation_id: string;
          move_key: string;
          mode: "learn" | "train" | "review";
          mistakes: number;
          created_at?: string;
        };
        Update: {
          user_id?: string;
          course_id?: string;
          variation_id?: string;
          move_key?: string;
          mode?: "learn" | "train" | "review";
          mistakes?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      puzzle_progress: {
        Row: {
          user_id: string;
          data: Json;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          data?: Json;
          updated_at?: string;
        };
        Update: {
          data?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      repertoire_progress: {
        Row: {
          user_id: string;
          data: Json;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          data?: Json;
          updated_at?: string;
        };
        Update: {
          data?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      // SIG-1096: one row per user holding mistake exercises with SRS state.
      mistake_exercises: {
        Row: {
          user_id: string;
          data: Json;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          data?: Json;
          updated_at?: string;
        };
        Update: {
          data?: Json;
          updated_at?: string;
        };
        Relationships: [];
      };
      // SIG-1039: one public Lichess / Chess.com username per (user, source).
      linked_accounts: {
        Row: {
          user_id: string;
          source: "lichess" | "chesscom";
          username: string;
          last_synced_at: string | null;
          created_at: string;
        };
        Insert: {
          user_id: string;
          source: "lichess" | "chesscom";
          username: string;
          last_synced_at?: string | null;
          created_at?: string;
        };
        Update: {
          username?: string;
          last_synced_at?: string | null;
        };
        Relationships: [];
      };
      // SIG-1088: imported recent games (My Games 2/5), one row per
      // (user, source, external game id); sync route is the only writer.
      // SIG-1090: batch review summaries (My Games 4/5) — the only
      // client-updatable columns (see my_games_update_review_own + column
      // grant in 20261021210000_my_games_review_summary.sql).
      my_games: {
        Row: {
          id: string;
          user_id: string;
          source: "lichess" | "chesscom";
          external_id: string;
          played_at: string | null;
          color: "white" | "black" | null;
          result: "win" | "loss" | "draw" | null;
          time_class: string | null;
          // SIG-1048: rated flag for the opening-tree `ratedOnly` filter.
          // Null = unknown (rows imported before the 20261021240000 migration).
          rated: boolean | null;
          white: string | null;
          black: string | null;
          white_elo: number | null;
          black_elo: number | null;
          eco: string | null;
          opening: string | null;
          ply_count: number | null;
          pgn: string;
          created_at: string;
          user_accuracy: number | null;
          opponent_accuracy: number | null;
          reviewed_at: string | null;
          mistake_counts: Json | null;
          // SIG-1275: null = not yet in my_game_positions (backfill pending).
          indexed_at: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          source: "lichess" | "chesscom";
          external_id: string;
          played_at?: string | null;
          color?: "white" | "black" | null;
          result?: "win" | "loss" | "draw" | null;
          time_class?: string | null;
          rated?: boolean | null;
          white?: string | null;
          black?: string | null;
          white_elo?: number | null;
          black_elo?: number | null;
          eco?: string | null;
          opening?: string | null;
          ply_count?: number | null;
          pgn: string;
          created_at?: string;
          user_accuracy?: number | null;
          opponent_accuracy?: number | null;
          reviewed_at?: string | null;
          mistake_counts?: Json | null;
          indexed_at?: string | null;
        };
        Update: {
          user_accuracy?: number | null;
          opponent_accuracy?: number | null;
          reviewed_at?: string | null;
          mistake_counts?: Json | null;
          indexed_at?: string | null;
        };
        Relationships: [];
      };
      // SIG-1275: position index for My Games. Server-written (service role),
      // client read-only through RLS. zkey is pg bigint, a string in postgrest-js.
      my_game_positions: {
        Row: { game_id: string; ply: number; zkey: string };
        Insert: { game_id: string; ply: number; zkey: string };
        Update: { game_id?: string; ply?: number; zkey?: string };
        Relationships: [
          {
            foreignKeyName: "my_game_positions_game_id_fkey";
            columns: ["game_id"];
            isOneToOne: false;
            referencedRelation: "my_games";
            referencedColumns: ["id"];
          },
        ];
      };
      // SIG-1042: curated Lichess puzzle subset (slice 1/3, data side only).
      // Read-only for clients; loaded offline via \copy (serving in SIG-1102).
      puzzles: {
        Row: {
          id: string;
          fen: string;
          moves: string[];
          rating: number;
          themes: string[];
          popularity: number | null;
          nb_plays: number | null;
          // SIG-1759: pre-move position + opponent move (UCI), both null or
          // both set; null on rows the backfill has not covered yet.
          initial_fen: string | null;
          last_move: string | null;
        };
        Insert: {
          id: string;
          fen: string;
          moves: string[];
          rating: number;
          themes: string[];
          popularity?: number | null;
          nb_plays?: number | null;
          initial_fen?: string | null;
          last_move?: string | null;
        };
        Update: {
          fen?: string;
          moves?: string[];
          rating?: number;
          themes?: string[];
          popularity?: number | null;
          nb_plays?: number | null;
          initial_fen?: string | null;
          last_move?: string | null;
        };
        Relationships: [];
      };
      // SIG-1179: per-user seen ledger for the regular puzzle pool.
      // Insert-only: one row per (user, puzzle). No Update: rows are never
      // modified; repeats are prevented by PK + the puzzles_unseen anti-join.
      puzzle_seen: {
        Row: {
          user_id: string;
          puzzle_id: string;
          seen_at: string;
        };
        Insert: {
          user_id: string;
          puzzle_id: string;
          seen_at?: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      profiles: {
        Row: {
          id: string;
          role: "student" | "coach" | "admin";
          // SIG-1049: "manual" = set from the admin UI; the sign-in sync keeps it.
          role_source: "system" | "manual";
          created_at: string;
        };
        Insert: {
          id: string;
          role?: "student" | "coach" | "admin";
          role_source?: "system" | "manual";
          created_at?: string;
        };
        // SIG-861: no client-updatable columns. No update policy and no
        // grant exist; the service-role finishSignIn path in
        // src/lib/auth/access.ts is the only writer.
        Update: Record<string, never>;
        Relationships: [];
      };
      course_admins: {
        Row: {
          email: string;
        };
        Insert: {
          email: string;
        };
        // SIG-861: deny-all RLS (no client select/insert/update/delete), so
        // no client-updatable columns exist. Service-role access.ts only writer.
        Update: Record<string, never>;
        Relationships: [];
      };
      // SIG-1049: deny-all RLS; service role only (role changes audit log).
      role_changes: {
        Row: {
          id: string;
          user_id: string;
          old_role: string;
          new_role: string;
          changed_by: string | null;
          reason: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          old_role: string;
          new_role: string;
          changed_by?: string | null;
          reason: string;
          created_at?: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
      // SIG-1049: deny-all RLS; service role only. Only the SHA-256 hash of the
      // invite token is stored.
      // SIG-1062: Update lists the service-writable columns (revoked_at on
      // revoke/resend); clients still have no update path (deny-all RLS, no
      // grants, no client policies).
      coach_invites: {
        Row: {
          id: string;
          email: string;
          token_hash: string;
          invited_by: string | null;
          expires_at: string;
          accepted_at: string | null;
          revoked_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          email: string;
          token_hash: string;
          invited_by?: string | null;
          expires_at: string;
          accepted_at?: string | null;
          revoked_at?: string | null;
          created_at?: string;
        };
        Update: {
          revoked_at?: string | null;
        };
        Relationships: [];
      };
      player_bookmarks: {
        Row: {
          id: string;
          user_id: string;
          source: "lichess" | "chesscom" | "studio";
          username: string;
          display_name: string;
          subtitle: string;
          title: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          source: "lichess" | "chesscom" | "studio";
          username: string;
          display_name: string;
          subtitle?: string;
          title?: string | null;
          created_at?: string;
        };
        Update: {
          display_name?: string;
          subtitle?: string;
          title?: string | null;
        };
        Relationships: [];
      };
      player_reports: {
        Row: {
          user_id: string;
          id: string;
          name: string;
          accounts: Json;
          my_color: "white" | "black";
          filters: Json;
          game_limit: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          id?: string;
          name: string;
          accounts: Json;
          my_color: "white" | "black";
          filters: Json;
          game_limit: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["player_reports"]["Insert"]>;
        Relationships: [];
      };
      // SIG-1768: deny-all RLS; service role only. Opt-out list for the online
      // players index; optout_online_player is the only writer.
      online_player_optouts: {
        Row: {
          source: "chesscom" | "lichess";
          username: string;
          player_id: number | null;
          reason: string | null;
          created_at: string;
        };
        Insert: {
          source: "chesscom" | "lichess";
          username: string;
          player_id?: number | null;
          reason?: string | null;
          created_at?: string;
        };
        Update: Record<string, never>;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      can_access_course: { Args: { p_course_id: string }; Returns: boolean };
      can_rate_course: { Args: { p_course_id: string }; Returns: boolean };
      course_has_line: { Args: { p_course_id: string; p_variation_id: string }; Returns: boolean };
      course_comments_list: {
        Args: { p_course_id: string; p_variation_id: string };
        Returns: {
          id: string; body: string; is_private: boolean; hidden: boolean; created_at: string;
          mine: boolean; is_author: boolean; reported: boolean; report_count: number;
          held: boolean; author_name: string | null;
        }[];
      };
      report_course_comment: { Args: { p_comment_id: string }; Returns: undefined };
      moderate_course_comment: { Args: { p_comment_id: string; p_hidden: boolean }; Returns: undefined };
      course_missed_moves: {
        Args: { p_course_id: string; p_variation_id: string };
        Returns: { move_key: string; students: number; mistakes: number }[];
      };
      course_leaderboard: {
        Args: { p_course_id: string; p_chapter_id: string | null; p_period: string };
        Returns: { place: number; nickname: string; points: number; mine: boolean }[];
      };
      save_course_rating: { Args: { p_course_id: string; p_stars: number; p_review: string }; Returns: undefined };
      courses_with_position: { Args: { fen_key: string }; Returns: string[] };
      course_enrollment_counts: {
        Args: { p_course_ids: string[] };
        Returns: { course_id: string; count: number }[];
      };
      course_rating_summaries: {
        Args: { p_course_ids: string[] };
        Returns: { course_id: string; average: number | null; count: number }[];
      };
      course_reviews: { Args: { p_course_id: string }; Returns: { stars: number; review: string }[] };
      course_find_user_by_email: { Args: { p_email: string }; Returns: Array<{ id: string; role: string | null }> };
      course_user_emails: { Args: { p_ids: string[] }; Returns: Array<{ id: string; email: string | null }> };
      admin_course_usage: {
        Args: { p_ids: string[] };
        Returns: Array<{ course_id: string; students: number; purchases: number }>;
      };
      admin_delete_unused_course: {
        Args: { p_id: string; p_title: string };
        Returns: Array<{ outcome: string; slug: string | null; students: number; purchases: number }>;
      };
      shared_board_by_token: {
        Args: { p_token_hash: string };
        Returns: Array<{ title: string; pgn: string; orientation: "white" | "black" }>;
      };
      save_ask_master_conversation_turn: {
        Args: {
          p_id: string;
          p_position_key: string;
          p_fen: string;
          p_game_title: string | null;
          p_question: string;
          p_answer: string;
          p_model: string;
        };
        Returns: undefined;
      };
      consume_ask_master_question: {
        Args: { p_user_id: string; p_user_limit: number; p_site_limit: number };
        Returns: Array<{ allowed: boolean; reason: string | null; remaining: number }>;
      };
      // SIG-1725: split question/answer appends and the quota refund.
      save_ask_master_question: {
        Args: {
          p_id: string;
          p_position_key: string;
          p_fen: string;
          p_game_title: string | null;
          p_question: string;
          p_model: string;
        };
        Returns: undefined;
      };
      save_ask_master_answer: {
        Args: { p_id: string; p_question: string; p_answer: string; p_model: string };
        Returns: boolean;
      };
      refund_ask_master_question: {
        Args: { p_user_id: string; p_day: string };
        Returns: boolean;
      };
      record_ask_master_model_request: { Args: { p_site_limit: number }; Returns: boolean };
      // SIG-1102: seed-stable sampling over public.puzzles (serving slice).
      puzzles_window: {
        Args: {
          p_min: number | null;
          p_max: number | null;
          p_theme: string | null;
          p_limit: number | null;
          p_seed: number | null;
          p_exclude: string[] | null;
        };
        Returns: Array<{
          id: string;
          fen: string;
          moves: string[];
          rating: number;
          themes: string[];
          popularity: number | null;
          nb_plays: number | null;
          initial_fen: string | null;
          last_move: string | null;
        }>;
      };
      // SIG-1179: unseen sampling over public.puzzles for signed-in users.
      // Mirrors puzzles_window plus an anti-join against the caller's seen ledger.
      puzzles_unseen: {
        Args: {
          p_min: number | null;
          p_max: number | null;
          p_theme: string | null;
          p_limit: number | null;
          p_seed: number | null;
          p_exclude: string[] | null;
        };
        Returns: Array<{
          id: string;
          fen: string;
          moves: string[];
          rating: number;
          themes: string[];
          popularity: number | null;
          nb_plays: number | null;
          initial_fen: string | null;
          last_move: string | null;
        }>;
      };
      // SIG-1275: ids of the caller's My Games that reach a position.
      my_games_at_position: {
        Args: {
          p_zkey: string;
          p_color: string | null;
          p_result: string | null;
          p_opponent: string | null;
          p_query: string | null;
        };
        Returns: Array<{ id: string }>;
      };
      max_games_per_database: { Args: Record<PropertyKey, never>; Returns: number };
      write_database_game: {
        Args: {
          p_database_id: string;
          p_game_id: string;
          p_operation: string;
          p_game: Json;
          p_positions: Json;
          p_previous_pgn: string | null;
          p_known_ids: string[];
        };
        Returns: undefined;
      };
      swap_database_games: {
        Args: { p_database_id: string };
        Returns: number;
      };
      // SIG-1061: role management RPCs (admin users backend, service role only).
      set_user_role: {
        Args: { p_user_id: string; p_new_role: string; p_changed_by: string; p_reason: string };
        Returns: string;
      };
      admin_list_users: {
        Args: { p_search: string | null; p_role: string | null; p_limit: number | null; p_offset: number | null };
        Returns: Array<{
          id: string;
          email: string;
          role: string;
          created_at: string;
          email_confirmed: boolean;
          total: number;
        }>;
      };
      // SIG-1061: filtered user count for admin_list_users empty pages.
      admin_count_users: {
        Args: { p_search: string | null; p_role: string | null };
        Returns: number;
      };
      // SIG-1655: admin course dashboard reads (service role only).
      admin_course_students: {
        Args: { p_course_id: string };
        Returns: Array<{
          user_id: string;
          email: string | null;
          name: string | null;
          first_opened_at: string | null;
          completed_at: string | null;
          last_activity_at: string | null;
          learned_ids: string[];
          started_ids: string[];
          access_type: string;
        }>;
      };
      admin_course_purchases: {
        Args: { p_course_id: string };
        Returns: Array<{
          user_id: string;
          amount_cents: number;
          currency: string;
          status: string;
          purchased_at: string | null;
          refunded_at: string | null;
          created_at: string;
        }>;
      };
      // SIG-1688: per-student first train/review timestamps (service role only).
      admin_course_study_milestones: {
        Args: { p_course_id: string };
        Returns: Array<{
          user_id: string;
          first_train_at: string | null;
          first_review_at: string | null;
        }>;
      };
      // SIG-1656: admin courses overview, one row per course (service role only).
      admin_courses_overview: {
        Args: { p_days: number | null };
        Returns: Array<{
          course_id: string;
          title: string;
          status: string;
          access_tier: string;
          price_cents: number | null;
          currency: string;
          author_name: string | null;
          updated_at: string;
          students: number;
          active: number;
          completed: number;
          progress_sum: number;
          paid_purchases: number;
          refunded_purchases: number;
          purchases_total: number;
          money: Array<{ currency: string; gross_cents: number; refunded_cents: number }>;
          rating_average: number | null;
          rating_count: number;
        }>;
      };
      // SIG-1062: single-use coach invite acceptance (service role only).
      accept_coach_invite: {
        Args: { p_token_hash: string; p_email: string; p_user_id: string };
        Returns: { ok: boolean; code: string };
      };
      // SIG-1611 / SIG-1613 / SIG-1614 / SIG-1615: online profile index search, rename resolution, and queue.
      search_online_players: {
        Args: { q: string; max_rows?: number };
        Returns: Array<{
          source: string;
          username: string;
          display_username: string;
          name: string | null;
          title: string | null;
          country: string | null;
          last_online: string | null;
          fide_id: number | null;
          rating_standard: number | null;
        }>;
      };
      resolve_online_player_rename: {
        Args: { p_source: string; p_username: string };
        Returns: Array<{
          source: string;
          username: string;
          display_username: string;
          name: string | null;
          title: string | null;
          country: string | null;
          last_online: string | null;
          old_username: string;
          fide_id: number | null;
          rating_standard: number | null;
        }>;
      };
      queue_online_players: {
        Args: { p_source: string; p_usernames: string[]; p_reason: string };
        Returns: number;
      };
      // SIG-1768: opt-out removal from the online players index (service role only).
      optout_online_player: {
        Args: { p_source: string; p_username: string; p_reason?: string | null };
        Returns: undefined;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
