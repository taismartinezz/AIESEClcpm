-- Conferences, phase 3: the agenda (sessions) and session outlines (blocks).
--
-- Who sees: the conference team (OC, facilitators, admins).
-- Who edits: admins and the Agenda role edit every session; a facilitator edits
-- their own sessions' content and outline, but not who facilitates them.
-- Facilitators are picked from the conference team or the MC (anyone else is
-- named in free text), so LC rosters are never exposed to the MC.

create table if not exists conference_sessions (
  id               uuid primary key default gen_random_uuid(),
  conference_id    uuid not null references conferences(id) on delete cascade,
  day_id           uuid not null references conference_days(id) on delete cascade,
  title            text not null check (char_length(trim(title)) between 1 and 200),
  starts_at        time not null,
  ends_at          time not null,
  kind             text not null default 'plenary' check (kind in
                     ('plenary', 'lead', 'functional', 'capacity_building', 'planning', 'special_event',
                      'break', 'roll_call', 'chair', 'meal', 'rest')),
  audience         text not null default 'all' check (char_length(audience) between 1 and 60),
  room             text check (char_length(room) <= 100),
  facilitator_1    uuid references auth.users(id) on delete set null,
  facilitator_2    uuid references auth.users(id) on delete set null,
  facilitator_text text check (char_length(facilitator_text) <= 200),
  element          text check (element in ('water', 'earth', 'air', 'fire')),
  mood             text check (mood in ('endorphin', 'serotonin', 'oxytocin', 'dopamine')),
  outline_done     boolean not null default false,
  dry_run          boolean not null default false,
  ppt_done         boolean not null default false,
  wet_run          boolean not null default false,
  final_ppt_linked boolean not null default false,
  needs_sent       boolean not null default false,
  slides_url       text check (slides_url is null or slides_url ~* '^https?://'),
  notes            text check (char_length(notes) <= 4000),
  -- Outline
  objective        text check (char_length(objective) <= 2000),
  key_takeaways    text check (char_length(key_takeaways) <= 4000),
  methodology      text check (char_length(methodology) <= 4000),
  materials        text check (char_length(materials) <= 2000),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (ends_at > starts_at or ends_at = '24:00'),
  check (facilitator_2 is null or facilitator_2 is distinct from facilitator_1)
);

create index if not exists conference_sessions_day_idx on conference_sessions (day_id, starts_at);
create index if not exists conference_sessions_conf_idx on conference_sessions (conference_id);

create table if not exists conference_session_blocks (
  id          uuid primary key default gen_random_uuid(),
  session_id  uuid not null references conference_sessions(id) on delete cascade,
  starts_at   time not null,
  ends_at     time not null,
  topic       text check (char_length(topic) <= 200),
  method      text check (char_length(method) <= 1000),
  notes       text check (char_length(notes) <= 2000),
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  check (ends_at > starts_at or ends_at = '24:00')
);

create index if not exists conference_session_blocks_session_idx on conference_session_blocks (session_id, starts_at);

-- ── Helpers ──────────────────────────────────────────────────────────────────

-- Admins and the Agenda role run the agenda.
create or replace function can_manage_agenda(p_conference_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select is_conference_admin(p_conference_id) or coalesce(conference_role_key(p_conference_id) = 'agenda', false);
$$;

-- Runs the agenda, or facilitates this session.
create or replace function can_edit_session(p_session_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from conference_sessions s
    where s.id = p_session_id
      and (can_manage_agenda(s.conference_id) or auth.uid() in (s.facilitator_1, s.facilitator_2))
  );
$$;

-- The conference a session belongs to, for its team only (block policies use it).
create or replace function session_conference(p_session_id uuid)
returns uuid
language sql
security definer
stable
set search_path = public
as $$
  select conference_id from conference_sessions where id = p_session_id and can_plan_conference(conference_id);
$$;

revoke execute on function can_manage_agenda(uuid)  from public, anon;
revoke execute on function can_edit_session(uuid)   from public, anon;
revoke execute on function session_conference(uuid) from public, anon;
grant  execute on function can_manage_agenda(uuid)  to authenticated;
grant  execute on function can_edit_session(uuid)   to authenticated;
grant  execute on function session_conference(uuid) to authenticated;

-- ── RLS ──────────────────────────────────────────────────────────────────────

alter table conference_sessions       enable row level security;
alter table conference_session_blocks enable row level security;

revoke all on conference_sessions, conference_session_blocks from anon;
grant select, insert, update, delete on conference_sessions, conference_session_blocks to authenticated;
grant select, insert, update, delete on conference_sessions, conference_session_blocks to service_role;

drop policy if exists "the team sees the agenda" on conference_sessions;
create policy "the team sees the agenda" on conference_sessions for select using (can_plan_conference(conference_id));
drop policy if exists "the agenda team adds sessions" on conference_sessions;
create policy "the agenda team adds sessions" on conference_sessions for insert with check (can_manage_agenda(conference_id));
drop policy if exists "the agenda team or facilitators edit sessions" on conference_sessions;
create policy "the agenda team or facilitators edit sessions" on conference_sessions for update
  using (can_manage_agenda(conference_id) or auth.uid() in (facilitator_1, facilitator_2))
  with check (can_plan_conference(conference_id));
drop policy if exists "the agenda team removes sessions" on conference_sessions;
create policy "the agenda team removes sessions" on conference_sessions for delete using (can_manage_agenda(conference_id));

drop policy if exists "the team sees outlines" on conference_session_blocks;
create policy "the team sees outlines" on conference_session_blocks for select using (can_plan_conference(session_conference(session_id)));
drop policy if exists "editors add blocks" on conference_session_blocks;
create policy "editors add blocks" on conference_session_blocks for insert with check (can_edit_session(session_id));
drop policy if exists "editors change blocks" on conference_session_blocks;
create policy "editors change blocks" on conference_session_blocks for update using (can_edit_session(session_id)) with check (can_edit_session(session_id));
drop policy if exists "editors remove blocks" on conference_session_blocks;
create policy "editors remove blocks" on conference_session_blocks for delete using (can_edit_session(session_id));

-- ── Guards ───────────────────────────────────────────────────────────────────

-- The day is one of the conference's; facilitators are on the team or the MC;
-- only the agenda team reassigns facilitators; a session never changes conference.
create or replace function _conference_session_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.conference_id <> old.conference_id then raise exception 'A session can''t move to another conference'; end if;
    new.created_at := old.created_at;
    new.updated_at := now();
    if auth.uid() is not null and not can_manage_agenda(new.conference_id)
       and (new.facilitator_1 is distinct from old.facilitator_1 or new.facilitator_2 is distinct from old.facilitator_2
            or new.facilitator_text is distinct from old.facilitator_text) then
      raise exception 'Only the agenda team changes who facilitates';
    end if;
  end if;
  if not exists (select 1 from conference_days where id = new.day_id and conference_id = new.conference_id) then
    raise exception 'That day is not part of this conference';
  end if;
  if exists (
    select 1 from unnest(array[new.facilitator_1, new.facilitator_2]) as f(id)
    where f.id is not null
      and f.id is distinct from (case when tg_op = 'UPDATE' then old.facilitator_1 end)
      and f.id is distinct from (case when tg_op = 'UPDATE' then old.facilitator_2 end)
      and not exists (select 1 from conference_members where conference_id = new.conference_id and user_id = f.id)
      and not exists (select 1 from conferences c join mc_members m on m.mc_id = c.mc_id where c.id = new.conference_id and m.user_id = f.id)
  ) then
    raise exception 'A facilitator must be on the conference team or the MC';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_conference_session_guard on conference_sessions;
create trigger trg_conference_session_guard before insert or update on conference_sessions
  for each row execute function _conference_session_guard();

-- A block never moves to another session.
create or replace function _conference_block_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.session_id <> old.session_id then raise exception 'A block can''t move to another session'; end if;
  return new;
end;
$$;

drop trigger if exists trg_conference_block_guard on conference_session_blocks;
create trigger trg_conference_block_guard before update on conference_session_blocks
  for each row execute function _conference_block_guard();

revoke execute on function _conference_session_guard() from public, anon, authenticated;
revoke execute on function _conference_block_guard()   from public, anon, authenticated;
