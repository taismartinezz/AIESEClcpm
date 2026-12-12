// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, asUser } from "./harness";
import { createUser, createLc, addMember, asUserCommit, type Lc } from "./fixtures";

// Correctness of the national dashboard numbers (mc_dashboard).
//
// MC "US" (term started 100 days ago) has LC North (3 members, with exchanges
// spread over stages, products and dates) and LC South (1 member, no
// exchanges). LC Lisbon belongs to MC "PT" and has exchanges that must never
// show up in the US numbers.

let db: PGlite;
let north: Lc, south: Lc, lisbon: Lc;
let us: string, pt: string;
const u: Record<string, string> = {};

interface Row { lc_name: string; product: string; members: number; applied: number; approved: number; realized: number; completed: number }

const commit = async <T>(who: string, sql: string, params: unknown[] = []) =>
  asUserCommit(db, u[who], async () => (await db.query<T>(sql, params)).rows);
const dashboard = (who: string, mc: string, from?: string, to?: string) =>
  asUser(db, u[who], async (tx) => (await tx.query<Row>(
    `select lc_name, product, members, applied, approved, realized, completed
       from mc_dashboard($1, $2::date, $3::date)`, [mc, from ?? null, to ?? null])).rows);
const day = (offset: number) => `current_date + ${offset}`;

async function exchange(lc: Lc, product: string, dates: Partial<Record<"applied" | "approved" | "realized" | "completed", number>>) {
  const cols = Object.keys(dates).map((k) => `${k}_at`);
  const vals = Object.values(dates).map((d) => day(d as number));
  await db.query(
    `insert into exchanges (project_id, product, person_name, created_by${cols.map((c) => `, ${c}`).join("")})
     values ($1, $2, 'Fictional Person', $3${vals.map((v) => `, ${v}`).join("")})`,
    [lc.id, product, lc.president],
  );
}

beforeAll(async () => {
  db = await freshDatabase();
  for (const n of ["max", "mia", "nora", "ana", "ben", "sam", "pia", "lia"]) u[n] = await createUser(db, n);
  north = await createLc(db, u.nora, "AIESEC in North");
  south = await createLc(db, u.sam, "AIESEC in South");
  lisbon = await createLc(db, u.lia, "AIESEC in Lisbon");
  await addMember(db, north, u.ana);
  await addMember(db, north, u.ben);
  us = (await commit<{ id: string }>("max", "select create_mc('AIESEC in the United States', 'US') as id"))[0].id;
  pt = (await commit<{ id: string }>("pia", "select create_mc('AIESEC in Portugal', 'PT') as id"))[0].id;
  const codes = async (mc: string) => (await db.query<{ member_code: string; lc_code: string }>("select member_code, lc_code from mcs where id = $1", [mc])).rows[0];
  const usc = await codes(us), ptc = await codes(pt);
  await commit("mia", "select join_mc($1)", [usc.member_code]);
  await commit("nora", "select link_lc_to_mc($1, $2)", [north.id, usc.lc_code]);
  await commit("sam", "select link_lc_to_mc($1, $2)", [south.id, usc.lc_code]);
  await commit("lia", "select link_lc_to_mc($1, $2)", [lisbon.id, ptc.lc_code]);
  await db.query(`update mcs set term_start = ${day(-100)} where id = $1`, [us]);

  // North: each stage is counted on the date it was reached.
  await exchange(north, "ogv", { applied: -120, approved: -50, realized: -10 }); // applied last term
  await exchange(north, "ogv", { applied: -30, approved: -20 });
  await exchange(north, "ogv", { applied: -3 });
  await exchange(north, "igv", { applied: -5 });
  await exchange(north, "ogta", { realized: -200, completed: -1 });              // realized last term
  await exchange(north, "ogte", { approved: 5 });                                 // future date: not yet
  await exchange(north, "igte", { applied: -400, approved: -380 });              // all last year
  // Lisbon (other MC) has plenty that must not leak into the US numbers.
  for (let i = 0; i < 4; i++) await exchange(lisbon, "ogv", { applied: -10, approved: -5 });
}, 120_000);

const pick = (rows: Row[], lc: string, product: string) => rows.find((r) => r.lc_name === lc && r.product === product);
const total = (rows: Row[], k: "applied" | "approved" | "realized" | "completed") => rows.reduce((s, r) => s + r[k], 0);

describe("mc_dashboard numbers", () => {
  it("has one row per linked LC and product, and only this MC's LCs", async () => {
    const rows = await dashboard("mia", us);
    expect(rows).toHaveLength(12);
    expect(new Set(rows.map((r) => r.lc_name))).toEqual(new Set(["AIESEC in North", "AIESEC in South"]));
    expect(rows.map((r) => r.product).slice(0, 6)).toEqual(["igta", "igte", "igv", "ogta", "ogte", "ogv"]);
  });

  it("counts members once per LC, on every product row", async () => {
    const rows = await dashboard("mia", us);
    expect(new Set(rows.filter((r) => r.lc_name === "AIESEC in North").map((r) => r.members))).toEqual(new Set([3]));
    expect(new Set(rows.filter((r) => r.lc_name === "AIESEC in South").map((r) => r.members))).toEqual(new Set([1]));
  });

  it("counts each stage by the date it was reached, inside this term", async () => {
    const rows = await dashboard("mia", us);
    expect(pick(rows, "AIESEC in North", "ogv")).toMatchObject({ applied: 2, approved: 2, realized: 1, completed: 0 });
    expect(pick(rows, "AIESEC in North", "igv")).toMatchObject({ applied: 1, approved: 0, realized: 0, completed: 0 });
    expect(pick(rows, "AIESEC in North", "ogta")).toMatchObject({ applied: 0, approved: 0, realized: 0, completed: 1 });
    // Last year's exchange and the future-dated approval don't count.
    expect(pick(rows, "AIESEC in North", "igte")).toMatchObject({ applied: 0, approved: 0 });
    expect(pick(rows, "AIESEC in North", "ogte")).toMatchObject({ approved: 0 });
    expect({ applied: total(rows, "applied"), approved: total(rows, "approved"), realized: total(rows, "realized"), completed: total(rows, "completed") })
      .toEqual({ applied: 3, approved: 2, realized: 1, completed: 1 });
    expect(rows.filter((r) => r.lc_name === "AIESEC in South").every((r) => r.applied + r.approved + r.realized + r.completed === 0)).toBe(true);
  });

  it("uses a custom date window when one is given (both ends included)", async () => {
    const window = async (from: number, to: number) => {
      const { rows } = await db.query<{ f: string; t: string }>(`select (${day(from)})::text as f, (${day(to)})::text as t`);
      return dashboard("mia", us, rows[0].f, rows[0].t);
    };
    const mid = await window(-50, -20);
    expect(total(mid, "approved")).toBe(2);
    expect(total(mid, "applied")).toBe(1);
    const old = await window(-400, -380);
    expect(pick(old, "AIESEC in North", "igte")).toMatchObject({ applied: 1, approved: 1 });
    const ahead = await window(0, 10);
    expect(total(ahead, "approved")).toBe(1);
  });

  it("falls back to 1 February when the MC has no term start", async () => {
    await db.query("update mcs set term_start = null where id = $1", [us]);
    const { rows: [{ start: from }] } = await asUser(db, u.mia, (tx) => tx.query<{ start: string }>("select mc_term_start($1)::text as start", [us]));
    expect(from).toMatch(/-02-01$/);
    const rows = await dashboard("mia", us);
    const expected = (await db.query<{ n: number }>(
      `select count(*)::int as n from exchanges where project_id in ($1, $2) and approved_at between $3::date and current_date`,
      [north.id, south.id, from])).rows[0].n;
    expect(total(rows, "approved")).toBe(expected);
    await db.query(`update mcs set term_start = ${day(-100)} where id = $1`, [us]);
  });

  it("gives other MCs and LC members nothing", async () => {
    expect(await dashboard("pia", us)).toEqual([]);
    expect(await dashboard("nora", us)).toEqual([]);
    expect(await dashboard("ana", us)).toEqual([]);
    const ptRows = await dashboard("pia", pt);
    expect(total(ptRows, "approved")).toBe(4);
  });

  it("drops an LC as soon as it is unlinked", async () => {
    await commit("max", "select unlink_lc_from_mc($1)", [south.id]);
    const rows = await dashboard("mia", us);
    expect(new Set(rows.map((r) => r.lc_name))).toEqual(new Set(["AIESEC in North"]));
  });
});
