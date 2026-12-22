// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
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
});
