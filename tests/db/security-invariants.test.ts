// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, asUser, type Tx } from "./harness";
import { createUser, createLc, addMember, asUserCommit } from "./fixtures";

// Schema-wide security invariants: rules every table and function must follow,
// so a new migration that forgets one fails here instead of in production.
//
// Seed: LC North (LCP Nora, member Ana) linked to MC US (Max). A conference
// with a registration, app activity and a rating, plus private rows (journal,
// notification). Owen has an account but is in no LC and no MC.

let db: PGlite;
const u: Record<string, string> = {};
let tables: string[] = [];
let messageId = "";

const commit = async (who: string, sql: string, params: unknown[] = []) =>
  asUserCommit(db, u[who], async () => (await db.query(sql, params)).rows);

/** Row counts per public table, as seen by `who` (null = logged out). */
async function visibleCounts(who: string | null): Promise<Record<string, number>> {
  return asUser(db, who === null ? null : u[who], async (tx: Tx) => {
    const out: Record<string, number> = {};
    for (const t of tables) {
      const role = who === null ? "anon" : "authenticated";
      const { rows: [{ ok }] } = await tx.query<{ ok: boolean }>(
        "select has_table_privilege($1, format('public.%I', $2::text), 'select') as ok", [role, t]);
      if (!ok) continue; // select revoked: nothing can leak
      await tx.exec("savepoint probe");
      try {
        const { rows } = await tx.query<{ n: number }>(`select count(*)::int as n from public."${t}"`);
        out[t] = rows[0].n;
      } catch (err) {
        // A permission error is a refusal, which is fine; anything else is a bug.
        if (!/permission denied/.test((err as Error).message)) throw err;
        out[t] = 0;
      }
      await tx.exec("rollback to savepoint probe");
    }
    return out;
  });
}

beforeAll(async () => {
  db = await freshDatabase();
  for (const n of ["max", "nora", "ana", "owen"]) u[n] = await createUser(db, n);
  const north = await createLc(db, u.nora, "AIESEC in North");
  await addMember(db, north, u.ana);
  const us = (await commit("max", "select create_mc('AIESEC in the United States', 'US') as id"))[0] as { id: string };
  const { lc_code } = (await db.query<{ lc_code: string }>("select lc_code from mcs where id = $1", [us.id])).rows[0];
  await commit("nora", "select link_lc_to_mc($1, $2)", [north.id, lc_code]);
  const conf = (await commit("max",
    "select create_conference($1, 'wn_co', 'WNCo 2027', 2027, '2027-01-10', '2027-01-13', 'Hotel Demo', $2) as id",
    [us.id, north.id]))[0] as { id: string };
  await commit("max", "update conferences set status = 'registration_open' where id = $1", [conf.id]);
  await commit("ana", "select register_for_conference($1, $2, 'Member', '+1 555 0100', 'Vegetarian', 'Asthma inhaler')", [conf.id, north.id]);
  for (const who of ["nora", "ana"]) await commit(who, "select record_activity('dashboard')");
  await commit("ana", "select rate_app(5, 'Nice')");
  const msg = (await commit("ana", "insert into chat_messages (channel, sender_id, content) values ($1, $2, 'hello team') returning id",
    [`lab:${north.id}`, u.ana]))[0] as { id: string };
  await commit("nora", "insert into message_reactions (message_id, user_id, emoji) values ($1, $2, '👍')", [msg.id, u.nora]);
  messageId = msg.id;
  await db.query(`insert into journal_entries (user_id, content) values ($1, '{"text":"private"}')`, [u.ana]);
  await db.query("insert into notifications (user_id, type, title) values ($1, 'info', 'hi')", [u.ana]);

  tables = (await db.query<{ relname: string }>(
    `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') order by 1`,
  )).rows.map((r) => r.relname);
}, 120_000);

describe("schema security invariants", () => {
  it("every public table has row level security on", async () => {
    const { rows } = await db.query<{ relname: string }>(
      `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
        where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity`,
    );
    expect(rows.map((r) => r.relname)).toEqual([]);
  });

  it("every SECURITY DEFINER function pins its search_path", async () => {
    const { rows } = await db.query<{ proname: string }>(
      `select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prosecdef
          and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`,
    );
    expect(rows.map((r) => r.proname)).toEqual([]);
  });

  it("no policy is a blanket `true`", async () => {
    const { rows } = await db.query<{ t: string; p: string }>(
      `select tablename as t, policyname as p from pg_policies
        where schemaname = 'public' and (trim(coalesce(qual, '')) = 'true' or trim(coalesce(with_check, '')) = 'true')`,
    );
    expect(rows.map((r) => `${r.t}.${r.p}`)).toEqual([]);
  });

  it("the seed actually put rows in the sensitive tables", async () => {
    for (const t of ["team_members", "mc_members", "chat_messages", "message_reactions", "conferences", "conference_registrations",
      "app_activity", "app_ratings", "journal_entries", "notifications"]) {
      const { rows } = await db.query<{ n: number }>(`select count(*)::int as n from ${t}`);
      expect(rows[0].n, t).toBeGreaterThan(0);
    }
  });

  it("a logged-out visitor reads nothing from any table", async () => {
    const seen = await visibleCounts(null);
    const leaks = Object.entries(seen).filter(([, n]) => n > 0);
    expect(leaks).toEqual([]);
  });

  it("someone with an account but no LC or MC sees only their own rows", async () => {
    const seen = await visibleCounts("owen");
    const leaks = Object.entries(seen).filter(([, n]) => n > 0).map(([t]) => t);
    // Owen's own profile is the only thing he should see.
    expect(leaks).toEqual(["user_profiles"]);
    const { rows } = await asUser(db, u.owen, async (tx: Tx) => tx.query<{ id: string }>("select id from user_profiles"));
    expect(rows.map((r) => r.id)).toEqual([u.owen]);
  });

  it("chat reactions stay inside the LC: members see them, others can't see or add any", async () => {
    const seen = (who: string) => asUser(db, u[who], async (tx: Tx) =>
      (await tx.query<{ n: number }>("select count(*)::int as n from message_reactions")).rows[0].n);
    expect(await seen("ana")).toBe(1);
    expect(await seen("nora")).toBe(1);
    expect(await seen("owen")).toBe(0);
    expect(await seen("max")).toBe(0); // MC members are not LC members
    const react = (who: string) => asUser(db, u[who], async (tx: Tx) =>
      tx.query("insert into message_reactions (message_id, user_id, emoji) values ($1, $2, '🎉')", [messageId, u[who]]));
    await expect(react("owen")).rejects.toThrow(/row-level security/);
    await expect(react("ana")).resolves.toBeDefined();
  });

  it("a logged-out visitor cannot run the private RPCs", async () => {
    // Every non-trigger SECURITY DEFINER function anon can execute must be on
    // this list. New RPCs should `revoke execute ... from anon` (or be added
    // here on purpose). Helpers on the list only answer about auth.uid(),
    // which is null for anon, so they return false/empty.
    const allowed = new Set([
      "auth_is_project_member", "auth_uid_is_sub_project_member", "auth_uid_shares_sub_project",
      "can_approve_template", "can_manage_member", "can_manage_tabling_slot", "can_use_outreach",
      "can_work_on_exchange", "can_work_on_partner", "checkin_period_start", "claim_invite_code_lookup",
      "claim_sub_project_invite_lookup", "department_area", "event_audience", "in_led_department",
      "is_finance_lead", "is_lc_exec", "is_lc_president", "is_mc_member", "is_mcp", "lc_role",
      "lc_term_start", "led_department_ids", "my_department_id", "partner_visible",
    ]);
    const { rows } = await db.query<{ proname: string }>(
      `select distinct p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
        where n.nspname = 'public' and p.prosecdef and p.prorettype <> 'trigger'::regtype
          and has_function_privilege('anon', p.oid, 'execute') order by 1`,
    );
    expect(rows.map((r) => r.proname).filter((f) => !allowed.has(f))).toEqual([]);
  });

  it("app metrics stay counts-only and moderator-only", async () => {
    const asAna = await asUser(db, u.ana, async (tx: Tx) => (await tx.query<{ m: unknown }>("select app_metrics() as m")).rows[0].m);
    expect(asAna).toBeNull();
    await db.query("insert into app_moderators (user_id) values ($1)", [u.max]);
    const m = await asUser(db, u.max, async (tx: Tx) => (await tx.query<{ m: unknown }>("select app_metrics() as m")).rows[0].m);
    const text = JSON.stringify(m);
    for (const id of Object.values(u)) expect(text).not.toContain(id);
    expect(text).not.toMatch(/@example\.com/);
    expect(text).not.toMatch(/nora|ana\b|owen/i);
  });
});
