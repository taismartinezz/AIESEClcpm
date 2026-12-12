-- Chat reactions were readable by every signed-in user across all LCs
-- (select using (true)): message id, user id and emoji. Now a reaction is
-- visible only to people who can see its message, and you can only react to a
-- message you can see. chat_messages' own RLS decides who sees a message, so
-- the subqueries below run with the caller's permissions.

drop policy if exists "message_reactions_select" on message_reactions;
create policy "message_reactions_select"
  on message_reactions for select to authenticated
  using (exists (select 1 from chat_messages m where m.id = message_reactions.message_id));

drop policy if exists "message_reactions_insert" on message_reactions;
create policy "message_reactions_insert"
  on message_reactions for insert to authenticated
  with check (
    user_id = auth.uid()
    and exists (select 1 from chat_messages m where m.id = message_reactions.message_id)
  );

notify pgrst, 'reload schema';
