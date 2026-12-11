-- Migration: the LC builds itself from EXPA, like a puzzle.
--
-- No codes anywhere. "Continue with EXPA" is the whole onboarding:
--
--   * Someone holding a position in an LC (LCP, LCVP, member) joins it with
--     that role, as before. What's new: when the LC isn't on the app yet, the
--     first of them creates it, with its EXPA id, instead of waiting for the
--     LCP. Only an LCP becomes the LC's owner (owner_id gives edit rights and
--     lets its holder make themselves president), so an LC started by anyone
--     else has no owner until its LCP signs in.
--
--   * Someone with no position (an EP, an alumnus, anyone with an EXPA
--     account: anyone can make one and pick a home LC) does not get in. They
--     ask to join their home LC (lc_join_requests); its LCP accepts them, with
--     a role, or declines. They can't start an LC either.
--
--   * expa_lc_roster: the LC's current positions on EXPA, saved by the server
--     when its members sign in. lc_puzzle() compares it with who has joined:
--     the pieces in place and the ones still missing.
--
-- The server stores where someone ask to join as profile.homeLc ({expaId,
-- name, country}), next to profile.placement. Only the server writes either.

-- ── 1. An LC can be without an owner until its LCP arrives ──────────────────
alter table projects alter column owner_id drop not null;

-- LCs started from EXPA get their departments from EXPA too: each function
-- someone holds a position in becomes a department (the usual AIESEC name,
-- which the LCP can change). LCs set up by hand keep the departments their
-- LCP chose.
alter table projects add column if not exists built_from_expa boolean not null default false;

-- Onboarding connects EXPA to an account made before EXPA sign-in, then joins.
alter table expa_oauth_states drop constraint if exists expa_oauth_states_purpose_check;
alter table expa_oauth_states add constraint expa_oauth_states_purpose_check check (purpose in ('connect', 'login', 'join'));

-- ── 2. Requests to join, for people with no position on EXPA ────────────────
create table if not exists lc_join_requests (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references projects(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  name        text,
  created_at  timestamptz not null default now(),
  unique (project_id, user_id)
);

create index if not exists lc_join_requests_project_idx on lc_join_requests (project_id);

alter table lc_join_requests enable row level security;
revoke all on lc_join_requests from anon, authenticated;
grant select on lc_join_requests to authenticated;
grant select, insert, update, delete on lc_join_requests to service_role;

-- Only through join_from_expa(), accept_join_request() and decline_join_request().
drop policy if exists "own request or the lcp" on lc_join_requests;
create policy "own request or the lcp" on lc_join_requests
  for select using (user_id = auth.uid() or is_lc_president(project_id));

-- ── 3. The LC's structure on EXPA ───────────────────────────────────────────
create table if not exists expa_lc_roster (
  expa_lc_id      text not null,
  expa_person_id  text not null,
  full_name       text,
  role            text not null check (role in ('president', 'vp', 'member')),
  department      text,          -- DepartmentKey in src/lib/expa-profile.ts
  synced_at       timestamptz not null default now(),
  primary key (expa_lc_id, expa_person_id)
);

alter table expa_lc_roster enable row level security;   -- no policies: lc_puzzle() reads it
revoke all on expa_lc_roster from anon, authenticated;
grant select, insert, update, delete on expa_lc_roster to service_role;

-- ── 4. Finding an LC by its EXPA id, or the first time by name and country ──
create or replace function _expa_find_lc(p_expa text, p_name text, p_country text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_expa is not null then
    select id into v_id from projects where expa_lc_id = p_expa;
  end if;
  if v_id is null and p_country is not null and lc_name_key(p_name) <> '' then
    select p.id into v_id from projects p
    where p.country_code = p_country and not coalesce(p.is_demo, false)
      and lc_name_key(p.name) = lc_name_key(p_name)
      and (p.expa_lc_id is null or p_expa is null)
    limit 1;
    if v_id is not null and p_expa is not null then
      update projects set expa_lc_id = p_expa where id = v_id and expa_lc_id is null;
    end if;
  end if;
  return v_id;
end;
$$;

revoke execute on function _expa_find_lc(text, text, text) from public, anon, authenticated;

-- The caller's profile from EXPA, when they have none yet.
create or replace function _expa_ensure_profile(p_uid uuid, p_profile jsonb, p_country text, p_timezone text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_full  text;
  v_parts text[];
  v_photo text;
begin
  v_full  := coalesce(nullif(trim(p_profile ->> 'fullName'), ''),
                      (select split_part(email, '@', 1) from auth.users where id = p_uid), 'Member');
  v_parts := regexp_split_to_array(v_full, '\s+');
  v_photo := p_profile ->> 'photoUrl';
  insert into user_profiles (id, name, role, avatar_initials, avatar_color, avatar_url, country_code)
  values (p_uid, left(v_full, 120), 'member',
          upper(left(v_parts[1], 1) || case when cardinality(v_parts) > 1 then left(v_parts[cardinality(v_parts)], 1) else '' end),
          '#B4D4E3', case when v_photo ~* '^https://' then v_photo end, p_country)
  on conflict (id) do nothing;
  if p_timezone is not null and length(p_timezone) between 1 and 64 then
    insert into user_settings (user_id, timezone) values (p_uid, p_timezone) on conflict (user_id) do nothing;
  end if;
end;
$$;

revoke execute on function _expa_ensure_profile(uuid, jsonb, text, text) from public, anon, authenticated;

-- Adds a member to an LC with a role, in a department; a VP leads it when it has no VP yet.
create or replace function _lc_add_member(p_project uuid, p_uid uuid, p_role text, p_dep uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into team_members (project_id, user_id, role, lab_role_id, department_id)
  values (p_project, p_uid, p_role,
          (select id from lab_roles where project_id = p_project and is_system and permission_level = p_role limit 1),
          p_dep)
  on conflict (project_id, user_id) do nothing;
  if p_role = 'vp' and p_dep is not null then
    update departments set vp_user_id = p_uid where id = p_dep and vp_user_id is null;
  end if;
  if p_role = 'president' then
    update projects set owner_id = p_uid where id = p_project and owner_id is null;
  end if;
  delete from lc_join_requests where project_id = p_project and user_id = p_uid;
end;
$$;

revoke execute on function _lc_add_member(uuid, uuid, text, uuid) from public, anon, authenticated;

-- The LC's department for this kind of work, created first in an LC built from
-- EXPA. Names, colours and products as in src/lib/departments.ts.
create or replace function _expa_ensure_department(p_project_id uuid, p_key text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_dep uuid := _expa_department(p_project_id, p_key);
begin
  if v_dep is not null or p_key is null
     or not exists (select 1 from projects where id = p_project_id and built_from_expa) then
    return v_dep;
  end if;
  insert into departments (project_id, name, color, products, is_finance, sort_order)
  select p_project_id, d.name, d.color, d.products, d.is_finance, d.sort_order
  from (values
    ('ogv', 'Outgoing Global Volunteer',      '#F85A40', array['ogv'],          false, 1),
    ('ogt', 'Outgoing Global Talent/Teacher', '#0CB9C1', array['ogta', 'ogte'], false, 2),
    ('igv', 'Incoming Global Volunteer',      '#D9442B', array['igv'],          false, 3),
    ('igt', 'Incoming Global Talent/Teacher', '#0A8F96', array['igta', 'igte'], false, 4),
    ('mkt', 'Marketing',                      '#FFC845', array[]::text[],       false, 5),
    ('tm',  'Talent Management',              '#00C16E', array[]::text[],       false, 6),
    ('fin', 'Finance & Legality',             '#037EF3', array[]::text[],       true,  7),
    ('bd',  'Business Development',           '#7552CC', array[]::text[],       false, 8)
  ) as d(key, name, color, products, is_finance, sort_order)
  where d.key = p_key
  on conflict (project_id, name) do nothing;
  return _expa_department(p_project_id, p_key);
end;
$$;

revoke execute on function _expa_ensure_department(uuid, text) from public, anon, authenticated;

-- ── 5. join_from_expa(): now creates the LC, and handles people with no position ──
create or replace function join_from_expa(p_timezone text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid      uuid := auth.uid();
  v_profile  jsonb;
  v_pl       jsonb;
  v_kind     text;
  v_expa     text;
  v_name     text;
  v_country  text;
  v_role     text;
  v_target   uuid;
  v_title    text;
  v_created  boolean := false;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;

  select profile into v_profile from expa_connections where user_id = v_uid;
  v_pl := v_profile -> 'placement';

  -- No position: ask to join the home LC; its LCP decides.
  if v_pl is null or jsonb_typeof(v_pl) <> 'object' or coalesce(v_pl ->> 'kind', '') not in ('lc', 'mc') then
    v_pl := v_profile -> 'homeLc';
    if v_pl is null or jsonb_typeof(v_pl) <> 'object' then
      return jsonb_build_object('status', 'none');
    end if;
    v_expa    := nullif(trim(v_pl ->> 'expaId'), '');
    v_name    := nullif(trim(v_pl ->> 'name'), '');
    v_country := upper(nullif(trim(v_pl ->> 'country'), ''));
    if v_country !~ '^[A-Z]{2}$' then v_country := null; end if;
    v_target := _expa_find_lc(v_expa, v_name, v_country);
    if v_target is null then
      return jsonb_build_object('status', 'lc_missing', 'kind', 'lc', 'name', v_name);
    end if;
    select name into v_title from projects where id = v_target;
    if exists (select 1 from team_members where project_id = v_target and user_id = v_uid) then
      return jsonb_build_object('status', 'already', 'kind', 'lc', 'id', v_target, 'name', v_title);
    end if;
    perform _expa_ensure_profile(v_uid, v_profile, v_country, p_timezone);
    insert into lc_join_requests (project_id, user_id, name)
    values (v_target, v_uid, (select name from user_profiles where id = v_uid))
    on conflict (project_id, user_id) do nothing;
    return jsonb_build_object('status', 'pending', 'kind', 'lc', 'id', v_target, 'name', v_title);
  end if;

  v_kind    := v_pl ->> 'kind';
  v_expa    := nullif(trim(v_pl ->> 'expaId'), '');
  v_name    := nullif(trim(v_pl ->> 'name'), '');
  v_country := upper(nullif(trim(v_pl ->> 'country'), ''));
  if v_country !~ '^[A-Z]{2}$' then v_country := null; end if;
  v_role    := v_pl ->> 'role';

  if v_kind = 'lc' then
    if v_role is null or v_role not in ('president', 'vp', 'member') then v_role := 'member'; end if;
    v_target := _expa_find_lc(v_expa, v_name, v_country);

    -- Not on the app yet: the first of its members to arrive starts it, when
    -- EXPA said which LC (its id) and what it's called. The owner is its LCP.
    if v_target is null and v_expa is not null and v_name is not null then
      insert into projects (name, owner_id, country_code, expa_lc_id, built_from_expa)
      values (left(case when v_name ~* '^aiesec\M' then v_name else 'AIESEC in ' || v_name end, 120),
              case when v_role = 'president' then v_uid end, v_country, v_expa, true)
      on conflict (expa_lc_id) where expa_lc_id is not null do nothing
      returning id into v_target;
      v_created := v_target is not null;
      -- Someone else started it at the same moment.
      if v_target is null then select id into v_target from projects where expa_lc_id = v_expa; end if;
    end if;

    if v_target is null then
      return jsonb_build_object('status', case when v_role = 'president' then 'create_lc' else 'lc_missing' end,
                                'kind', 'lc', 'name', v_name);
    end if;
    select name into v_title from projects where id = v_target;
    if exists (select 1 from team_members where project_id = v_target and user_id = v_uid) then
      return jsonb_build_object('status', 'already', 'kind', 'lc', 'id', v_target, 'name', v_title);
    end if;
  else
    v_role := case when v_role = 'mcp' then 'mcp' when v_role = 'vp_finance' then 'vp_finance' else 'member' end;
    if v_expa is not null then
      select id, name into v_target, v_title from mcs where expa_mc_id = v_expa;
    end if;
    if v_target is null and v_country is not null then
      select id, name into v_target, v_title from mcs
      where country_code = v_country and (expa_mc_id is null or v_expa is null);
      if v_target is not null and v_expa is not null then
        update mcs set expa_mc_id = v_expa where id = v_target and expa_mc_id is null;
      end if;
    end if;
    if v_target is null then
      return jsonb_build_object('status', case when v_role = 'mcp' then 'create_mc' else 'mc_missing' end,
                                'kind', 'mc', 'name', v_name);
    end if;
    if exists (select 1 from mc_members where mc_id = v_target and user_id = v_uid) then
      return jsonb_build_object('status', 'already', 'kind', 'mc', 'id', v_target, 'name', v_title);
    end if;
  end if;

  perform _expa_ensure_profile(v_uid, v_profile, v_country, p_timezone);

  if v_kind = 'lc' then
    -- The pieces EXPA already knows about (saved by the server at sign-in).
    perform _expa_ensure_department(v_target, r.department)
    from (select distinct department from expa_lc_roster
          where expa_lc_id = (select expa_lc_id from projects where id = v_target) and department is not null) r;
    perform _lc_add_member(v_target, v_uid, v_role, _expa_ensure_department(v_target, v_pl ->> 'department'));
  else
    insert into mc_members (mc_id, user_id, role) values (v_target, v_uid, v_role) on conflict do nothing;
  end if;

  return jsonb_build_object('status', 'joined', 'kind', v_kind, 'id', v_target, 'name', v_title, 'role', v_role,
                            'created', v_created);
end;
$$;

revoke execute on function join_from_expa(text) from public, anon;
grant  execute on function join_from_expa(text) to authenticated;

-- ── 6. The LCP accepts or declines ──────────────────────────────────────────
create or replace function accept_join_request(p_request uuid, p_role text default 'member', p_department uuid default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req lc_join_requests;
begin
  select * into v_req from lc_join_requests where id = p_request;
  if v_req.id is null or not is_lc_president(v_req.project_id) then
    raise exception 'Only the LCP can accept people into the LC';
  end if;
  if p_role is null or p_role not in ('president', 'vp', 'member') then
    raise exception 'Unknown role %', p_role;
  end if;
  if p_department is not null and not exists (select 1 from departments where id = p_department and project_id = v_req.project_id) then
    raise exception 'That department is not in this LC';
  end if;
  perform _lc_add_member(v_req.project_id, v_req.user_id, p_role, p_department);
  return v_req.user_id;
end;
$$;

create or replace function decline_join_request(p_request uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_project uuid;
begin
  select project_id into v_project from lc_join_requests where id = p_request;
  if v_project is null or not is_lc_president(v_project) then
    raise exception 'Only the LCP can decline people';
  end if;
  delete from lc_join_requests where id = p_request;
end;
$$;

revoke execute on function accept_join_request(uuid, text, uuid) from public, anon;
revoke execute on function decline_join_request(uuid)             from public, anon;
grant  execute on function accept_join_request(uuid, text, uuid) to authenticated;
grant  execute on function decline_join_request(uuid)             to authenticated;

-- ── 7. The puzzle: who's in, and who EXPA says is still missing ─────────────
-- Everyone in the LC sees the counts. Names of who hasn't joined: the LCP sees
-- all of them, a VP those of the departments they lead. Requests: the LCP.
create or replace function lc_puzzle(p_project_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_uid     uuid := auth.uid();
  v_lc      text;
  v_pres    boolean;
  v_roster  boolean;
  v_result  jsonb;
begin
  if not auth_is_project_member(p_project_id) then
    return null;   -- nothing about an LC you're not in
  end if;
  select expa_lc_id into v_lc from projects where id = p_project_id;
  v_pres   := is_lc_president(p_project_id);
  v_roster := v_lc is not null and exists (select 1 from expa_lc_roster where expa_lc_id = v_lc);

  with roster as (
    select r.full_name, r.role, _expa_department(p_project_id, r.department) as department_id,
           exists (select 1 from expa_connections c
                   join team_members tm on tm.user_id = c.user_id and tm.project_id = p_project_id
                   where c.expa_person_id = r.expa_person_id) as joined
    from expa_lc_roster r where r.expa_lc_id = v_lc
  )
  select jsonb_build_object(
    'joined',    (select count(*) from team_members where project_id = p_project_id),
    'expected',  case when v_roster then (select count(*) from roster) end,
    'synced_at', (select max(synced_at) from expa_lc_roster where expa_lc_id = v_lc),
    'president', (select up.name from team_members tm join user_profiles up on up.id = tm.user_id
                  where tm.project_id = p_project_id and tm.role = 'president' order by tm.joined_at nulls last limit 1),
    'president_expected', case when v_roster then (select string_agg(full_name, ', ') from roster where role = 'president') end,
    'without_department', (select count(*) from team_members where project_id = p_project_id and department_id is null and role <> 'president'),
    'departments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'name', d.name, 'color', d.color,
        'vp', (select name from user_profiles where id = d.vp_user_id),
        'joined', (select count(*) from team_members tm where tm.project_id = p_project_id and tm.department_id = d.id),
        'expected', case when v_roster then (select count(*) from roster where department_id = d.id) end,
        'missing', case when v_pres or d.vp_user_id = v_uid then coalesce((
            select jsonb_agg(jsonb_build_object('name', full_name, 'role', role) order by role, full_name)
            from roster where department_id = d.id and not joined), '[]'::jsonb) end
      ) order by d.sort_order, d.name)
      from departments d where d.project_id = p_project_id), '[]'::jsonb),
    'missing_elsewhere', case when v_pres then coalesce((
        select jsonb_agg(jsonb_build_object('name', full_name, 'role', role) order by role, full_name)
        from roster where department_id is null and not joined), '[]'::jsonb) end,
    'requests', case when v_pres then coalesce((
        select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'created_at', created_at) order by created_at)
        from lc_join_requests where project_id = p_project_id), '[]'::jsonb) end,
    'can_manage', v_pres
  ) into v_result;
  return v_result;
end;
$$;

revoke execute on function lc_puzzle(uuid) from public, anon;
grant  execute on function lc_puzzle(uuid) to authenticated;

notify pgrst, 'reload schema';
