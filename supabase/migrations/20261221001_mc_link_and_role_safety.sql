-- Migration 081: who an LC belongs to, and which roles EXPA may change.
-- Fixes from testing migrations 079 and 080.
--
--   LCs and MCs        An LC's MC changes only through our own functions, never
--                      by writing projects.mc_id from the app. An LC joins its
--                      country's MC by the country EXPA gives for the LC
--                      (projects.expa_country_code), not the country an LCP
--                      types in. An LC the MCP removed is not added back to
--                      that MC by itself (projects.mc_removed_by). An LC that
--                      EXPA moves to another country leaves the old MC.
--                      An MC's country is set only to the country EXPA gives
--                      for the MC of whoever sets it.
--   MC roles           EXPA changes only roles it set itself, never a role
--                      someone set by hand (Make VP Finance, a handover). It
--                      still turns the VP Finance who set the MC up as MCP
--                      into its VP Finance, but never makes the MC's last MCP
--                      a plain member.
--   Same country       A different EXPA MC in a country that already has an MC
--                      on the app gets "mc_missing" instead of joining it.
--   MC budget          created_by is always the signed-in user. Tags longer
--                      than 40 characters are refused, not dropped.
--
-- Safe to run more than once.

-- ── LCs and MCs ──────────────────────────────────────────────────────────────

alter table projects add column if not exists expa_country_code text
  check (expa_country_code is null or expa_country_code ~ '^[A-Z]{2}$');
alter table projects add column if not exists mc_removed_by uuid references mcs(id) on delete set null;

-- The country of the caller's own EXPA placement, when it's this kind of office
-- (and this office, when an id is given).
create or replace function _expa_placement_country(p_kind text, p_expa_id text default null)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select upper(profile #>> '{placement,country}') from expa_connections
  where user_id = auth.uid()
    and profile #>> '{placement,kind}' = p_kind
    and (p_expa_id is null or profile #>> '{placement,expaId}' = p_expa_id)
    and profile #>> '{placement,country}' ~* '^[a-z]{2}$';
$$;
revoke execute on function _expa_placement_country(text, text) from public, anon;
grant  execute on function _expa_placement_country(text, text) to authenticated;

-- Runs as the caller (not security definer), so current_user tells the API
-- apart from our own functions (as in _expa_entity_ids).
create or replace function _projects_mc_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if current_user in ('authenticated', 'anon') then
    if tg_op = 'INSERT' then
      if new.mc_id is not null then
        raise exception 'An LC joins its MC through EXPA';
      end if;
      new.mc_removed_by := null;
      -- The LC's EXPA id was filled in from its creator's placement; so is its country.
      new.expa_country_code := case when new.expa_lc_id is not null and not coalesce(new.is_demo, false)
                                    then _expa_placement_country('lc', new.expa_lc_id) end;
    else
      if new.mc_id is distinct from old.mc_id then
        raise exception 'Only the MC can add or remove an LC';
      end if;
      new.expa_country_code := old.expa_country_code;
      new.mc_removed_by := old.mc_removed_by;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function _projects_mc_guard() from public, anon, authenticated;

-- An LC belongs to the MC of the country EXPA gives for it.
create or replace function _projects_mc_by_country()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(new.is_demo, false) then return new; end if;
  -- EXPA moved the LC to another country: it leaves the old country's MC.
  if tg_op = 'UPDATE' and old.expa_country_code is not null
     and new.expa_country_code is distinct from old.expa_country_code then
    if new.mc_id is not null and exists (select 1 from mcs where id = new.mc_id and country_code = old.expa_country_code) then
      new.mc_id := null;
    end if;
    new.mc_removed_by := null;
  end if;
  if new.mc_id is null and new.expa_country_code is not null then
    new.mc_id := (select id from mcs where country_code = new.expa_country_code
                   and id is distinct from new.mc_removed_by);
  end if;
  return new;
end;
$$;
revoke execute on function _projects_mc_by_country() from public, anon, authenticated;

-- Triggers run in name order: the guard first, then the link. The old trigger
-- (on country_code, which any LCP can edit) goes.
drop trigger if exists trg_projects_mc_by_country on projects;
drop trigger if exists trg_projects_mc_1_guard on projects;
create trigger trg_projects_mc_1_guard
  before insert or update on projects
  for each row execute function _projects_mc_guard();
drop trigger if exists trg_projects_mc_2_by_country on projects;
create trigger trg_projects_mc_2_by_country
  before insert or update of expa_country_code, mc_id on projects
  for each row execute function _projects_mc_by_country();

-- An MC gets its country's LCs, except the ones it removed.
create or replace function _mcs_link_country_lcs()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.country_code is not null then
    update projects set mc_id = new.id
     where mc_id is null and expa_country_code = new.country_code and not coalesce(is_demo, false)
       and mc_removed_by is distinct from new.id;
  end if;
  return new;
end;
$$;
revoke execute on function _mcs_link_country_lcs() from public, anon, authenticated;

-- An MC's country is only ever the country EXPA gives for the MC of whoever
-- sets it (the MCP in settings, create_mc, join_from_expa).
create or replace function _mcs_country_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is not null and new.country_code is not null
     and new.country_code is distinct from (case when tg_op = 'UPDATE' then old.country_code end)
     and new.country_code is distinct from _expa_placement_country('mc') then
    raise exception 'Your MC''s country comes from EXPA: sign in with the EXPA account of someone on this MC to set it';
  end if;
  return new;
end;
$$;
revoke execute on function _mcs_country_guard() from public, anon, authenticated;

drop trigger if exists trg_mcs_country_guard on mcs;
create trigger trg_mcs_country_guard
  before insert or update of country_code on mcs
  for each row execute function _mcs_country_guard();

-- The MCP removes an LC: it stays out of this MC until it is linked again.
create or replace function unlink_lc_from_mc(p_project_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from projects where id = p_project_id and mc_id is not null and is_mcp(mc_id)) then
    raise exception 'Only the MCP can remove an LC from the MC';
  end if;
  update projects set mc_removed_by = mc_id, mc_id = null where id = p_project_id;
end;
$$;
revoke execute on function unlink_lc_from_mc(uuid) from public, anon;
grant  execute on function unlink_lc_from_mc(uuid) to authenticated;

-- ── MC roles ─────────────────────────────────────────────────────────────────

alter table mc_members add column if not exists role_set_by_hand boolean not null default false;

-- Roles already given (Make VP Finance, handovers) were set by hand; being the
-- MCP only because you set the MC up was not.
do $$
begin
  if not exists (select 1 from mc_members where role_set_by_hand) then
    update mc_members m set role_set_by_hand = true
     where m.role <> 'member'
       and not (m.role = 'mcp' and exists (select 1 from mcs where id = m.mc_id and created_by = m.user_id));
  end if;
end;
$$;

-- Remembers whether a person (Make VP Finance, a handover) or EXPA set the
-- role. Joining, or setting the MC up, is not setting a role by hand.
create or replace function _mc_members_role_source()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.role_set_by_hand := false;
  elsif new.role is distinct from old.role then
    new.role_set_by_hand := not coalesce(current_setting('app.expa_sync', true), '') = 'on';
  else
    new.role_set_by_hand := old.role_set_by_hand;
  end if;
  return new;
end;
$$;
revoke execute on function _mc_members_role_source() from public, anon, authenticated;

drop trigger if exists trg_mc_members_role_source on mc_members;
create trigger trg_mc_members_role_source
  before insert or update on mc_members
  for each row execute function _mc_members_role_source();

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
  v_dep      uuid;
  v_full     text;
  v_parts    text[];
  v_photo    text;
  v_cur_role text;
  v_cur_dep  uuid;
  v_by_hand  boolean;
  v_other_mc text;
  v_updated  boolean := false;
begin
  if v_uid is null then raise exception 'Not signed in'; end if;

  select profile into v_profile from expa_connections where user_id = v_uid;
  v_pl := v_profile -> 'placement';
  if v_pl is null or jsonb_typeof(v_pl) <> 'object' then
    return jsonb_build_object('status', 'none');
  end if;
  v_kind    := v_pl ->> 'kind';
  v_expa    := nullif(trim(v_pl ->> 'expaId'), '');
  v_name    := nullif(trim(v_pl ->> 'name'), '');
  v_country := upper(nullif(trim(v_pl ->> 'country'), ''));
  if v_country !~ '^[A-Z]{2}$' then v_country := null; end if;
  v_role    := v_pl ->> 'role';

  -- Find the LC or MC.
  if v_kind = 'lc' then
    if v_role is null or v_role not in ('president', 'vp', 'member') then v_role := 'member'; end if;
    if v_expa is not null then
      select id, name into v_target, v_title from projects where expa_lc_id = v_expa;
    end if;
    if v_target is null and v_country is not null and lc_name_key(v_name) <> '' then
      select p.id, p.name into v_target, v_title from projects p
      where p.country_code = v_country and not coalesce(p.is_demo, false)
        and lc_name_key(p.name) = lc_name_key(v_name)
        and (p.expa_lc_id is null or v_expa is null)
      limit 1;
      if v_target is not null and v_expa is not null then
        update projects set expa_lc_id = v_expa where id = v_target and expa_lc_id is null;
      end if;
    end if;
    if v_target is null then
      return jsonb_build_object('status', case when v_role = 'president' then 'create_lc' else 'lc_missing' end,
                                'kind', 'lc', 'name', v_name);
    end if;
    -- EXPA says which country this LC is in (and so which MC it belongs to).
    if v_expa is not null and v_country is not null then
      update projects set expa_country_code = v_country
       where id = v_target and expa_lc_id = v_expa and expa_country_code is distinct from v_country;
    end if;
    select role, department_id into v_cur_role, v_cur_dep from team_members where project_id = v_target and user_id = v_uid;
    if found then
      -- Already in: department and VP / member follow EXPA. The LCP is never
      -- changed from EXPA (an LC has one, handed over on purpose).
      perform set_config('app.expa_sync', 'on', true);
      v_dep := _expa_department(v_target, v_pl ->> 'department');
      if v_dep is not null and v_dep is distinct from v_cur_dep then
        update team_members set department_id = v_dep where project_id = v_target and user_id = v_uid;
        v_updated := true;
      end if;
      if v_cur_role <> 'president' and v_role in ('vp', 'member') and v_role <> v_cur_role then
        update team_members
           set role = v_role,
               lab_role_id = (select id from lab_roles where project_id = v_target and is_system and permission_level = v_role limit 1)
         where project_id = v_target and user_id = v_uid;
        if v_role = 'member' then
          update departments set vp_user_id = null where project_id = v_target and vp_user_id = v_uid;
        end if;
        v_updated := true;
      end if;
      if v_role = 'vp' and v_cur_role <> 'president' and coalesce(v_dep, v_cur_dep) is not null then
        update departments set vp_user_id = v_uid where id = coalesce(v_dep, v_cur_dep) and vp_user_id is null;
      end if;
      perform set_config('app.expa_sync', '', true);
      return jsonb_build_object('status', 'already', 'kind', 'lc', 'id', v_target, 'name', v_title,
                                'role', case when v_cur_role = 'president' then 'president' else v_role end, 'updated', v_updated);
    end if;
  elsif v_kind = 'mc' then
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
    -- Not on the app yet: anyone on the MC sets it up from EXPA (no codes), in
    -- their own EXPA role. Until the MCP signs in, it can be without an MCP.
    if v_target is null then
      if v_country is null then
        return jsonb_build_object('status', 'mc_missing', 'kind', 'mc', 'name', v_name);
      end if;
      -- EXPA's office name, as "AIESEC in …" (the MCP can rename it).
      v_title := left(case when v_name ~* '^aiesec' then v_name else 'AIESEC in ' || coalesce(v_name, v_country) end, 80);
      begin
        insert into mcs (name, country_code, created_by, expa_mc_id) values (v_title, v_country, v_uid, v_expa)
        returning id into v_target;
      exception when unique_violation then
        -- The country already has an MC: join it only if it is this EXPA MC.
        select id, name, expa_mc_id into v_target, v_title, v_other_mc from mcs where country_code = v_country;
        if v_target is null or (v_expa is not null and v_other_mc is not null and v_other_mc <> v_expa) then
          return jsonb_build_object('status', 'mc_missing', 'kind', 'mc', 'name', v_name);
        end if;
      end;
    end if;
    -- An MC on the app without a country takes EXPA's.
    if v_country is not null then
      begin
        update mcs set country_code = v_country where id = v_target and country_code is null;
      exception when unique_violation then
        null;
      end;
    end if;
    select role, role_set_by_hand into v_cur_role, v_by_hand from mc_members where mc_id = v_target and user_id = v_uid;
    if found then
      -- Already in: the role follows EXPA, unless someone set it by hand. The
      -- MC's last MCP may become its VP Finance, never a plain member.
      if v_role <> v_cur_role and not v_by_hand
         and not (v_cur_role = 'mcp' and v_role = 'member' and not exists (
           select 1 from mc_members where mc_id = v_target and role = 'mcp' and user_id <> v_uid)) then
        perform set_config('app.expa_sync', 'on', true);
        update mc_members set role = v_role where mc_id = v_target and user_id = v_uid;
        perform set_config('app.expa_sync', '', true);
        v_cur_role := v_role;
        v_updated := true;
      end if;
      return jsonb_build_object('status', 'already', 'kind', 'mc', 'id', v_target, 'name', v_title, 'role', v_cur_role, 'updated', v_updated);
    end if;
  else
    return jsonb_build_object('status', 'none');
  end if;

  -- Their profile, from EXPA, when they have none yet.
  v_full  := coalesce(nullif(trim(v_profile ->> 'fullName'), ''),
                      (select split_part(email, '@', 1) from auth.users where id = v_uid), 'Member');
  v_parts := regexp_split_to_array(v_full, '\s+');
  v_photo := v_profile ->> 'photoUrl';
  insert into user_profiles (id, name, role, avatar_initials, avatar_color, avatar_url, country_code)
  values (v_uid, left(v_full, 120), 'member',
          upper(left(v_parts[1], 1) || case when cardinality(v_parts) > 1 then left(v_parts[cardinality(v_parts)], 1) else '' end),
          '#B4D4E3', case when v_photo ~* '^https://' then v_photo end, v_country)
  on conflict (id) do nothing;
  if p_timezone is not null and length(p_timezone) between 1 and 64 then
    insert into user_settings (user_id, timezone) values (v_uid, p_timezone) on conflict (user_id) do nothing;
  end if;

  if v_kind = 'lc' then
    v_dep := _expa_department(v_target, v_pl ->> 'department');
    insert into team_members (project_id, user_id, role, lab_role_id, department_id)
    values (v_target, v_uid, v_role,
            (select id from lab_roles where project_id = v_target and is_system and permission_level = v_role limit 1),
            v_dep)
    on conflict (project_id, user_id) do nothing;
    if v_role = 'vp' and v_dep is not null then
      update departments set vp_user_id = v_uid where id = v_dep and vp_user_id is null;
    end if;
  else
    insert into mc_members (mc_id, user_id, role) values (v_target, v_uid, v_role) on conflict do nothing;
  end if;

  return jsonb_build_object('status', 'joined', 'kind', v_kind, 'id', v_target, 'name', v_title, 'role', v_role);
end;
$$;

revoke execute on function join_from_expa(text) from public, anon;
grant  execute on function join_from_expa(text) to authenticated;

-- ── Backfill ─────────────────────────────────────────────────────────────────

-- Each EXPA LC's country, from the EXPA profiles of people placed in it.
update projects p set expa_country_code = c.country
  from (
    select distinct on (profile #>> '{placement,expaId}')
           profile #>> '{placement,expaId}' as expa_id,
           upper(profile #>> '{placement,country}') as country
      from expa_connections
     where profile #>> '{placement,kind}' = 'lc'
       and profile #>> '{placement,country}' ~* '^[a-z]{2}$'
     order by profile #>> '{placement,expaId}', updated_at desc
  ) c
 where p.expa_lc_id = c.expa_id and p.expa_country_code is distinct from c.country
   and not coalesce(p.is_demo, false);

-- ── MC budget ────────────────────────────────────────────────────────────────

-- created_by is whoever is signed in, and stays as it was.
create or replace function _mc_budget_created_by()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    if auth.uid() is not null then new.created_by := auth.uid(); end if;
  else
    new.created_by := old.created_by;
  end if;
  return new;
end;
$$;
revoke execute on function _mc_budget_created_by() from public, anon, authenticated;

drop trigger if exists mc_budget_lines_created_by on mc_budget_lines;
create trigger mc_budget_lines_created_by before insert or update on mc_budget_lines
  for each row execute function _mc_budget_created_by();
drop trigger if exists mc_budget_payments_created_by on mc_budget_payments;
create trigger mc_budget_payments_created_by before insert or update on mc_budget_payments
  for each row execute function _mc_budget_created_by();

-- A payment belongs to its line's MC, and falls inside that line's year (1 July to 30 June).
create or replace function _mc_budget_payments_check()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_line mc_budget_lines;
begin
  select * into v_line from mc_budget_lines where id = new.line_id;
  if not found then raise exception 'No such budget line'; end if;
  new.mc_id := v_line.mc_id;
  new.description := trim(new.description);
  if exists (select 1 from unnest(new.tags) x where length(trim(x)) > 40) then
    raise exception 'A tag can be up to 40 characters';
  end if;
  new.tags := coalesce((select array_agg(distinct t order by t) from unnest(new.tags) x, lateral (select trim(x) as t) y where t <> ''), '{}');
  new.updated_at := now();
  if new.paid_on < make_date(v_line.fy_start, 7, 1) or new.paid_on > make_date(v_line.fy_start + 1, 6, 30) then
    raise exception 'The date must fall in the budget year (1 July % to 30 June %)', v_line.fy_start, v_line.fy_start + 1;
  end if;
  return new;
end;
$$;

notify pgrst, 'reload schema';
