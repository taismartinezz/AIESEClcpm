-- Migration 083: pipeline actions.
--
-- 1. Round-robin: a new exchange with no owner goes to the next member of the
--    department that runs the product (members whose term hasn't ended; VPs
--    aren't in the rotation). The department remembers who got the last one.
--    Off until the president turns it on per department (departments.auto_assign):
--    since 20261110001 only the president and the department's VP can open an
--    exchange, so members it hands exchanges to can't see them yet.
-- 2. Contact log: calls, WhatsApps, emails and meetings with an EP. The first
--    one (notes don't count) sets exchanges.first_contacted_at, which the app
--    uses for the "contact within 48h" rule.
-- 3. Drop reason: an exchange can be marked dropped (price, parents, timing,
--    ghosted, other) without losing the stage it reached.
-- 4. Checklist: per-stage items (prep session, visa, insurance...) ticked off
--    per exchange. The items are defined in the app; the table stores ticks.
-- 5. NPS: the 0-10 score (and comment) an EP gives after the exchange.
-- 6. The owner check on exchanges only runs when the owner changes, so an
--    exchange whose owner has left the LC can still be edited and logged.
--
-- If an older copy of this migration ran with auto_assign on, this file
-- doesn't switch existing departments off (a rerun would undo presidents'
-- choices). Check with: select count(*) from departments where auto_assign;

-- ── 1. Round-robin ───────────────────────────────────────────────────────────

alter table departments
  add column if not exists auto_assign           boolean not null default false,
  add column if not exists last_assigned_user_id uuid references user_profiles(id) on delete set null;
-- If an earlier run added it with default true.
alter table departments alter column auto_assign set default false;

-- Runs after trg_exchanges_guard (triggers fire in name order), so the
-- department is already filled in.
create or replace function _exchanges_round_robin()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auto boolean;
  v_last uuid;
  v_next uuid;
begin
  if new.owner_id is not null or new.department_id is null then
    return new;
  end if;
  -- Check without a lock first, so imports into a department with the
  -- rotation off don't hold its row.
  select auto_assign into v_auto from departments where id = new.department_id;
  if not coalesce(v_auto, false) then
    return new;
  end if;
  select auto_assign, last_assigned_user_id into v_auto, v_last
  from departments where id = new.department_id
  for no key update;
  if not coalesce(v_auto, false) then
    return new;
  end if;

  -- The member after the last one assigned, wrapping around.
  select tm.user_id into v_next
  from team_members tm
  where tm.project_id = new.project_id
    and tm.department_id = new.department_id
    and tm.role = 'member'
    and (tm.term_end is null or tm.term_end >= current_date)
  order by (v_last is not null and tm.user_id::text <= v_last::text), tm.user_id::text
  limit 1;
  if v_next is null then
    return new;
  end if;

  new.owner_id := v_next;
  update departments set last_assigned_user_id = v_next where id = new.department_id;
  return new;
end;
$$;

drop trigger if exists trg_exchanges_round_robin on exchanges;
create trigger trg_exchanges_round_robin
  before insert on exchanges
  for each row execute function _exchanges_round_robin();

-- ── 2-5. New columns on exchanges ────────────────────────────────────────────

alter table exchanges
  add column if not exists first_contacted_at timestamptz,
  add column if not exists dropped_at         timestamptz,
  add column if not exists drop_reason        text,
  add column if not exists drop_note          text,
  add column if not exists nps                smallint,
  add column if not exists nps_comment        text;

alter table exchanges drop constraint if exists exchanges_drop_reason_check;
alter table exchanges add constraint exchanges_drop_reason_check
  check (drop_reason is null or drop_reason in ('price', 'parents', 'timing', 'ghosted', 'other'));
alter table exchanges drop constraint if exists exchanges_dropped_has_reason;
alter table exchanges add constraint exchanges_dropped_has_reason
  check ((dropped_at is null) = (drop_reason is null));
alter table exchanges drop constraint if exists exchanges_nps_check;
alter table exchanges add constraint exchanges_nps_check
  check (nps is null or nps between 0 and 10);
alter table exchanges drop constraint if exists exchanges_text_lengths;
alter table exchanges add constraint exchanges_text_lengths
  check (coalesce(length(drop_note), 0) <= 500 and coalesce(length(nps_comment), 0) <= 1000);

-- ── 2. Contact log ───────────────────────────────────────────────────────────

create table if not exists exchange_contacts (
  id          uuid primary key default gen_random_uuid(),
  exchange_id uuid not null references exchanges(id) on delete cascade,
  kind        text not null check (kind in ('call', 'whatsapp', 'email', 'meeting', 'note')),
  body        text check (body is null or length(body) <= 2000),
  happened_at timestamptz not null default now(),
  created_by  uuid references user_profiles(id) on delete set null default auth.uid(),
  created_at  timestamptz not null default now()
);

create index if not exists exchange_contacts_exchange_idx on exchange_contacts (exchange_id, happened_at desc);

-- first_contacted_at = the earliest real contact, kept right when entries are
-- added or removed.
create or replace function _exchange_contacts_sync()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ids uuid[];
  v_id  uuid;
begin
  -- Both exchanges when a contact moves from one to another.
  if tg_op = 'UPDATE' and new.exchange_id is distinct from old.exchange_id then
    v_ids := array[least(old.exchange_id, new.exchange_id), greatest(old.exchange_id, new.exchange_id)];
  else
    v_ids := array[coalesce(new.exchange_id, old.exchange_id)];
  end if;
  foreach v_id in array v_ids loop
    -- Lock first, so the minimum below (a new statement, a new snapshot) sees
    -- contacts committed by anyone logging at the same moment.
    perform 1 from exchanges where id = v_id for no key update;
    update exchanges
    set first_contacted_at = (select min(happened_at) from exchange_contacts where exchange_id = v_id and kind <> 'note')
    where id = v_id;
  end loop;
  return null;
end;
$$;

drop trigger if exists trg_exchange_contacts_sync on exchange_contacts;
create trigger trg_exchange_contacts_sync
  after insert or update or delete on exchange_contacts
  for each row execute function _exchange_contacts_sync();

alter table exchange_contacts enable row level security;

drop policy if exists "see contacts of exchanges you can see" on exchange_contacts;
create policy "see contacts of exchanges you can see" on exchange_contacts
  for select using (exists (
    select 1 from exchanges e
    where e.id = exchange_contacts.exchange_id
      and can_work_on_exchange(e.project_id, e.department_id, e.owner_id)
  ));

drop policy if exists "log contacts on exchanges you work on" on exchange_contacts;
create policy "log contacts on exchanges you work on" on exchange_contacts
  for insert with check (
    created_by = auth.uid()
    and exists (
      select 1 from exchanges e
      where e.id = exchange_contacts.exchange_id
        and can_work_on_exchange(e.project_id, e.department_id, e.owner_id)
    )
  );

drop policy if exists "remove your own contact entries" on exchange_contacts;
create policy "remove your own contact entries" on exchange_contacts
  for delete using (
    created_by = auth.uid()
    and exists (
      select 1 from exchanges e
      where e.id = exchange_contacts.exchange_id
        and can_work_on_exchange(e.project_id, e.department_id, e.owner_id)
    )
  );

-- ── 4. Checklist ─────────────────────────────────────────────────────────────

create table if not exists exchange_checklist (
  exchange_id uuid not null references exchanges(id) on delete cascade,
  item_key    text not null check (item_key ~ '^[a-z][a-z0-9_]{0,39}$'),
  done_by     uuid references user_profiles(id) on delete set null default auth.uid(),
  done_at     timestamptz not null default now(),
  primary key (exchange_id, item_key)
);

alter table exchange_checklist enable row level security;

drop policy if exists "see checklists of exchanges you can see" on exchange_checklist;
create policy "see checklists of exchanges you can see" on exchange_checklist
  for select using (exists (
    select 1 from exchanges e
    where e.id = exchange_checklist.exchange_id
      and can_work_on_exchange(e.project_id, e.department_id, e.owner_id)
  ));

drop policy if exists "tick checklists of exchanges you work on" on exchange_checklist;
create policy "tick checklists of exchanges you work on" on exchange_checklist
  for insert with check (
    done_by = auth.uid()
    and exists (
      select 1 from exchanges e
      where e.id = exchange_checklist.exchange_id
        and can_work_on_exchange(e.project_id, e.department_id, e.owner_id)
    )
  );

drop policy if exists "untick checklists of exchanges you work on" on exchange_checklist;
create policy "untick checklists of exchanges you work on" on exchange_checklist
  for delete using (exists (
    select 1 from exchanges e
    where e.id = exchange_checklist.exchange_id
      and can_work_on_exchange(e.project_id, e.department_id, e.owner_id)
  ));

-- ── first_contacted_at comes only from the contact log ───────────────────────
-- Invoker: the contact trigger above runs as the table owner, so it passes;
-- the app's own writes (authenticated, anon) can't set the date.
create or replace function _exchanges_first_contact_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      new.first_contacted_at := null;
    else
      new.first_contacted_at := old.first_contacted_at;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_exchanges_first_contact_guard on exchanges;
create trigger trg_exchanges_first_contact_guard
  before insert or update on exchanges
  for each row execute function _exchanges_first_contact_guard();

-- ── 6. Owner check only when the owner changes ───────────────────────────────
-- Same as 20261018002, except the owner must be a member only when it is set
-- or changed, not on every edit.
create or replace function _exchanges_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rank integer := array_position(
    array['signed_up', 'applied', 'accepted', 'approved', 'realized', 'finished', 'completed'], new.stage);
begin
  if new.department_id is null then
    select id into new.department_id from departments
    where project_id = new.project_id and new.product = any (products)
    order by sort_order limit 1;
  elsif not exists (select 1 from departments where id = new.department_id and project_id = new.project_id) then
    raise exception 'Department does not belong to this LC';
  end if;
  if new.owner_id is not null
     and (tg_op = 'INSERT' or new.owner_id is distinct from old.owner_id or new.project_id is distinct from old.project_id)
     and not exists (
       select 1 from team_members where project_id = new.project_id and user_id = new.owner_id
     ) then
    raise exception 'The owner must be a member of this LC';
  end if;

  -- Reaching a stage implies the earlier ones. A missing date takes the next
  -- known later date (imports often carry only the latest), else today.
  if v_rank >= 7 then new.completed_at := coalesce(new.completed_at, current_date); end if;
  if v_rank >= 6 then new.finished_at  := coalesce(new.finished_at,  new.completed_at, current_date); end if;
  if v_rank >= 5 then new.realized_at  := coalesce(new.realized_at,  new.finished_at,  current_date); end if;
  if v_rank >= 4 then new.approved_at  := coalesce(new.approved_at,  new.realized_at,  current_date); end if;
  if v_rank >= 3 then new.accepted_at  := coalesce(new.accepted_at,  new.approved_at,  current_date); end if;
  if v_rank >= 2 then new.applied_at   := coalesce(new.applied_at,   new.accepted_at,  current_date); end if;
  new.signed_up_at := least(coalesce(new.signed_up_at, current_date), coalesce(new.applied_at, current_date));
  new.updated_at := now();
  return new;
end;
$$;

-- ── Grants ───────────────────────────────────────────────────────────────────
-- Explicit, for projects without the automatic table grants. No update
-- policy, so no update grant: entries are added and removed, not edited.
revoke all on table exchange_contacts, exchange_checklist from anon;
grant select, insert, delete on table exchange_contacts, exchange_checklist to authenticated;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant select, insert, update, delete on table exchange_contacts, exchange_checklist to service_role;
  end if;
end $$;
revoke execute on function _exchanges_round_robin()         from public, anon, authenticated;
revoke execute on function _exchange_contacts_sync()        from public, anon, authenticated;
revoke execute on function _exchanges_first_contact_guard() from public, anon, authenticated;

notify pgrst, 'reload schema';
