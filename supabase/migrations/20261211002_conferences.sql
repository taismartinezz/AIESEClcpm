-- Conferences, phase 1: the conference as an MC project, its OC roles, its
-- members and OC applications.
--
-- A conference (FallCo, WNCo, SpringCo, Summer LCP Conference) belongs to one
-- MC. MC members create it and run it; its OCP runs it with them ("admins").
-- The OC, led by the OCP, is made of people from the MC's linked LCs who
-- applied for an OC role and were accepted. Facilitators can be added too.
--
-- Who sees what:
--   conferences          the MC; the conference's members; and, once it's out
--                        of draft, members of the MC's linked LCs (to apply,
--                        later to register). Edited by admins only.
--   conference_oc_roles  as the conference. Edited by admins.
--   conference_members   admins and the conference's members. Names through
--                        conference_people(): OC members come from different
--                        LCs and can't read each other's profiles otherwise.
--   applications         admins, everything (conference_applications()).
--                        The applicant: their own, never reviewer_notes
--                        (my_oc_applications()). An LCP: which of their LC's
--                        members applied and the status, nothing more
--                        (lc_oc_applicants()). Nobody else anything.
--
-- MC members are not LC members and see nothing of any LC's data here: the
-- only LC fact on a conference is its host LC's id and name.

create table if not exists conferences (
  id            uuid primary key default gen_random_uuid(),
  mc_id         uuid not null references mcs(id) on delete cascade,
  kind          text not null check (kind in ('fall_co', 'wn_co', 'spring_co', 'summer_lcp')),
  name          text not null check (length(trim(name)) between 1 and 120),
  edition_year  integer not null check (edition_year between 2000 and 2100),
  starts_on     date,
  ends_on       date,
  venue         text check (venue is null or length(venue) <= 200),
  project_id    uuid references projects(id) on delete set null,   -- host LC
  status        text not null default 'draft'
                check (status in ('draft', 'oc_open', 'planning', 'registration_open', 'live', 'done')),
  created_by    uuid references auth.users(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  check (ends_on is null or starts_on is null or ends_on >= starts_on)
);

create index if not exists conferences_mc_idx on conferences (mc_id);

-- An OC role. `key` marks the roles permissions depend on (titles are editable).
create table if not exists conference_oc_roles (
  id             uuid primary key default gen_random_uuid(),
  conference_id  uuid not null references conferences(id) on delete cascade,
  key            text check (key in ('ocp', 'agenda', 'logistics', 'icomm', 'delegate_experience', 'finance', 'partnerships')),
  title          text not null check (length(trim(title)) between 1 and 80),
  description    text check (description is null or length(description) <= 1000),
  seats          integer not null default 1 check (seats between 0 and 100),
  sort_order     integer not null default 0,
  created_at     timestamptz not null default now(),
  unique (conference_id, key)
);

create index if not exists conference_oc_roles_conf_idx on conference_oc_roles (conference_id);

create table if not exists conference_members (
  conference_id  uuid not null references conferences(id) on delete cascade,
  user_id        uuid not null references auth.users(id) on delete cascade,
  role           text not null check (role in ('ocp', 'oc', 'facilitator')),
  oc_role_id     uuid references conference_oc_roles(id) on delete set null,
  created_at     timestamptz not null default now(),
  primary key (conference_id, user_id)
);

create index if not exists conference_members_user_idx on conference_members (user_id);

create table if not exists conference_oc_applications (
  id              uuid primary key default gen_random_uuid(),
  conference_id   uuid not null references conferences(id) on delete cascade,
  oc_role_id      uuid not null references conference_oc_roles(id) on delete cascade,
  second_role_id  uuid references conference_oc_roles(id) on delete set null,
  user_id         uuid not null references auth.users(id) on delete cascade,
  project_id      uuid references projects(id) on delete set null,   -- the applicant's LC
  motivation      text check (motivation is null or length(motivation) <= 4000),
  experience      text check (experience is null or length(experience) <= 4000),
  availability    text check (availability is null or length(availability) <= 1000),
  answers         jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object'),
  status          text not null default 'applied'
                  check (status in ('applied', 'shortlisted', 'interview', 'accepted', 'rejected', 'withdrawn')),
  reviewer_notes  text check (reviewer_notes is null or length(reviewer_notes) <= 4000),
  decided_by      uuid references auth.users(id) on delete set null,
  decided_at      timestamptz,
  created_at      timestamptz not null default now()
);

-- One active (not withdrawn) application per person per conference.
create unique index if not exists conference_oc_applications_active_idx
  on conference_oc_applications (conference_id, user_id) where status <> 'withdrawn';
create index if not exists conference_oc_applications_project_idx on conference_oc_applications (project_id);

-- ── Helpers ──────────────────────────────────────────────────────────────────

-- An MC member of the conference's MC, or its OCP.
create or replace function is_conference_admin(p_conference_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (select 1 from conferences c join mc_members m on m.mc_id = c.mc_id
                 where c.id = p_conference_id and m.user_id = auth.uid())
      or exists (select 1 from conference_members
                 where conference_id = p_conference_id and user_id = auth.uid() and role = 'ocp');
$$;

-- On the MC the conference belongs to (the MC alone names the OCP).
create or replace function is_conference_mc(p_conference_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (select 1 from conferences c join mc_members m on m.mc_id = c.mc_id
                 where c.id = p_conference_id and m.user_id = auth.uid());
$$;

-- On its OC (OCP included) or one of its facilitators.
create or replace function is_conference_member(p_conference_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (select 1 from conference_members where conference_id = p_conference_id and user_id = auth.uid());
$$;

-- The key of the caller's OC role on this conference (agenda, finance…), if any.
create or replace function conference_role_key(p_conference_id uuid)
returns text
language sql
security definer
stable
set search_path = public
as $$
  select r.key from conference_members m join conference_oc_roles r on r.id = m.oc_role_id
  where m.conference_id = p_conference_id and m.user_id = auth.uid();
$$;

-- Can see the conference at all: the MC, its members, and once it's announced
-- (out of draft) members of the MC's linked LCs.
create or replace function can_see_conference(p_conference_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select is_conference_admin(p_conference_id) or is_conference_member(p_conference_id)
      or exists (select 1 from conferences c where c.id = p_conference_id and c.status <> 'draft' and in_lc_of_mc(c.mc_id, null));
$$;

revoke execute on function is_conference_admin(uuid)  from public, anon;
revoke execute on function is_conference_mc(uuid)     from public, anon;
revoke execute on function is_conference_member(uuid) from public, anon;
revoke execute on function conference_role_key(uuid)  from public, anon;
revoke execute on function can_see_conference(uuid)   from public, anon;
grant  execute on function is_conference_admin(uuid)  to authenticated;
grant  execute on function is_conference_mc(uuid)     to authenticated;
grant  execute on function is_conference_member(uuid) to authenticated;
grant  execute on function conference_role_key(uuid)  to authenticated;
grant  execute on function can_see_conference(uuid)   to authenticated;

-- ── RLS ──────────────────────────────────────────────────────────────────────

alter table conferences                enable row level security;
alter table conference_oc_roles        enable row level security;
alter table conference_members         enable row level security;
alter table conference_oc_applications enable row level security;

revoke all on conferences, conference_oc_roles, conference_members, conference_oc_applications from anon;
grant select, update, delete on conferences to authenticated;
grant select, insert, update, delete on conference_oc_roles to authenticated;
grant select, insert, update, delete on conference_members to authenticated;
grant select on conference_oc_applications to authenticated;
grant select, insert, update, delete on conferences, conference_oc_roles, conference_members, conference_oc_applications to service_role;

drop policy if exists "who can see a conference" on conferences;
create policy "who can see a conference" on conferences for select using (can_see_conference(id));
drop policy if exists "admins edit a conference" on conferences;
create policy "admins edit a conference" on conferences for update using (is_conference_admin(id)) with check (is_conference_admin(id));
drop policy if exists "the mc deletes a conference" on conferences;
create policy "the mc deletes a conference" on conferences for delete using (is_mc_member(mc_id));

drop policy if exists "roles show with the conference" on conference_oc_roles;
create policy "roles show with the conference" on conference_oc_roles for select using (can_see_conference(conference_id));
drop policy if exists "admins manage roles" on conference_oc_roles;
create policy "admins manage roles" on conference_oc_roles for insert with check (is_conference_admin(conference_id));
drop policy if exists "admins change roles" on conference_oc_roles;
create policy "admins change roles" on conference_oc_roles for update using (is_conference_admin(conference_id)) with check (is_conference_admin(conference_id));
drop policy if exists "admins remove roles" on conference_oc_roles;
create policy "admins remove roles" on conference_oc_roles for delete using (is_conference_admin(conference_id));

drop policy if exists "the team sees the team" on conference_members;
create policy "the team sees the team" on conference_members for select
  using (is_conference_admin(conference_id) or is_conference_member(conference_id));
drop policy if exists "admins add people" on conference_members;
create policy "admins add people" on conference_members for insert with check (is_conference_admin(conference_id));
drop policy if exists "admins change people" on conference_members;
create policy "admins change people" on conference_members for update using (is_conference_admin(conference_id)) with check (is_conference_admin(conference_id));
drop policy if exists "admins remove people or self leaves" on conference_members;
create policy "admins remove people or self leaves" on conference_members for delete
  using (is_conference_admin(conference_id) or user_id = auth.uid());

-- Applications: admins read them; everyone else uses the RPCs below.
drop policy if exists "admins read applications" on conference_oc_applications;
create policy "admins read applications" on conference_oc_applications for select using (is_conference_admin(conference_id));

-- ── Guards ───────────────────────────────────────────────────────────────────

-- The MC never changes; the host LC is one of the MC's linked LCs; an OCP is
-- only made through an OCP role (or by the MC).
create or replace function _conference_guard()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    new.mc_id := old.mc_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  if new.project_id is not null and not exists (select 1 from projects where id = new.project_id and mc_id = new.mc_id) then
    raise exception 'The host LC must be linked to this MC';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_conference_guard on conferences;
create trigger trg_conference_guard before insert or update on conferences
  for each row execute function _conference_guard();

-- A role picked for a member belongs to that conference; only the MC makes an
-- OCP by hand (an OCP can't make another one). Runs as the caller (not
-- security definer), so current_user tells the API apart from our functions.
create or replace function _conference_member_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.oc_role_id is not null and new.oc_role_id is distinct from (case when tg_op = 'UPDATE' then old.oc_role_id end)
     and current_user in ('authenticated', 'anon')
     and not exists (select 1 from conference_oc_roles where id = new.oc_role_id and conference_id = new.conference_id) then
    raise exception 'That OC role is not part of this conference';
  end if;
  if new.role = 'ocp' and current_user in ('authenticated', 'anon')
     and not is_conference_mc(new.conference_id)
     and (tg_op = 'INSERT' or old.role <> 'ocp') then
    raise exception 'Only the MC names the OCP';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_conference_member_guard on conference_members;
create trigger trg_conference_member_guard before insert or update on conference_members
  for each row execute function _conference_member_guard();

revoke execute on function _conference_guard()        from public, anon, authenticated;
revoke execute on function _conference_member_guard() from public, anon;

-- ── RPCs ─────────────────────────────────────────────────────────────────────

-- The OC roles every conference starts with (editable afterwards).
create or replace function _seed_conference_oc_roles(p_conference_id uuid)
returns void
language sql
security definer
set search_path = public
as $$
  insert into conference_oc_roles (conference_id, key, title, description, seats, sort_order)
  values
    (p_conference_id, 'ocp',                 'OCP',                    'Leads the OC with the MC.', 1, 1),
    (p_conference_id, 'agenda',              'Agenda / Content',       'Builds the agenda and supports facilitators.', 2, 2),
    (p_conference_id, 'logistics',           'Logistics & Venue',      'Venue, rooming, transport and equipment.', 2, 3),
    (p_conference_id, 'icomm',               'iComm',                  'Communication before and during the conference.', 2, 4),
    (p_conference_id, 'delegate_experience', 'Delegate Experience',    'Registration, delegate care and energy.', 2, 5),
    (p_conference_id, 'finance',             'Finance',                'Budget, fees and payments.', 1, 6),
    (p_conference_id, 'partnerships',        'Partnerships',           'Partners and sponsors.', 1, 7)
  on conflict (conference_id, key) do nothing;
$$;

revoke execute on function _seed_conference_oc_roles(uuid) from public, anon, authenticated;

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
  return v_id;
end;
$$;

-- Apply for the OC: members of an LC linked to the MC, while applications are open.
create or replace function apply_to_oc(
  p_conference_id uuid, p_oc_role_id uuid, p_second_role_id uuid default null, p_project_id uuid default null,
  p_motivation text default null, p_experience text default null, p_availability text default null, p_answers jsonb default '{}'::jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conf    conferences;
  v_project uuid := p_project_id;
  v_id      uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into v_conf from conferences where id = p_conference_id;
  if v_conf.id is null or not in_lc_of_mc(v_conf.mc_id, p_project_id) then
    raise exception 'Only members of an LC linked to this MC can apply';
  end if;
  if v_conf.status <> 'oc_open' then raise exception 'OC applications are closed'; end if;
  if v_project is null then
    select tm.project_id into v_project from team_members tm join projects p on p.id = tm.project_id
    where tm.user_id = auth.uid() and p.mc_id = v_conf.mc_id order by tm.joined_at limit 1;
  end if;
  if not exists (select 1 from conference_oc_roles where id = p_oc_role_id and conference_id = p_conference_id)
     or (p_second_role_id is not null and (p_second_role_id = p_oc_role_id
         or not exists (select 1 from conference_oc_roles where id = p_second_role_id and conference_id = p_conference_id))) then
    raise exception 'Pick roles from this conference';
  end if;
  if exists (select 1 from conference_oc_applications where conference_id = p_conference_id and user_id = auth.uid() and status <> 'withdrawn') then
    raise exception 'You already applied to this OC';
  end if;
  insert into conference_oc_applications (conference_id, oc_role_id, second_role_id, user_id, project_id, motivation, experience, availability, answers)
  values (p_conference_id, p_oc_role_id, p_second_role_id, auth.uid(), v_project,
          nullif(trim(p_motivation), ''), nullif(trim(p_experience), ''), nullif(trim(p_availability), ''), coalesce(p_answers, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function withdraw_oc_application(p_application_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update conference_oc_applications set status = 'withdrawn'
  where id = p_application_id and user_id = auth.uid() and status in ('applied', 'shortlisted', 'interview');
  if not found then raise exception 'There is no open application of yours to withdraw'; end if;
end;
$$;

-- Admins move an application along. Accepting puts them on the OC with the role.
create or replace function decide_oc_application(p_application_id uuid, p_status text, p_notes text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_app   conference_oc_applications;
  v_conf  conferences;
  v_key   text;
  v_title text;
begin
  select * into v_app from conference_oc_applications where id = p_application_id;
  if v_app.id is null or not is_conference_admin(v_app.conference_id) then
    raise exception 'Only the MC and the OCP decide applications';
  end if;
  if p_status not in ('applied', 'shortlisted', 'interview', 'accepted', 'rejected') then raise exception 'Unknown status %', p_status; end if;
  if v_app.status = 'withdrawn' then raise exception 'This application was withdrawn'; end if;
  if v_app.user_id = auth.uid() then raise exception 'You can''t decide your own application'; end if;

  update conference_oc_applications
  set status = p_status, reviewer_notes = coalesce(p_notes, reviewer_notes),
      decided_by = auth.uid(), decided_at = now()
  where id = p_application_id;

  select key, title into v_key, v_title from conference_oc_roles where id = v_app.oc_role_id;
  if p_status = 'accepted' then
    -- An OCP role makes them the OCP; only the MC can do that.
    if v_key = 'ocp' and not is_conference_mc(v_app.conference_id) then
      raise exception 'Only the MC names the OCP';
    end if;
    insert into conference_members (conference_id, user_id, role, oc_role_id)
    values (v_app.conference_id, v_app.user_id, case when v_key = 'ocp' then 'ocp' else 'oc' end, v_app.oc_role_id)
    on conflict (conference_id, user_id) do update
      set role = case when conference_members.role = 'ocp' then 'ocp' else excluded.role end, oc_role_id = excluded.oc_role_id;
  elsif v_app.status = 'accepted' then
    -- Un-accepting takes them off the OC again (not if they hold another seat).
    delete from conference_members where conference_id = v_app.conference_id and user_id = v_app.user_id and oc_role_id = v_app.oc_role_id;
  end if;

  if p_status <> v_app.status and p_status in ('shortlisted', 'interview', 'accepted', 'rejected') then
    select * into v_conf from conferences where id = v_app.conference_id;
    insert into notifications (user_id, type, title, body, related_id, link_to)
    values (v_app.user_id, 'conference_application',
            v_conf.name || ': ' || case p_status
              when 'accepted' then 'you''re on the OC'
              when 'rejected' then 'your OC application'
              when 'interview' then 'interview for the OC'
              else 'you''re shortlisted' end,
            case p_status
              when 'accepted' then 'You were accepted as ' || v_title || '.'
              when 'rejected' then 'Thank you for applying for ' || v_title || '. You weren''t selected this time.'
              when 'interview' then 'The OC would like to interview you for ' || v_title || '.'
              else 'Your application for ' || v_title || ' is shortlisted.' end,
            v_app.id, '/conferences');
  end if;
end;
$$;

-- The caller's own applications, without reviewer notes.
create or replace function my_oc_applications()
returns table (id uuid, conference_id uuid, conference_name text, kind text, oc_role_id uuid, oc_role text, second_role_id uuid, second_role text,
               project_id uuid, motivation text, experience text, availability text, answers jsonb, status text, created_at timestamptz, decided_at timestamptz)
language sql
security definer
stable
set search_path = public
as $$
  select a.id, a.conference_id, c.name, c.kind, a.oc_role_id, r1.title, a.second_role_id, r2.title,
         a.project_id, a.motivation, a.experience, a.availability, a.answers, a.status, a.created_at, a.decided_at
  from conference_oc_applications a
  join conferences c on c.id = a.conference_id
  join conference_oc_roles r1 on r1.id = a.oc_role_id
  left join conference_oc_roles r2 on r2.id = a.second_role_id
  where a.user_id = auth.uid()
  order by a.created_at desc;
$$;

-- For the LCP: which of their LC's members applied, for what, and where it stands.
create or replace function lc_oc_applicants(p_project_id uuid)
returns table (application_id uuid, conference_id uuid, conference_name text, member_name text, oc_role text, status text, created_at timestamptz)
language sql
security definer
stable
set search_path = public
as $$
  select a.id, c.id, c.name, up.name, r.title, a.status, a.created_at
  from conference_oc_applications a
  join conferences c on c.id = a.conference_id
  join conference_oc_roles r on r.id = a.oc_role_id
  left join user_profiles up on up.id = a.user_id
  where is_lc_president(p_project_id) and a.project_id = p_project_id
    and exists (select 1 from team_members tm where tm.project_id = p_project_id and tm.user_id = a.user_id)
  order by a.created_at desc;
$$;

-- For admins: every application, with the applicant's name and LC.
create or replace function conference_applications(p_conference_id uuid)
returns table (id uuid, user_id uuid, applicant_name text, lc_name text, oc_role_id uuid, oc_role text, second_role_id uuid, second_role text,
               motivation text, experience text, availability text, answers jsonb, status text, reviewer_notes text,
               decided_at timestamptz, created_at timestamptz)
language sql
security definer
stable
set search_path = public
as $$
  select a.id, a.user_id, up.name, p.name, a.oc_role_id, r1.title, a.second_role_id, r2.title,
         a.motivation, a.experience, a.availability, a.answers, a.status, a.reviewer_notes, a.decided_at, a.created_at
  from conference_oc_applications a
  join conference_oc_roles r1 on r1.id = a.oc_role_id
  left join conference_oc_roles r2 on r2.id = a.second_role_id
  left join user_profiles up on up.id = a.user_id
  left join projects p on p.id = a.project_id
  where a.conference_id = p_conference_id and is_conference_admin(p_conference_id)
  order by a.created_at;
$$;

-- The conference's people, with names (they come from different LCs).
create or replace function conference_people(p_conference_id uuid)
returns table (user_id uuid, name text, avatar_initials text, avatar_color text, role text, oc_role_id uuid, oc_role text, lc_name text)
language sql
security definer
stable
set search_path = public
as $$
  select m.user_id, up.name, up.avatar_initials, up.avatar_color, m.role, m.oc_role_id, r.title,
         (select p.name from team_members tm join projects p on p.id = tm.project_id
          join conferences c on c.id = m.conference_id
          where tm.user_id = m.user_id and p.mc_id = c.mc_id order by tm.joined_at limit 1)
  from conference_members m
  left join user_profiles up on up.id = m.user_id
  left join conference_oc_roles r on r.id = m.oc_role_id
  where m.conference_id = p_conference_id
    and (is_conference_admin(p_conference_id) or is_conference_member(p_conference_id))
  order by case m.role when 'ocp' then 0 when 'oc' then 1 else 2 end, r.sort_order, up.name;
$$;

revoke execute on function create_conference(uuid, text, text, integer, date, date, text, uuid) from public, anon;
revoke execute on function apply_to_oc(uuid, uuid, uuid, uuid, text, text, text, jsonb)       from public, anon;
revoke execute on function withdraw_oc_application(uuid)                                       from public, anon;
revoke execute on function decide_oc_application(uuid, text, text)                             from public, anon;
revoke execute on function my_oc_applications()                                                from public, anon;
revoke execute on function lc_oc_applicants(uuid)                                              from public, anon;
revoke execute on function conference_applications(uuid)                                       from public, anon;
revoke execute on function conference_people(uuid)                                             from public, anon;
grant  execute on function create_conference(uuid, text, text, integer, date, date, text, uuid) to authenticated;
grant  execute on function apply_to_oc(uuid, uuid, uuid, uuid, text, text, text, jsonb)       to authenticated;
grant  execute on function withdraw_oc_application(uuid)                                       to authenticated;
grant  execute on function decide_oc_application(uuid, text, text)                             to authenticated;
grant  execute on function my_oc_applications()                                                to authenticated;
grant  execute on function lc_oc_applicants(uuid)                                              to authenticated;
grant  execute on function conference_applications(uuid)                                       to authenticated;
grant  execute on function conference_people(uuid)                                             to authenticated;

notify pgrst, 'reload schema';
