-- SIG-1705: Lock down public.queue_online_players to the server only.
--
-- Previously this SECURITY DEFINER function was granted to anon and
-- authenticated, so anyone with the public (publishable) key could enqueue
-- up to 50 usernames per call and flood public.online_player_queue,
-- bypassing the app's route rate limits. The app now calls it exclusively
-- with the server-only secret-key client (createServiceSupabase), so only
-- service_role (and postgres) keep EXECUTE.
--
-- Note: default privileges in `public` grant EXECUTE to anon/authenticated
-- on newly created functions, so any future DROP + CREATE of this function
-- must repeat this revoke, and the old
-- `grant execute ... to anon, authenticated` lines in earlier migrations
-- must never be copied forward. CREATE OR REPLACE keeps existing grants,
-- so a replaced function body does not re-open access.
revoke execute on function public.queue_online_players(text, text[], text) from public, anon, authenticated;
-- Explicit, so the server path does not depend on default privileges.
grant execute on function public.queue_online_players(text, text[], text) to service_role;

-- Rollback re-opens the flood hole this migration closes. Apply it only
-- together with a revert of the code change (back to the anon client), and
-- only if enqueueing must be restored before a better fix is ready.
-- rollback: grant execute on function public.queue_online_players(text, text[], text) to anon, authenticated;
