-- Conferences, phase 4: delegate registration, fees and per-day feedback.
--
-- No card or payment data is ever stored: only the fee and whether it's paid.
-- Registration is open while the conference's status is 'registration_open'.
--
-- Privacy tiers for registrations:
--   * the delegate: their own registration (read, edit details, cancel)
--   * admins, Delegate Experience and Finance: everything
--   * other OC members: names, LCs and dietary needs only (conference_catering)
--   * an LCP: their LC's delegates with fee status (lc_conference_delegates),
--     and they may mark a fee as covered by the LC
--   * nobody else: nothing

-- ── Settings ─────────────────────────────────────────────────────────────────

alter table conferences add column if not exists fee_amount         numeric(10, 2) check (fee_amount >= 0);
alter table conferences add column if not exists fee_currency       text not null default 'EUR' check (fee_currency ~ '^[A-Z]{3}$');
alter table conferences add column if not exists service_charge_pct numeric(5, 2) check (service_charge_pct between 0 and 100);
alter table conferences add column if not exists payment_deadline   date;

-- ── Registrations ────────────────────────────────────────────────────────────

create table if not exists conference_registrations (
  id                      uuid primary key default gen_random_uuid(),
  conference_id           uuid not null references conferences(id) on delete cascade,
  user_id                 uuid not null references auth.users(id) on delete cascade,
  project_id              uuid not null references projects(id) on delete cascade,
  delegate_role           text not null check (delegate_role in ('LCP', 'LCVP', 'Member', 'Elect', 'Current', 'MC', 'Alumni')),
  phone                   text check (char_length(phone) <= 40),
  dietary                 text check (char_length(dietary) <= 500),
  medical_notes           text check (char_length(medical_notes) <= 1000),
  tshirt_size             text check (tshirt_size in ('XS', 'S', 'M', 'L', 'XL', 'XXL')),
  emergency_contact_name  text check (char_length(emergency_contact_name) <= 120),
  emergency_contact_phone text check (char_length(emergency_contact_phone) <= 40),
  fee_amount              numeric(10, 2),
  fee_currency            text,
  fee_status              text not null default 'unpaid' check (fee_status in ('unpaid', 'paid', 'covered_lc', 'scholarship')),
  status                  text not null default 'registered' check (status in ('registered', 'confirmed', 'waitlist', 'cancelled')),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now(),
  unique (conference_id, user_id)
);

create index if not exists conference_registrations_conf_idx on conference_registrations (conference_id, project_id);

-- Sees every registration: admins, Delegate Experience, Finance.
create or replace function can_see_registrations(p_conference_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select is_conference_admin(p_conference_id)
      or coalesce(conference_role_key(p_conference_id) in ('delegate_experience', 'finance'), false);
$$;

revoke execute on function can_see_registrations(uuid) from public, anon;
grant  execute on function can_see_registrations(uuid) to authenticated;

alter table conference_registrations enable row level security;
revoke all on conference_registrations from anon, authenticated;
-- Writes go through the RPCs below.
grant select on conference_registrations to authenticated;
grant select, insert, update, delete on conference_registrations to service_role;

drop policy if exists "own registration or the registration team" on conference_registrations;
create policy "own registration or the registration team" on conference_registrations for select
  using (user_id = auth.uid() or can_see_registrations(conference_id));

-- ── Feedback ─────────────────────────────────────────────────────────────────

create table if not exists conference_feedback (
  id            uuid primary key default gen_random_uuid(),
  conference_id uuid not null references conferences(id) on delete cascade,
  day_id        uuid not null references conference_days(id) on delete cascade,
  user_id       uuid not null references auth.users(id) on delete cascade,
  rating        integer not null check (rating between 1 and 5),
  comment       text check (char_length(comment) <= 2000),
  created_at    timestamptz not null default now(),
  unique (day_id, user_id)
);

alter table conference_feedback enable row level security;
revoke all on conference_feedback from anon, authenticated;
grant select on conference_feedback to authenticated;
grant select, insert, update, delete on conference_feedback to service_role;

-- Your own answers only; the team sees anonymous totals (conference_feedback_summary).
drop policy if exists "own feedback" on conference_feedback;
create policy "own feedback" on conference_feedback for select using (user_id = auth.uid());

-- ── Delegate RPCs ────────────────────────────────────────────────────────────

-- Register (or update your registration). Members of an LC linked to the MC,
-- registering through that LC, while registration is open. Summer LCP: LC presidents only.
create or replace function register_for_conference(
  p_conference_id uuid, p_project_id uuid, p_delegate_role text,
  p_phone text default null, p_dietary text default null, p_medical_notes text default null, p_tshirt_size text default null,
  p_emergency_contact_name text default null, p_emergency_contact_phone text default null)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conf conferences;
  v_id   uuid;
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  select * into v_conf from conferences where id = p_conference_id;
  if v_conf.id is null or p_project_id is null or not in_lc_of_mc(v_conf.mc_id, p_project_id) then
    raise exception 'Only members of an LC linked to this MC can register';
  end if;
  if v_conf.status <> 'registration_open' then raise exception 'Registration is closed'; end if;
  if v_conf.kind = 'summer_lcp' and not is_lc_president(p_project_id) then
    raise exception 'Only LC presidents register for the Summer LCP Conference';
  end if;
  insert into conference_registrations as r (conference_id, user_id, project_id, delegate_role, phone, dietary, medical_notes, tshirt_size,
    emergency_contact_name, emergency_contact_phone, fee_amount, fee_currency)
  values (p_conference_id, auth.uid(), p_project_id, p_delegate_role, nullif(trim(p_phone), ''), nullif(trim(p_dietary), ''),
    nullif(trim(p_medical_notes), ''), nullif(p_tshirt_size, ''), nullif(trim(p_emergency_contact_name), ''), nullif(trim(p_emergency_contact_phone), ''),
    round(v_conf.fee_amount * (1 + coalesce(v_conf.service_charge_pct, 0) / 100), 2), v_conf.fee_currency)
  on conflict (conference_id, user_id) do update set
    project_id = excluded.project_id, delegate_role = excluded.delegate_role, phone = excluded.phone, dietary = excluded.dietary,
    medical_notes = excluded.medical_notes, tshirt_size = excluded.tshirt_size,
    emergency_contact_name = excluded.emergency_contact_name, emergency_contact_phone = excluded.emergency_contact_phone,
    -- Re-registering after cancelling starts again; otherwise the fee and status stay.
    status = case when r.status = 'cancelled' then 'registered' else r.status end,
    fee_amount = case when r.status = 'cancelled' then excluded.fee_amount else r.fee_amount end,
    fee_currency = case when r.status = 'cancelled' then excluded.fee_currency else r.fee_currency end,
    updated_at = now()
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function cancel_my_registration(p_conference_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update conference_registrations set status = 'cancelled', updated_at = now()
  where conference_id = p_conference_id and user_id = auth.uid() and status <> 'cancelled';
  if not found then raise exception 'You have no registration to cancel'; end if;
end;
$$;

-- ── Team RPCs ────────────────────────────────────────────────────────────────

-- Admins, Delegate Experience and Finance confirm, waitlist or cancel a
-- delegate and record the fee status (never card or payment details).
create or replace function set_registration_status(p_registration_id uuid, p_status text default null, p_fee_status text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conf uuid;
begin
  select conference_id into v_conf from conference_registrations where id = p_registration_id;
  if v_conf is null or not can_see_registrations(v_conf) then raise exception 'Only the registration team can do that'; end if;
  update conference_registrations
  set status = coalesce(p_status, status), fee_status = coalesce(p_fee_status, fee_status), updated_at = now()
  where id = p_registration_id;
end;
$$;

-- What the whole OC needs for catering: names, LCs and dietary needs. Nothing else.
create or replace function conference_catering(p_conference_id uuid)
returns table (name text, lc_name text, delegate_role text, dietary text)
language sql
security definer
stable
set search_path = public
as $$
  select up.name, p.name, r.delegate_role, r.dietary
  from conference_registrations r
  join projects p on p.id = r.project_id
  left join user_profiles up on up.id = r.user_id
  where can_plan_conference(p_conference_id) and r.conference_id = p_conference_id and r.status <> 'cancelled'
  order by p.name, up.name;
$$;

-- For the registration team: every delegate with names and LCs (the table has ids only).
create or replace function conference_delegates(p_conference_id uuid)
returns table (registration_id uuid, user_id uuid, name text, email text, lc_name text, delegate_role text, phone text, dietary text,
               medical_notes text, tshirt_size text, emergency_contact_name text, emergency_contact_phone text,
               fee_amount numeric, fee_currency text, fee_status text, status text, created_at timestamptz)
language sql
security definer
stable
set search_path = public
as $$
  select r.id, r.user_id, up.name, au.email::text, p.name, r.delegate_role, r.phone, r.dietary, r.medical_notes, r.tshirt_size,
         r.emergency_contact_name, r.emergency_contact_phone, r.fee_amount, r.fee_currency, r.fee_status, r.status, r.created_at
  from conference_registrations r
  join projects p on p.id = r.project_id
  left join user_profiles up on up.id = r.user_id
  left join auth.users au on au.id = r.user_id
  where can_see_registrations(p_conference_id) and r.conference_id = p_conference_id
  order by p.name, up.name;
$$;

-- ── LCP RPCs ─────────────────────────────────────────────────────────────────

-- An LCP's own LC's delegates for every conference, with fee status. Only
-- people still in the LC, registered through it.
create or replace function lc_conference_delegates(p_project_id uuid)
returns table (registration_id uuid, conference_id uuid, conference_name text, name text, delegate_role text,
               fee_amount numeric, fee_currency text, fee_status text, status text)
language sql
security definer
stable
set search_path = public
as $$
  select r.id, c.id, c.name, up.name, r.delegate_role, r.fee_amount, r.fee_currency, r.fee_status, r.status
  from conference_registrations r
  join conferences c on c.id = r.conference_id
  left join user_profiles up on up.id = r.user_id
  where is_lc_president(p_project_id) and r.project_id = p_project_id
    and exists (select 1 from team_members tm where tm.project_id = p_project_id and tm.user_id = r.user_id)
  order by c.starts_on nulls last, up.name;
$$;

-- The LCP covers a delegate's fee with LC funds.
create or replace function cover_registration_fee(p_registration_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_reg conference_registrations;
begin
  select * into v_reg from conference_registrations where id = p_registration_id;
  if v_reg.id is null or not is_lc_president(v_reg.project_id)
     or not exists (select 1 from team_members where project_id = v_reg.project_id and user_id = v_reg.user_id) then
    raise exception 'Only the delegate''s LCP can cover their fee';
  end if;
  if v_reg.fee_status = 'paid' then raise exception 'This fee is already paid'; end if;
  update conference_registrations set fee_status = 'covered_lc', updated_at = now() where id = p_registration_id;
end;
$$;

-- ── Feedback RPCs ────────────────────────────────────────────────────────────

-- Delegates (not cancelled) and the team give one rating per day; resubmitting replaces it.
create or replace function submit_conference_feedback(p_day_id uuid, p_rating integer, p_comment text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_conf uuid;
begin
  select conference_id into v_conf from conference_days where id = p_day_id;
  if v_conf is null or not (
       can_plan_conference(v_conf)
       or exists (select 1 from conference_registrations where conference_id = v_conf and user_id = auth.uid() and status <> 'cancelled')) then
    raise exception 'Only delegates and the team give feedback';
  end if;
  if (select status from conferences where id = v_conf) not in ('live', 'done') then raise exception 'Feedback opens when the conference is live'; end if;
  insert into conference_feedback (conference_id, day_id, user_id, rating, comment)
  values (v_conf, p_day_id, auth.uid(), p_rating, nullif(trim(p_comment), ''))
  on conflict (day_id, user_id) do update set rating = excluded.rating, comment = excluded.comment, created_at = now();
end;
$$;

-- Anonymous per-day totals for the team; comments (without names) for the registration team.
create or replace function conference_feedback_summary(p_conference_id uuid)
returns table (day_id uuid, day_index integer, responses integer, average_rating numeric, comments text[])
language sql
security definer
stable
set search_path = public
as $$
  select d.id, d.day_index, count(f.id)::int, round(avg(f.rating), 2),
         case when can_see_registrations(p_conference_id)
              then coalesce(array_agg(f.comment order by f.created_at) filter (where f.comment is not null), '{}') end
  from conference_days d
  left join conference_feedback f on f.day_id = d.id
  where can_plan_conference(p_conference_id) and d.conference_id = p_conference_id
  group by d.id, d.day_index
  order by d.day_index;
$$;

revoke execute on function register_for_conference(uuid, uuid, text, text, text, text, text, text, text) from public, anon;
revoke execute on function cancel_my_registration(uuid)                     from public, anon;
revoke execute on function set_registration_status(uuid, text, text)        from public, anon;
revoke execute on function conference_catering(uuid)                        from public, anon;
revoke execute on function conference_delegates(uuid)                       from public, anon;
revoke execute on function lc_conference_delegates(uuid)                    from public, anon;
revoke execute on function cover_registration_fee(uuid)                     from public, anon;
revoke execute on function submit_conference_feedback(uuid, integer, text)  from public, anon;
revoke execute on function conference_feedback_summary(uuid)                from public, anon;
grant  execute on function register_for_conference(uuid, uuid, text, text, text, text, text, text, text) to authenticated;
grant  execute on function cancel_my_registration(uuid)                     to authenticated;
grant  execute on function set_registration_status(uuid, text, text)        to authenticated;
grant  execute on function conference_catering(uuid)                        to authenticated;
grant  execute on function conference_delegates(uuid)                       to authenticated;
grant  execute on function lc_conference_delegates(uuid)                    to authenticated;
grant  execute on function cover_registration_fee(uuid)                     to authenticated;
grant  execute on function submit_conference_feedback(uuid, integer, text)  to authenticated;
grant  execute on function conference_feedback_summary(uuid)                to authenticated;
