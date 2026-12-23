-- Migration 082: follow-ups to 081, from testing it.
--
--   An LC's EXPA country   EXPA gives each person's home MC as the LC's country,
--                          so one member placed from another country could flip
--                          it. It is now set only while it is empty, or by the
--                          LC president's sign-in. A country change no longer
--                          clears the MCP's "removed" mark. The backfill takes
--                          the country most people in the LC have, and skips ties.
--   Wrong links            LCs in an MC of another country than EXPA gives for
--                          them leave it (and join the right one, if it's here).
--   create_mc              Only the MCP in EXPA, for their own country.
--   LC codes               No longer link an LC to an MC. A president can still
--                          take their LC out of its MC.
--   MC country             An MCP may set it while it is empty (one MC per country
--                          still holds). Otherwise it is EXPA's.
--   Adding an LC           The MCP adds an LC in their country that isn't linked:
--                          one not on EXPA, or one they removed before.
--   Hand-set MC roles      Last for the term they were set in. From the next term
--                          EXPA decides again.
--
-- Safe to run more than once. Needs 081 (20261221001_mc_link_and_role_safety.sql).

-- ── An LC's EXPA country ─────────────────────────────────────────────────────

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
     and new.expa_country_code is distinct from old.expa_country_code
     and new.mc_id is not null
     and exists (select 1 from mcs where id = new.mc_id and country_code = old.expa_country_code) then
    new.mc_id := null;
  end if;
  if new.mc_id is null and new.expa_country_code is not null then
    new.mc_id := (select id from mcs where country_code = new.expa_country_code
                   and id is distinct from new.mc_removed_by);
  end if;
  return new;
end;
$$;
revoke execute on function _projects_mc_by_country() from public, anon, authenticated;

-- ── Hand-set MC roles last a term ────────────────────────────────────────────

alter table mc_members add column if not exists role_set_at timestamptz not null default now();

create or replace function _mc_members_role_source()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    new.role_set_by_hand := false;
    new.role_set_at := now();
  elsif new.role is distinct from old.role then
    new.role_set_by_hand := not coalesce(current_setting('app.expa_sync', true), '') = 'on';
    new.role_set_at := now();
  end if;
  -- Clients can't update mc_members at all (no policy), so other updates keep theirs.
  return new;
end;
$$;
revoke execute on function _mc_members_role_source() from public, anon, authenticated;

-- ── join_from_expa ───────────────────────────────────────────────────────────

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
    -- EXPA gives the person's home MC as the LC's country: take it while the LC
    -- has none, and after that only from the LC's president.
    if v_expa is not null and v_country is not null then
      update projects set expa_country_code = v_country
       where id = v_target and expa_lc_id = v_expa
         and (expa_country_code is null or (v_role = 'president' and expa_country_code <> v_country));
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
    -- A role set by hand counts for the term it was set in.
    select role, role_set_by_hand and role_set_at >= mc_term_start(v_target)
      into v_cur_role, v_by_hand from mc_members where mc_id = v_target and user_id = v_uid;
    if found then
      -- Already in: the role follows EXPA, unless someone set it by hand this
      -- term. The MC's last MCP may become its VP Finance, never a plain member.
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

-- ── create_mc: only the MCP in EXPA ──────────────────────────────────────────

create or replace function create_mc(p_name text, p_country text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id      uuid;
  v_country text := nullif(upper(trim(coalesce(p_country, ''))), '');
  v_taken   text;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  if v_country is null then raise exception 'Pick your MC''s country'; end if;
  if length(trim(coalesce(p_name, ''))) = 0 then raise exception 'Give the MC a name'; end if;
  if length(trim(p_name)) > 80 then raise exception 'Keep the MC name under 80 characters'; end if;
  select name into v_taken from mcs where country_code = v_country;
  if v_taken is not null then
    raise exception '% is already set up. Sign in with EXPA to join it.', v_taken;
  end if;
  if not exists (select 1 from expa_connections
                  where user_id = auth.uid()
                    and profile #>> '{placement,kind}' = 'mc'
                    and profile #>> '{placement,role}' = 'mcp'
                    and upper(profile #>> '{placement,country}') = v_country) then
    raise exception 'Only the MCP of %, as EXPA has it, sets the MC up. Everyone else joins it by signing in with EXPA.', v_country;
  end if;
  begin
    insert into mcs (name, country_code, created_by) values (trim(p_name), v_country, auth.uid()) returning id into v_id;
  exception when unique_violation then
    raise exception '% is already set up. Sign in with EXPA to join it.', (select name from mcs where country_code = v_country);
  end;
  insert into mc_members (mc_id, user_id, role) values (v_id, auth.uid(), 'mcp');
  return v_id;
end;
$$;
revoke execute on function create_mc(text, text) from public, anon;
grant  execute on function create_mc(text, text) to authenticated;

-- ── LC codes no longer link ──────────────────────────────────────────────────

create or replace function link_lc_to_mc(p_project_id uuid, p_lc_code text)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  if not is_lc_president(p_project_id) then
    raise exception 'Only the LC president can link the LC to an MC';
  end if;
  if p_lc_code is null or trim(p_lc_code) = '' then
    -- The president takes the LC out of its MC; it isn't added back by itself.
    update projects set mc_removed_by = mc_id, mc_id = null where id = p_project_id and mc_id is not null;
    return null;
  end if;
  raise exception 'LC codes are no longer used: an LC joins its country''s MC when its members sign in with EXPA, or when the MCP adds it.';
end;
$$;
revoke execute on function link_lc_to_mc(uuid, text) from public, anon;
grant  execute on function link_lc_to_mc(uuid, text) to authenticated;

-- ── MC country: the MCP may set it while it is empty ─────────────────────────

create or replace function _mcs_country_guard()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is not null and new.country_code is not null
     and new.country_code is distinct from (case when tg_op = 'UPDATE' then old.country_code end)
     and not (tg_op = 'UPDATE' and old.country_code is null)          -- first time (one MC per country still holds)
     and new.country_code is distinct from _expa_placement_country('mc') then
    raise exception 'Your MC''s country comes from EXPA: sign in with the EXPA account of someone on this MC to change it';
  end if;
  return new;
end;
$$;
revoke execute on function _mcs_country_guard() from public, anon, authenticated;

-- ── The MCP adds an LC ───────────────────────────────────────────────────────

-- An LC in the MC's country that isn't in an MC: one not on EXPA, or one the
-- MCP removed before.
create or replace function add_lc_to_mc(p_mc_id uuid, p_project_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_country text;
begin
  if not is_mcp(p_mc_id) then
    raise exception 'Only the MCP can add an LC to the MC';
  end if;
  select country_code into v_country from mcs where id = p_mc_id;
  if not exists (select 1 from projects
                  where id = p_project_id and mc_id is null and not coalesce(is_demo, false)
                    and v_country is not null and coalesce(expa_country_code, country_code) = v_country) then
    raise exception 'Only an LC in your country that isn''t in an MC yet can be added';
  end if;
  update projects set mc_id = p_mc_id, mc_removed_by = null where id = p_project_id;
end;
$$;
revoke execute on function add_lc_to_mc(uuid, uuid) from public, anon;
grant  execute on function add_lc_to_mc(uuid, uuid) to authenticated;

-- ── Backfill ─────────────────────────────────────────────────────────────────

-- Each EXPA LC's country: the one most people placed in it have (ties: left as is).
with votes as (
  select profile #>> '{placement,expaId}' as expa_id,
         upper(profile #>> '{placement,country}') as country,
         count(*) as n
    from expa_connections
   where profile #>> '{placement,kind}' = 'lc'
     and profile #>> '{placement,country}' ~* '^[a-z]{2}$'
   group by 1, 2
), ranked as (
  select expa_id, country, n,
         rank() over (partition by expa_id order by n desc) as r,
         count(*) over (partition by expa_id, n) as same_n
    from votes
)
update projects p set expa_country_code = r.country
  from ranked r
 where r.r = 1 and r.same_n = 1
   and p.expa_lc_id = r.expa_id and p.expa_country_code is distinct from r.country
   and not coalesce(p.is_demo, false);

-- LCs in the MC of another country than EXPA gives for them leave it (and the
-- link trigger puts them in their own country's MC, when it's here).
update projects p set mc_id = null
  from mcs m
 where m.id = p.mc_id and p.expa_country_code is not null
   and m.country_code is not null and m.country_code <> p.expa_country_code
   and not coalesce(p.is_demo, false);

notify pgrst, 'reload schema';
