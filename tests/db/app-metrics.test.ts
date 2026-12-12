// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, asUser, type Tx } from "./harness";
import { createUser, createLc, addMember, asUserCommit, type Lc } from "./fixtures";

// Two LCs: North (LCP Nora, members Ana and Ben) and South (LCP Sam). Mod is
// an app moderator in no LC. Owen signed up but never joined an LC.

let db: PGlite;
let north: Lc;
const u: Record<string, string> = {};
const q = async <T = Record<string, unknown>>(who: string, sql: string, params: unknown[] = []) =>
  asUser(db, u[who], async (tx: Tx) => (await tx.query<T>(sql, params)).rows);
const commit = (who: string, sql: string, params: unknown[] = []) => asUserCommit(db, u[who], () => db.query(sql, params));
const refused = async (fn: () => Promise<unknown>) => { try { await fn(); return false; } catch { return true; } };

interface Metrics {
  totals: Record<string, number | string | null>;
  weekly: { week: string; registered: number; new_users: number; active: number }[];
  retention: { cohort: string; size: number; weeks: number[] | null }[];
  features: { feature: string; users_7d: number; users_28d: number }[];
  lcs: { name: string; members: number; active_7d: number; active_28d: number }[];
  comments: { rating: number; comment: string }[];
  funnel: Record<string, number>;
}
const metrics = async () => (await q<{ m: Metrics }>("mod", "select app_metrics() as m"))[0].m;

beforeAll(async () => {
  db = await freshDatabase();
  for (const n of ["nora", "ana", "ben", "sam", "mod", "owen"]) u[n] = await createUser(db, n);
  north = await createLc(db, u.nora, "AIESEC in North");
  await createLc(db, u.sam, "AIESEC in South");
  await addMember(db, north, u.ana);
  await addMember(db, north, u.ben);
  await db.query("insert into app_moderators (user_id) values ($1)", [u.mod]);
  // Ana joined three weeks ago; everyone else this week.
  await db.query("update user_profiles set created_at = now() - interval '21 days' where id = $1", [u.ana]);
}, 60_000);

describe("recording activity", () => {
  it("records the day and section once, and nobody reads the raw rows", async () => {
    await commit("ana", "select record_activity('tasks')");
    await commit("ana", "select record_activity('tasks')");
    await commit("ana", "select record_activity('chat')");
    await commit("nora", "select record_activity('tasks')");
    await commit("sam", "select record_activity()");
    expect((await db.query("select feature from app_activity where user_id = $1 order by feature", [u.ana])).rows.map((r) => (r as { feature: string }).feature))
      .toEqual(["app", "chat", "tasks"]);
    for (const who of ["ana", "mod"]) {
      expect(await refused(async () => q(who, "select * from app_activity")), who).toBe(true);
      expect(await refused(async () => q(who, "select * from app_ratings")), who).toBe(true);
      expect(await refused(async () => q(who, "insert into app_activity (user_id, feature) values ($1, 'x')", [u[who]])), who).toBe(true);
    }
    expect(await refused(async () => q("ana", "select record_activity('Robert''); drop table x;--')"))).toBe(true);
  });

  it("past activity counts for retention", async () => {
    // Ana also came back in her second week.
    await db.query("insert into app_activity (user_id, day, feature) values ($1, current_date - 13, 'app')", [u.ana]);
  });
});

describe("ratings", () => {
  it("one rating per person per month; asked only after a week and three active days", async () => {
    expect(await q("ana", "select should_rate_app() as s")).toEqual([{ s: false }]);   // two active days so far
    await db.query("insert into app_activity (user_id, day, feature) values ($1, current_date - 2, 'app')", [u.ana]);
    expect(await q("ana", "select should_rate_app() as s")).toEqual([{ s: true }]);
    expect(await q("nora", "select should_rate_app() as s")).toEqual([{ s: false }]);  // joined this week
    await commit("ana", "select rate_app(4, 'Saves me an hour a week')");
    await commit("ana", "select rate_app(5, 'Saves me two hours a week')");          // replaces
    await commit("nora", "select rate_app(2)");
    expect((await db.query("select count(*)::int as n from app_ratings")).rows[0]).toEqual({ n: 2 });
    expect(await q("ana", "select should_rate_app() as s")).toEqual([{ s: false }]);
    expect(await refused(async () => q("ana", "select rate_app(6)"))).toBe(true);
  });
});

describe("app_metrics()", () => {
  it("is for app moderators only", async () => {
    for (const who of ["ana", "nora", "sam", "owen"]) {
      expect(await q(who, "select app_metrics() as m"), who).toEqual([{ m: null }]);
    }
  });

  it("counts people, activity, LCs and satisfaction", async () => {
    const m = await metrics();
    expect(m.totals).toMatchObject({
      registered: 6, new_7d: 5, onboarded: 4, dau: 3, wau: 3, mau: 3, lcs: 2, lcs_active: 2, mcs: 0,
      ratings: 2, satisfied: 1,
    });
    expect(Number(m.totals.rating_avg)).toBe(3.5);
    expect(m.weekly).toHaveLength(8);
    expect(m.weekly.at(-1)!.registered).toBe(6);
    expect(m.features.find((f) => f.feature === "tasks")).toEqual({ feature: "tasks", users_7d: 2, users_28d: 2 });
    expect(m.lcs.find((l) => l.name === "AIESEC in North")).toMatchObject({ members: 3, active_7d: 2, active_28d: 2 });
    expect(m.lcs.find((l) => l.name === "AIESEC in South")).toMatchObject({ members: 1, active_7d: 1 });
    const anaCohort = m.retention.find((c) => c.size === 1 && c.weeks && c.weeks[0] === 1);
    expect(anaCohort).toBeTruthy();                       // came back in week 2
    expect(m.comments).toEqual([expect.objectContaining({ rating: 5, comment: "Saves me two hours a week" })]);
  });

  it("shows the onboarding funnel: EXPA, LC, coming back, and who is stuck", async () => {
    // Owen signed up 5 days ago with EXPA but never got into an LC; Ana also used EXPA.
    await db.query("update user_profiles set created_at = now() - interval '5 days' where id = $1", [u.owen]);
    for (const who of ["ana", "owen"]) {
      await db.query("insert into expa_connections (user_id, access_token) values ($1, 'fake-token')", [u[who]]);
    }
    const m = await metrics();
    // Only Ana came back on a later day; Ana, Nora and Sam were active this week.
    expect(m.funnel).toEqual({ registered: 6, expa_connected: 2, onboarded: 4, returned: 1, active_7d: 3, stuck: 1 });
  });

  it("never returns names, emails or ids of people", async () => {
    const text = JSON.stringify(await metrics());
    for (const n of ["nora", "ana", "ben", "sam", "owen", "mod"]) {
      expect(text, n).not.toContain(u[n]);
      expect(text, n).not.toMatch(new RegExp(`"${n}"|${n}@`));
    }
  });
});
