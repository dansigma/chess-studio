-- SIG-1725: persist the question as soon as it is sent, append the answer
-- when generation finishes (idempotently), and refund the quota reservation
-- when no answer is delivered.

-- Append only the user turn; on retry the last message is already that same
-- question, so the guard keeps the append idempotent. Session-scoped like
-- save_ask_master_conversation_turn: RLS exposes only the owner's rows.
create function public.save_ask_master_question(
  p_id uuid, p_position_key text, p_fen text, p_game_title text,
  p_question text, p_model text
)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.ask_master_conversations as conversation
    (id, user_id, position_key, fen, game_title, messages, model)
  values
    (p_id, (select auth.uid()), p_position_key, p_fen, p_game_title,
      pg_catalog.jsonb_build_array(
        pg_catalog.jsonb_build_object('role', 'user', 'text', p_question)
      ), p_model)
  on conflict (id) do update
    set messages = conversation.messages || excluded.messages,
        model = excluded.model,
        updated_at = pg_catalog.clock_timestamp()
    where conversation.user_id = (select auth.uid())
      and (conversation.messages -> -1 ->> 'role' <> 'user'
        or conversation.messages -> -1 ->> 'text' is distinct from p_question);
$$;

revoke all on function public.save_ask_master_question(uuid, text, text, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.save_ask_master_question(uuid, text, text, text, text, text)
  to authenticated;

-- Append only the assistant turn, and only while the conversation still ends
-- with the question it answers: a retry after a successful append (or an
-- append for a question that was never saved) is a no-op reported as false.
create function public.save_ask_master_answer(
  p_id uuid, p_question text, p_answer text, p_model text
)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
begin
  update public.ask_master_conversations as conversation
    set messages = conversation.messages || pg_catalog.jsonb_build_array(
          pg_catalog.jsonb_build_object('role', 'assistant', 'text', p_answer)
        ),
        model = p_model,
        updated_at = pg_catalog.clock_timestamp()
    where conversation.id = p_id
      and conversation.user_id = (select auth.uid())
      and conversation.messages -> -1 ->> 'role' = 'user'
      and conversation.messages -> -1 ->> 'text' = p_question;
  return found;
end;
$$;

revoke all on function public.save_ask_master_answer(uuid, text, text, text)
  from public, anon, authenticated, service_role;
grant execute on function public.save_ask_master_answer(uuid, text, text, text)
  to authenticated;

-- Give back one reserved question (and its site model request) for the UTC
-- day it was charged on. Locks the site row before the user row, the same
-- order consume_ask_master_question uses, so the two cannot deadlock.
-- Called only by the server route (service role) after it has verified the
-- user and knows the answer was not delivered.
create function public.refund_ask_master_question(p_user_id uuid, p_day date)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  refunded boolean := false;
begin
  if p_user_id is null or p_day is null then
    return false;
  end if;

  perform 1 from public.ask_master_usage
    where user_id is null and day = p_day
    for update;
  if not found then
    return false;
  end if;

  update public.ask_master_usage
    set questions = questions - 1
    where user_id = p_user_id and day = p_day and questions > 0;
  refunded := found;

  if refunded then
    update public.ask_master_usage
      set model_requests = greatest(model_requests - 1, 0)
      where user_id is null and day = p_day;
  end if;

  return refunded;
end;
$$;

revoke all on function public.refund_ask_master_question(uuid, date)
  from public, anon, authenticated, service_role;
grant execute on function public.refund_ask_master_question(uuid, date) to service_role;
