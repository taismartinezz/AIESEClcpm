# Launch checklist (first 50 users)

What the tests already guarantee, and what someone with access to Supabase,
Vercel and EXPA still has to do by hand.

## Checked automatically (every test run)

| Area | Test |
| --- | --- |
| Every table has row-level security; every privileged function pins `search_path`; no policy is a blanket `true` | `tests/db/security-invariants.test.ts` |
| A signed-out visitor reads nothing from any table; an account with no LC or MC sees only its own profile | `tests/db/security-invariants.test.ts` |
| Chat reactions are visible only to people who can see the message (fixed in `20261212002_message_reactions_visibility.sql`) | `tests/db/security-invariants.test.ts` |
| Signed-out visitors can't call private functions (new ones must `revoke ... from anon`) | `tests/db/security-invariants.test.ts` |
| Each role sees exactly the rows it should (32 identities, all tables and functions) | `tests/db/permission-matrix.test.ts`, see `docs/PERMISSION_TESTS.md` |
| National dashboard numbers: stages by date, term window, custom window, members once per LC, other MCs excluded, unlinked LCs drop out | `tests/db/mc-dashboard.test.ts` |
| Admin metrics are counts only and moderator-only | `tests/db/app-metrics.test.ts`, `tests/db/security-invariants.test.ts` |
| No page scrolls sideways on a 390 px phone (LC pages, `/mc`, conferences, admin metrics) | `tests/e2e/mobile.spec.ts`, `conferences.spec.ts`, `moderators.spec.ts` |
| A crash shows "Something went wrong / Try again", and unknown addresses show "Page not found" | `src/app/error.tsx`, `src/app/global-error.tsx`, `src/app/not-found.tsx` |

## By hand, before inviting users

1. **Backups**: Supabase → Database → Backups. Daily backups are included on
   paid plans; on the free plan, export the database weekly
   (`supabase db dump`) and keep the file somewhere private.
2. **Auth settings**: Supabase → Authentication. Turn on email confirmation and
   leaked-password protection, and check Site URL and Redirect URLs (see the
   README's Vercel section).
3. **EXPA**: sign in with a real EXPA account on production and check that the
   LC, role and department come through, then run a sync from the Pipeline
   page (it shows when the LC last synced).
4. **Admin access**: add yourself as a moderator (README → Modules → Admin
   metrics), then open `/moderation` → Metrics.
5. **Migrations**: run the new migrations in order (including `20261212002_message_reactions_visibility.sql`), or `supabase/full_schema.sql`
   on a fresh project.
6. **Smoke test on a phone**: sign in, open the dashboard, tasks, a conference
   and the admin metrics.

## Launch targets (shown on the admin Metrics tab)

50 registered · 35+ weekly active · 70% active rate · 90% onboarding
completion · 5+ committees active · 85%+ satisfaction · 0 critical security
issues.
