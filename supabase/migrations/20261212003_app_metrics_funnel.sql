-- Adds an onboarding funnel to app_metrics(), for the 90% onboarding target:
--   registered      accounts
--   expa_connected  signed in with EXPA at least once
--   onboarded       in an LC or an MC
--   returned        opened the app on a later day than the day they joined
--   active_7d       opened the app in the last 7 days
--   stuck           joined 2+ days ago and still in no LC or MC
-- Counts only, moderators only, like the rest of app_metrics().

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
    -- Where people get stuck between signing up and using the app. Counts only.
    'funnel', jsonb_build_object(
      'registered', (select count(*) from people),
      'expa_connected', (select count(*) from people p where exists (select 1 from expa_connections c where c.user_id = p.id)),
      'onboarded', (select count(*) from people where onboarded),
      'returned', (select count(*) from people p where exists (select 1 from act where act.user_id = p.id and act.day > p.joined)),
      'active_7d', (select count(*) from people p where exists (select 1 from act where act.user_id = p.id and act.day > v_today - 7)),
      'stuck', (select count(*) from people where not onboarded and joined <= v_today - 2)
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

revoke execute on function app_metrics() from public, anon;
grant  execute on function app_metrics() to authenticated;

notify pgrst, 'reload schema';
