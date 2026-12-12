-- App metrics for app moderators: adoption, retention, feature use and satisfaction.
--
--   app_activity      one row per person, day and section of the app they opened
--                     ('app' for any visit). Only that they were there: never what
--                     they read or wrote. Written by record_activity().
--   app_ratings       "How useful is the app?" 1-5 with an optional comment, at most
--                     once a month per person. Written by rate_app().
--   app_metrics()     totals, weekly series, retention cohorts, feature adoption,
--                     per-LC counts and anonymous rating comments. App moderators
--                     only (null for everyone else). Counts only: no names, no
--                     emails, no content.
--
-- Nobody reads the raw tables through the API, not even moderators.

create table if not exists app_activity (
  user_id uuid not null references auth.users(id) on delete cascade,
  day     date not null default current_date,
  feature text not null check (feature ~ '^[a-z][a-z0-9_-]{0,39}$'),
  primary key (user_id, day, feature)
);
create index if not exists app_activity_day_idx on app_activity (day, feature);

create table if not exists app_ratings (
  user_id    uuid not null references auth.users(id) on delete cascade,
  month      date not null default date_trunc('month', current_date)::date,
  rating     integer not null check (rating between 1 and 5),
  comment    text check (char_length(comment) <= 1000),
  created_at timestamptz not null default now(),
  primary key (user_id, month)
);

alter table app_activity enable row level security;
alter table app_ratings  enable row level security;
revoke all on app_activity, app_ratings from anon, authenticated;
grant select, insert, update, delete on app_activity, app_ratings to service_role;

-- "I used <feature> today." Cheap and idempotent; the client calls it at most
-- once per section per day.
create or replace function record_activity(p_feature text default 'app')
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then return; end if;
  if p_feature is null or p_feature !~ '^[a-z][a-z0-9_-]{0,39}$' then raise exception 'Unknown feature'; end if;
  insert into app_activity (user_id, day, feature) values (auth.uid(), current_date, 'app'), (auth.uid(), current_date, p_feature)
  on conflict do nothing;
end;
$$;

-- This month's rating (resubmitting this month replaces it).
create or replace function rate_app(p_rating integer, p_comment text default null)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Not signed in'; end if;
  insert into app_ratings (user_id, rating, comment) values (auth.uid(), p_rating, nullif(trim(p_comment), ''))
  on conflict (user_id, month) do update set rating = excluded.rating, comment = excluded.comment, created_at = now();
end;
$$;

-- Whether to ask the caller for this month's rating: they've used the app on
-- 3+ days, joined over a week ago, and haven't rated this month.
create or replace function should_rate_app()
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select auth.uid() is not null
     and not exists (select 1 from app_ratings where user_id = auth.uid() and month = date_trunc('month', current_date)::date)
     and (select count(*) from app_activity where user_id = auth.uid() and feature = 'app') >= 3
     and exists (select 1 from user_profiles where id = auth.uid() and created_at < now() - interval '7 days');
$$;

create or replace function app_metrics()
returns jsonb
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_today date := current_date;
  v_week  date := date_trunc('week', current_date)::date;
  v jsonb;
begin
  -- Nothing at all for anyone but app moderators.
  if not is_app_moderator() then return null; end if;

  with people as (
    select up.id, up.created_at::date as joined,
           (exists (select 1 from team_members tm where tm.user_id = up.id)
            or exists (select 1 from mc_members mm where mm.user_id = up.id)) as onboarded
    from user_profiles up
  ),
  act as (select user_id, day from app_activity where feature = 'app'),
  rated as (select rating, comment, created_at from app_ratings where month >= (date_trunc('month', v_today) - interval '2 months')::date)
  select jsonb_build_object(
    'generated_at', now(),
    'totals', jsonb_build_object(
      'registered', (select count(*) from people),
      'new_7d', (select count(*) from people where joined > v_today - 7),
      'onboarded', (select count(*) from people where onboarded),
      'dau', (select count(distinct user_id) from act where day = v_today),
      'wau', (select count(distinct user_id) from act where day > v_today - 7),
      'mau', (select count(distinct user_id) from act where day > v_today - 28),
      'lcs', (select count(*) from projects),
      'lcs_active', (select count(distinct tm.project_id) from team_members tm join act on act.user_id = tm.user_id and act.day > v_today - 7),
      'mcs', (select count(*) from mcs),
      'ratings', (select count(*) from rated),
      'rating_avg', (select round(avg(rating), 2) from rated),
      'satisfied', (select count(*) from rated where rating >= 4)
    ),
    -- The last 8 weeks (Monday to Sunday), oldest first.
    'weekly', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'week', w::date,
               'registered', (select count(*) from people where joined < w::date + 7),
               'new_users', (select count(*) from people where joined >= w::date and joined < w::date + 7),
               'active', (select count(distinct user_id) from act where day >= w::date and day < w::date + 7)
             ) order by w), '[]'::jsonb)
      from generate_series(v_week - 49, v_week, interval '7 days') as w
    ),
    -- People who joined in each of the last 6 weeks, and how many came back in each following week.
    'retention', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'cohort', c::date,
               'size', (select count(*) from people where joined >= c::date and joined < c::date + 7),
               'weeks', (select jsonb_agg((select count(distinct a.user_id) from act a join people p on p.id = a.user_id
                                            where p.joined >= c::date and p.joined < c::date + 7
                                              and a.day >= c::date + 7 * k and a.day < c::date + 7 * (k + 1)) order by k)
                         from generate_series(1, 4) as k where c::date + 7 * k <= v_today)
             ) order by c), '[]'::jsonb)
      from generate_series(v_week - 35, v_week, interval '7 days') as c
    ),
    'features', (
      select coalesce(jsonb_agg(jsonb_build_object('feature', feature, 'users_7d', u7, 'users_28d', u28) order by u28 desc, feature), '[]'::jsonb)
      from (select feature,
                   count(distinct user_id) filter (where day > v_today - 7) as u7,
                   count(distinct user_id) filter (where day > v_today - 28) as u28
            from app_activity where feature <> 'app' and day > v_today - 28 group by feature) f
    ),
    'lcs', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'name', p.name, 'mc', m.name, 'members', s.members, 'active_7d', s.a7, 'active_28d', s.a28, 'last_active', s.last_day
             ) order by s.a7 desc, s.members desc, p.name), '[]'::jsonb)
      from projects p
      left join mcs m on m.id = p.mc_id
      cross join lateral (
        select count(*) as members,
               count(*) filter (where exists (select 1 from act where act.user_id = tm.user_id and act.day > v_today - 7)) as a7,
               count(*) filter (where exists (select 1 from act where act.user_id = tm.user_id and act.day > v_today - 28)) as a28,
               (select max(day) from act join team_members t2 on t2.user_id = act.user_id where t2.project_id = p.id) as last_day
        from team_members tm where tm.project_id = p.id
      ) s
    ),
    -- Anonymous: the latest 30 comments with their rating, no names.
    'comments', (
      select coalesce(jsonb_agg(jsonb_build_object('rating', rating, 'comment', comment, 'at', created_at::date) order by created_at desc), '[]'::jsonb)
      from (select * from rated where comment is not null order by created_at desc limit 30) r
    )
  ) into v;
  return v;
end;
$$;

revoke execute on function record_activity(text)        from public, anon;
revoke execute on function rate_app(integer, text)      from public, anon;
revoke execute on function should_rate_app()            from public, anon;
revoke execute on function app_metrics()                from public, anon;
grant  execute on function record_activity(text)        to authenticated;
grant  execute on function rate_app(integer, text)      to authenticated;
grant  execute on function should_rate_app()            to authenticated;
grant  execute on function app_metrics()                to authenticated;
