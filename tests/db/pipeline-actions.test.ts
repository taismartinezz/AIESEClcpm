// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { freshDatabase } from "./harness";
import { createUser, createLc, addMember, asUserCommit, type Lc } from "./fixtures";

let db: PGlite;
let lc: Lc;
const u: Record<string, string> = {};
const OGV = "Outgoing Global Volunteer";

beforeAll(async () => {
  db = await freshDatabase();
  for (const n of ["pres", "vp", "ana", "ben"]) u[n] = await createUser(db, n);
  lc = await createLc(db, u.pres);
  await addMember(db, lc, u.vp, { role: "vp", leads: [OGV] });
  await addMember(db, lc, u.ana, { department: OGV });
  await addMember(db, lc, u.ben, { department: OGV });
  await db.query("update departments set auto_assign = true where id = $1", [lc.departments[OGV]]);
}, 60_000);

const newExchange = async (name: string) => asUserCommit(db, u.vp, async () => (await db.query<{ id: string; owner_id: string | null }>(
  "insert into exchanges (project_id, product, person_name, created_by) values ($1, 'ogv', $2, $3) returning id, owner_id", [lc.id, name, u.vp])).rows[0]);

describe("pipeline actions", () => {
  it("hands new exchanges to the department's members in turn, never the VP", async () => {
    const owners = [];
    for (const n of ["A", "B", "C", "D"]) owners.push((await newExchange(n)).owner_id);
    expect(new Set(owners.slice(0, 2))).toEqual(new Set([u.ana, u.ben]));
    expect(owners.slice(2)).toEqual(owners.slice(0, 2));
  });

  it("is off unless the president turns it on", async () => {
    expect((await db.query<{ n: number }>("select count(*)::int n from departments where project_id = $1 and auto_assign", [lc.id])).rows[0].n).toBe(1);
  });

  it("leaves exchanges unassigned once the president turns it off", async () => {
    await db.query("update departments set auto_assign = false where id = $1", [lc.departments[OGV]]);
    expect((await newExchange("E")).owner_id).toBeNull();
    await db.query("update departments set auto_assign = true where id = $1", [lc.departments[OGV]]);
  });

  it("sets first contact from the earliest real contact, ignoring notes", async () => {
    const ex = await newExchange("F");
    const owner = u.vp; // members can't open exchanges since 20261110001; the VP logs contacts
    const first = async () => (await db.query<{ t: string | null }>("select first_contacted_at::text t from exchanges where id = $1", [ex.id])).rows[0].t;
    await asUserCommit(db, owner, () => db.query("insert into exchange_contacts (exchange_id, kind, happened_at) values ($1, 'note', '2026-01-01')", [ex.id]));
    expect(await first()).toBeNull();
    const call = await asUserCommit(db, owner, async () => (await db.query<{ id: string }>(
      "insert into exchange_contacts (exchange_id, kind, happened_at) values ($1, 'call', '2026-01-05') returning id", [ex.id])).rows[0].id);
    await asUserCommit(db, owner, () => db.query("insert into exchange_contacts (exchange_id, kind, happened_at) values ($1, 'whatsapp', '2026-01-03')", [ex.id]));
    expect(await first()).toMatch(/^2026-01-03/);
    await asUserCommit(db, owner, () => db.query("delete from exchange_contacts where exchange_id = $1 and kind = 'whatsapp'", [ex.id]));
    expect(await first()).toMatch(/^2026-01-05/);
    await asUserCommit(db, owner, () => db.query("delete from exchange_contacts where id = $1", [call]));
    expect(await first()).toBeNull();
  });

  it("can't log a contact as someone else", async () => {
    const ex = await newExchange("G");
    await expect(asUserCommit(db, u.vp, () => db.query(
      "insert into exchange_contacts (exchange_id, kind, created_by) values ($1, 'call', $2)", [ex.id, u.ana]))).rejects.toThrow(/row-level security/);
    await expect(asUserCommit(db, u.ana, () => db.query(
      "insert into exchange_checklist (exchange_id, item_key) values ($1, 'visa')", [ex.id]))).rejects.toThrow(/row-level security/);
  });

  it("needs a reason to drop, and keeps NPS between 0 and 10", async () => {
    const ex = await newExchange("H");
    await expect(db.query("update exchanges set dropped_at = now() where id = $1", [ex.id])).rejects.toThrow(/exchanges_dropped_has_reason/);
    await expect(db.query("update exchanges set nps = 11 where id = $1", [ex.id])).rejects.toThrow(/exchanges_nps_check/);
    await db.query("update exchanges set dropped_at = now(), drop_reason = 'price', nps = 9 where id = $1", [ex.id]);
  });

  it("ignores first_contacted_at written by the app, on insert and update", async () => {
    const ex = await newExchange("I");
    await asUserCommit(db, u.vp, () => db.query("update exchanges set first_contacted_at = '2020-01-01' where id = $1", [ex.id]));
    const fake = await asUserCommit(db, u.vp, async () => (await db.query<{ id: string }>(
      "insert into exchanges (project_id, product, person_name, created_by, first_contacted_at) values ($1, 'ogv', 'J', $2, '2020-01-01') returning id", [lc.id, u.vp])).rows[0].id);
    const dates = await db.query<{ t: string | null }>("select first_contacted_at::text t from exchanges where id = any($1)", [[ex.id, fake]]);
    expect(dates.rows.map((r) => r.t)).toEqual([null, null]);
    await asUserCommit(db, u.vp, () => db.query("insert into exchange_contacts (exchange_id, kind, happened_at) values ($1, 'email', '2026-02-01')", [ex.id]));
    await asUserCommit(db, u.vp, () => db.query("update exchanges set notes = 'x', first_contacted_at = null where id = $1", [ex.id]));
    expect((await db.query<{ t: string }>("select first_contacted_at::text t from exchanges where id = $1", [ex.id])).rows[0].t).toMatch(/^2026-02-01/);
  });

  it("still logs contacts and edits once the owner has left the LC", async () => {
    const gone = await createUser(db, "gone");
    await addMember(db, lc, gone, { department: OGV });
    const ex = await newExchange("K");
    await db.query("update exchanges set owner_id = $2 where id = $1", [ex.id, gone]);
    await db.query("delete from team_members where project_id = $1 and user_id = $2", [lc.id, gone]);
    await asUserCommit(db, u.vp, () => db.query("insert into exchange_contacts (exchange_id, kind) values ($1, 'call')", [ex.id]));
    await asUserCommit(db, u.vp, () => db.query("update exchanges set stage = 'applied' where id = $1", [ex.id]));
    const stranger = await createUser(db, "stranger");
    await expect(asUserCommit(db, u.vp, () => db.query("update exchanges set owner_id = $2 where id = $1", [ex.id, stranger]))).rejects.toThrow(/owner must be a member/);
  });

  it("recomputes both exchanges when a contact moves", async () => {
    const a = await newExchange("L"), b = await newExchange("M");
    const c = (await db.query<{ id: string }>("insert into exchange_contacts (exchange_id, kind, happened_at, created_by) values ($1, 'call', '2026-03-01', $2) returning id", [a.id, u.vp])).rows[0].id;
    await db.query("update exchange_contacts set exchange_id = $2 where id = $1", [c, b.id]);
    const r = await db.query<{ id: string; t: string | null }>("select id, first_contacted_at::text t from exchanges where id = any($1)", [[a.id, b.id]]);
    expect(r.rows.find((x) => x.id === a.id)!.t).toBeNull();
    expect(r.rows.find((x) => x.id === b.id)!.t).toMatch(/^2026-03-01/);
  });

  it("grants app users access even without Supabase's automatic table grants", async () => {
    const fresh = await freshDatabase();
    await fresh.exec("revoke all on exchange_contacts, exchange_checklist from anon, authenticated");
    await fresh.exec(readFileSync(join(__dirname, "..", "..", "supabase", "migrations", "20261223001_pipeline_actions.sql"), "utf8"));
    const can = async (role: string, priv: string) => (await fresh.query<{ ok: boolean }>(
      "select has_table_privilege($1, 'exchange_contacts', $2) and has_table_privilege($1, 'exchange_checklist', $2) ok", [role, priv])).rows[0].ok;
    for (const priv of ["SELECT", "INSERT", "DELETE"]) expect(await can("authenticated", priv)).toBe(true);
    expect(await can("anon", "SELECT")).toBe(false);
    await fresh.close();
  }, 60_000);

  it("allows digits in checklist keys", async () => {
    const ex = await newExchange("N");
    await asUserCommit(db, u.vp, () => db.query("insert into exchange_checklist (exchange_id, item_key) values ($1, 'visa_2')", [ex.id]));
  });
});
