-- Conferences, phase 2: identity, days and the planning timeline.
--
-- Identity (main message, audience insight, objectives) lives on conferences:
-- everyone who can see the conference reads it, admins edit it (the existing
-- "admins edit a conference" policy).
-- Days are visible with the conference; the OC and admins edit them.
-- The timeline is the OC's working plan: only the OC and admins see or edit it.

-- ── Identity ─────────────────────────────────────────────────────────────────

alter table conferences add column if not exists main_message          text check (char_length(main_message) <= 200);
alter table conferences add column if not exists audience_insight      text check (char_length(audience_insight) <= 4000);
alter table conferences add column if not exists objective_operational text check (char_length(objective_operational) <= 2000);
alter table conferences add column if not exists objective_educational text check (char_length(objective_educational) <= 2000);
alter table conferences add column if not exists objective_cultural    text check (char_length(objective_cultural) <= 2000);

-- ── Days ─────────────────────────────────────────────────────────────────────

create table if not exists conference_days (
  id             uuid primary key default gen_random_uuid(),
  conference_id  uuid not null references conferences(id) on delete cascade,
  day_index      integer not null check (day_index between 0 and 30),   -- 0 = arrival
  date           date,
  theme          text check (char_length(theme) <= 200),
  focus          text check (char_length(focus) <= 2000),
  content        text check (char_length(content) <= 4000),
  currents_track text check (char_length(currents_track) <= 2000),
  key_message    text check (char_length(key_message) <= 500),
  created_at     timestamptz not null default now(),
  unique (conference_id, day_index)
);

-- ── Timeline ─────────────────────────────────────────────────────────────────

create table if not exists conference_timeline_items (
  id            uuid primary key default gen_random_uuid(),
  conference_id uuid not null references conferences(id) on delete cascade,
  track         text not null default 'custom' check (track in ('agenda', 'oc', 'venue', 'icomm', 'custom')),
  title         text not null check (char_length(trim(title)) between 1 and 200),
  starts_on     date,
  ends_on       date,
  owner_id      uuid references auth.users(id) on delete set null,
  done          boolean not null default false,
  sort_order    integer not null default 0,
  created_at    timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);

create index if not exists conference_timeline_items_conf_idx on conference_timeline_items (conference_id, sort_order);

-- Who plans: the OC (any role) and the admins.
create or replace function can_plan_conference(p_conference_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select is_conference_admin(p_conference_id) or is_conference_member(p_conference_id);
$$;

revoke execute on function can_plan_conference(uuid) from public, anon;
grant  execute on function can_plan_conference(uuid) to authenticated;

alter table conference_days           enable row level security;
alter table conference_timeline_items enable row level security;

revoke all on conference_days, conference_timeline_items from anon;
grant select, insert, update, delete on conference_days, conference_timeline_items to authenticated;
grant select, insert, update, delete on conference_days, conference_timeline_items to service_role;

drop policy if exists "days show with the conference" on conference_days;
create policy "days show with the conference" on conference_days for select using (can_see_conference(conference_id));
drop policy if exists "the team adds days" on conference_days;
create policy "the team adds days" on conference_days for insert with check (can_plan_conference(conference_id));
drop policy if exists "the team edits days" on conference_days;
create policy "the team edits days" on conference_days for update using (can_plan_conference(conference_id)) with check (can_plan_conference(conference_id));
drop policy if exists "the team removes days" on conference_days;
create policy "the team removes days" on conference_days for delete using (can_plan_conference(conference_id));

drop policy if exists "the team sees the timeline" on conference_timeline_items;
create policy "the team sees the timeline" on conference_timeline_items for select using (can_plan_conference(conference_id));
drop policy if exists "the team adds to the timeline" on conference_timeline_items;
create policy "the team adds to the timeline" on conference_timeline_items for insert with check (can_plan_conference(conference_id));
drop policy if exists "the team edits the timeline" on conference_timeline_items;
create policy "the team edits the timeline" on conference_timeline_items for update using (can_plan_conference(conference_id)) with check (can_plan_conference(conference_id));
drop policy if exists "the team removes timeline items" on conference_timeline_items;
create policy "the team removes timeline items" on conference_timeline_items for delete using (can_plan_conference(conference_id));

-- A row never moves to another conference.
create or replace function _conference_planning_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.conference_id <> old.conference_id then
    raise exception 'A row can''t move to another conference';
  end if;
  return new;
end;
$$;

create or replace function _conference_timeline_owner_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.owner_id is not null
     and new.owner_id is distinct from (case when tg_op = 'UPDATE' then old.owner_id end)
     and not exists (select 1 from conference_members where conference_id = new.conference_id and user_id = new.owner_id)
     and not exists (select 1 from conferences c join mc_members m on m.mc_id = c.mc_id where c.id = new.conference_id and m.user_id = new.owner_id) then
    raise exception 'The owner must be on the OC or the MC';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_conference_days_guard on conference_days;
create trigger trg_conference_days_guard before update on conference_days
  for each row execute function _conference_planning_guard();
drop trigger if exists trg_conference_timeline_guard on conference_timeline_items;
create trigger trg_conference_timeline_guard before update on conference_timeline_items
  for each row execute function _conference_planning_guard();

drop trigger if exists trg_conference_timeline_owner_guard on conference_timeline_items;
create trigger trg_conference_timeline_owner_guard before insert or update on conference_timeline_items
  for each row execute function _conference_timeline_owner_guard();

revoke execute on function _conference_planning_guard()        from public, anon, authenticated;
revoke execute on function _conference_timeline_owner_guard() from public, anon, authenticated;

-- ── Seeding ──────────────────────────────────────────────────────────────────

-- The planning template, as days relative to the first conference day.
-- Mirrors TIMELINE_TEMPLATE in src/lib/conferences.ts (a unit test keeps them equal).
create or replace function _seed_conference_timeline(p_conference_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_start date;
  v_count integer;
begin
  select starts_on into v_start from conferences where id = p_conference_id;
  if v_start is null or exists (select 1 from conference_timeline_items where conference_id = p_conference_id) then
    return 0;
  end if;
  insert into conference_timeline_items (conference_id, track, title, starts_on, ends_on, sort_order)
  select p_conference_id, t.track, t.title, v_start + t.from_day, v_start + greatest(t.from_day, t.to_day), t.sort_order
  from (values
    ('agenda', 'Realization pre-meeting', -84, -84, 1),
    ('agenda', 'Budget', -84, -70, 2),
    ('agenda', 'Session allocation', -70, -56, 3),
    ('agenda', 'Delegate applications', -56, -21, 4),
    ('agenda', 'Session outlines', -49, -28, 5),
    ('agenda', 'Dry runs', -28, -14, 6),
    ('agenda', 'PPTs', -21, -10, 7),
    ('agenda', 'Wet runs with AM', -10, -5, 8),
    ('agenda', 'Session needs', -14, -7, 9),
    ('agenda', 'Chair dry run', -5, -3, 10),
    ('agenda', 'CT meeting', -2, -2, 11),
    ('agenda', 'Equipment check', -1, -1, 12),
    ('agenda', 'Realization post-meeting', 7, 7, 13),
    ('agenda', 'Conference output release', 7, 14, 14),
    ('oc', 'OC meetings', -84, -1, 15),
    ('oc', 'General prep', -56, -7, 16),
    ('oc', 'Sugar cubes', -21, -7, 17),
    ('oc', 'Badges', -14, -5, 18),
    ('oc', 'Merch', -42, -14, 19),
    ('venue', 'Pay venue, round 1', -70, -63, 20),
    ('venue', 'Pay venue, round 2', -21, -14, 21),
    ('venue', 'Rooming', -14, -5, 22),
    ('venue', 'Info email', -7, -5, 23),
    ('icomm', 'Registration open', -56, -56, 24),
    ('icomm', 'IG stories', -56, 0, 25),
    ('icomm', 'Feed post', -49, -49, 26),
    ('icomm', 'Carousel', -35, -35, 27),
    ('icomm', 'Reels', -28, -7, 28),
    ('icomm', 'Video', -14, -14, 29),
    ('icomm', 'Takeover', 0, 3, 30)
  ) as t(track, title, from_day, to_day, sort_order);
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Day 0 (arrival) to the last day, dated from the start.
create or replace function _seed_conference_days(p_conference_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_start date;
  v_end date;
  v_count integer;
begin
  select starts_on, ends_on into v_start, v_end from conferences where id = p_conference_id;
  if v_start is null or exists (select 1 from conference_days where conference_id = p_conference_id) then
    return 0;
  end if;
  insert into conference_days (conference_id, day_index, date)
  select p_conference_id, i, v_start + i
  from generate_series(0, least(greatest(coalesce(v_end, v_start) - v_start, 0), 14)) as i;
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function _seed_conference_timeline(uuid) from public, anon, authenticated;
revoke execute on function _seed_conference_days(uuid)     from public, anon, authenticated;

-- For a conference created before its dates were set: admins fill in the days
-- and the template once the start date is known. Returns how many rows were added.
create or replace function seed_conference_plan(p_conference_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_conference_admin(p_conference_id) then raise exception 'Only the MC or the OCP can do that'; end if;
  if (select starts_on from conferences where id = p_conference_id) is null then raise exception 'Set the start date first'; end if;
  return _seed_conference_days(p_conference_id) + _seed_conference_timeline(p_conference_id);
end;
$$;

revoke execute on function seed_conference_plan(uuid) from public, anon;
grant  execute on function seed_conference_plan(uuid) to authenticated;

create or replace function create_conference(
  p_mc_id uuid, p_kind text, p_name text, p_edition_year integer,
  p_starts_on date default null, p_ends_on date default null, p_venue text default null, p_project_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not is_mc_member(p_mc_id) then raise exception 'Only the MC creates conferences'; end if;
  insert into conferences (mc_id, kind, name, edition_year, starts_on, ends_on, venue, project_id, created_by)
  values (p_mc_id, p_kind, trim(p_name), p_edition_year, p_starts_on, p_ends_on, nullif(trim(p_venue), ''), p_project_id, auth.uid())
  returning id into v_id;
  perform _seed_conference_oc_roles(v_id);
  perform _seed_conference_days(v_id);
  perform _seed_conference_timeline(v_id);
  return v_id;
end;
$$;
