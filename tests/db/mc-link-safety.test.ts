// @vitest-environment node
// Migration 081: who an LC belongs to, which MC roles EXPA may change, and the
// MC budget's created_by and tags.
import { describe, it, expect, beforeAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase } from "./harness";
import { asUserCommit, createLc, createUser, placeInExpaMc } from "./fixtures";

let db: PGlite;
let n = 0;

/** Someone signing in with EXPA, placed in this office. */
async function expaUser(name: string, placement: Record<string, unknown>): Promise<string> {
  n += 1;
  const id = `00000000-0000-4000-9100-${String(n).padStart(12, "0")}`;
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${name}@expa.org`]);
  await db.query("insert into expa_connections (user_id, access_token, profile) values ($1, 'x', $2)",
    [id, JSON.stringify({ fullName: `${name} Silva`, placement })]);
  return id;
}
const setPlacement = (uid: string, placement: Record<string, unknown>) =>
  db.query("update expa_connections set profile = jsonb_set(profile, '{placement}', $2::jsonb) where user_id = $1", [uid, JSON.stringify(placement)]);
const join = (uid: string) => asUserCommit(db, uid, async () =>
  (await db.query<{ j: Record<string, unknown> }>("select join_from_expa() as j")).rows[0].j);
const mcOf = async (lcId: string) => (await db.query<{ mc_id: string | null }>("select mc_id from projects where id = $1", [lcId])).rows[0].mc_id;
const roleIn = async (mcId: string, uid: string) =>
  (await db.query<{ role: string }>("select role from mc_members where mc_id = $1 and user_id = $2", [mcId, uid])).rows[0]?.role;

const portugal = { kind: "mc", expaId: "1620", name: "AIESEC in Portugal", country: "PT" };
const spain = { kind: "mc", expaId: "1640", name: "AIESEC in Spain", country: "ES" };
const lisbon = { kind: "lc", expaId: "2620", name: "Lisbon", country: "PT" };
let pt: string;
let ptMcp: string;

beforeAll(async () => {
  db = await freshDatabase();
  ptMcp = await expaUser("ptmcp", { ...portugal, role: "mcp" });
  pt = (await join(ptMcp)).id as string;
}, 60_000);

describe("an LC's MC", () => {
  it("an LCP can't attach their LC to an MC, by mc_id or by typing a country", async () => {
    const lcp = await createUser(db, "sneaky-lcp");
    const lc = await createLc(db, lcp, "AIESEC in Madeira");
    await expect(asUserCommit(db, lcp, () => db.query("update projects set mc_id = $2 where id = $1", [lc.id, pt])))
      .rejects.toThrow(/Only the MC can add or remove an LC/);
    await asUserCommit(db, lcp, () => db.query("update projects set country_code = 'PT', expa_country_code = 'PT' where id = $1", [lc.id]));
    expect((await db.query("select mc_id, country_code, expa_country_code from projects where id = $1", [lc.id])).rows[0])
      .toEqual({ mc_id: null, country_code: "PT", expa_country_code: null });
    await expect(asUserCommit(db, lcp, () => db.query(
      "insert into projects (name, owner_id, mc_id) values ('AIESEC Sneaky', $1, $2)", [lcp, pt]))).rejects.toThrow(/joins its MC through EXPA/);
  });

  it("an LC joins the MC of the country EXPA gives for it", async () => {
    const lcp = await expaUser("lisbonlcp", { ...lisbon, role: "president" });
    await db.query("insert into user_profiles (id, name) values ($1, 'Lisbon Lcp')", [lcp]);
    // The LCP types another country: EXPA's still decides.
    const lc = await asUserCommit(db, lcp, async () => (await db.query<{ id: string }>(
      "insert into projects (name, owner_id, country_code) values ('AIESEC in Lisbon', $1, 'ES') returning id", [lcp])).rows[0].id);
    expect((await db.query("select mc_id, expa_country_code from projects where id = $1", [lc])).rows[0]).toEqual({ mc_id: pt, expa_country_code: "PT" });
  });

  it("an LC the MCP removed stays out, after sign-ins and when the MC's country is set again", async () => {
    const porto = { kind: "lc", expaId: "2621", name: "Porto", country: "PT" };
    const lcp = await expaUser("portolcp", { ...porto, role: "president" });
    await db.query("insert into user_profiles (id, name) values ($1, 'Porto Lcp')", [lcp]);
    const lc = await asUserCommit(db, lcp, async () => (await db.query<{ id: string }>(
      "insert into projects (name, owner_id, country_code) values ('AIESEC in Porto', $1, 'PT') returning id", [lcp])).rows[0].id);
    expect(await mcOf(lc)).toBe(pt);
    await asUserCommit(db, ptMcp, () => db.query("select unlink_lc_from_mc($1)", [lc]));
    expect(await mcOf(lc)).toBeNull();
    const member = await expaUser("portomember", { ...porto, role: "member" });
    expect(await join(member)).toMatchObject({ status: "joined", id: lc });
    await asUserCommit(db, ptMcp, () => db.query("update mcs set country_code = 'PT' where id = $1", [pt]));
    await db.query("update mcs set country_code = null where id = $1", [pt]);
    await db.query("update mcs set country_code = 'PT' where id = $1", [pt]);
    expect(await mcOf(lc)).toBeNull();
  });

  it("an LC that EXPA moves to another country leaves the old MC and joins the new one", async () => {
    const esMcp = await expaUser("esmcp", { ...spain, role: "mcp" });
    const es = (await join(esMcp)).id as string;
    const vigo = { kind: "lc", expaId: "2622", name: "Vigo", country: "PT" };
    const lcp = await expaUser("vigolcp", { ...vigo, role: "president" });
    await db.query("insert into user_profiles (id, name) values ($1, 'Vigo Lcp')", [lcp]);
    const lc = await asUserCommit(db, lcp, async () => (await db.query<{ id: string }>(
      "insert into projects (name, owner_id, country_code) values ('AIESEC in Vigo', $1, 'PT') returning id", [lcp])).rows[0].id);
    expect(await mcOf(lc)).toBe(pt);
    await setPlacement(lcp, { ...vigo, country: "ES", role: "president" });
    await join(lcp);
    expect(await mcOf(lc)).toBe(es);
  });

  it("an MC's country is only the one EXPA gives for the MC of whoever sets it", async () => {
    const frMcp = await expaUser("frmcp", { kind: "mc", expaId: "1650", name: "AIESEC in France", country: "FR", role: "mcp" });
    const fr = (await join(frMcp)).id as string;
    await expect(asUserCommit(db, frMcp, () => db.query("update mcs set country_code = 'BE' where id = $1", [fr])))
      .rejects.toThrow(/country comes from EXPA/);
    const nobody = await createUser(db, "mc-nobody");
    await expect(asUserCommit(db, nobody, () => db.query("select create_mc('AIESEC in Belgium', 'BE')"))).rejects.toThrow(/country comes from EXPA/);
    await placeInExpaMc(db, nobody, "BE");
    await asUserCommit(db, nobody, () => db.query("select create_mc('AIESEC in Belgium', 'BE')"));
  });
});

describe("MC roles from EXPA", () => {
  it("a VP Finance the MCP named by hand stays VP Finance when EXPA says member", async () => {
    const vp = await expaUser("ptfin", { ...portugal, role: "member" });
    await join(vp);
    await asUserCommit(db, ptMcp, () => db.query("select set_mc_member_role($1, $2, 'vp_finance')", [pt, vp]));
    expect(await join(vp)).toMatchObject({ status: "already", role: "vp_finance", updated: false });
    expect(await roleIn(pt, vp)).toBe("vp_finance");
  });

  it("someone who joined as a member becomes MCP when EXPA says so", async () => {
    const m = await expaUser("ptnext", { ...portugal, role: "member" });
    await join(m);
    await setPlacement(m, { ...portugal, role: "mcp" });
    expect(await join(m)).toMatchObject({ status: "already", role: "mcp", updated: true });
  });

  it("after a handover, the old MCP isn't made MCP again by EXPA", async () => {
    const dk = { kind: "mc", expaId: "1660", name: "AIESEC in Denmark", country: "DK" };
    const oldMcp = await expaUser("dkold", { ...dk, role: "mcp" });
    const mc = (await join(oldMcp)).id as string;
    const newMcp = await expaUser("dknew", { ...dk, role: "member" });
    await join(newMcp);
    await asUserCommit(db, oldMcp, () => db.query("select offer_mcp_handover($1, $2)", [mc, newMcp]));
    await asUserCommit(db, newMcp, () => db.query("select accept_mcp_handover($1)", [mc]));
    expect(await roleIn(mc, oldMcp)).toBe("member");
    expect(await join(oldMcp)).toMatchObject({ status: "already", role: "member", updated: false });
  });

  it("the MC's last MCP never becomes a plain member from EXPA", async () => {
    const no = { kind: "mc", expaId: "1670", name: "AIESEC in Norway", country: "NO" };
    const mcp = await expaUser("nomcp", { ...no, role: "mcp" });
    const mc = (await join(mcp)).id as string;
    await setPlacement(mcp, { ...no, role: "member" });
    expect(await join(mcp)).toMatchObject({ status: "already", role: "mcp", updated: false });
    expect(await roleIn(mc, mcp)).toBe("mcp");
  });

  it("a different EXPA MC in a country that has one isn't let in", async () => {
    const other = await expaUser("ptother", { kind: "mc", expaId: "PT-OTHER", name: "AIESEC Portugal Other", country: "PT", role: "mcp" });
    expect(await join(other)).toEqual({ status: "mc_missing", kind: "mc", name: "AIESEC Portugal Other" });
    expect(await roleIn(pt, other)).toBeUndefined();
  });
});

describe("MC budget rows", () => {
  it("created_by is whoever is signed in, and long tags are refused", async () => {
    const fake = await createUser(db, "fake-author");
    // The VP Finance named earlier keeps Portugal's budget.
    const fin = (await db.query<{ user_id: string }>("select user_id from mc_members where mc_id = $1 and role = 'vp_finance'", [pt])).rows[0].user_id;
    const line = await asUserCommit(db, fin, async () => (await db.query<{ id: string; created_by: string }>(
      "insert into mc_budget_lines (mc_id, fy_start, code, name, created_by) values ($1, 2026, '6100', 'Travel', $2) returning id, created_by",
      [pt, fake])).rows[0]);
    expect(line.created_by).toBe(fin);
    const pay = await asUserCommit(db, fin, async () => (await db.query<{ id: string; created_by: string }>(
      "insert into mc_budget_payments (line_id, paid_on, amount, description, created_by) values ($1, '2026-09-01', 10, 'Bus', $2) returning id, created_by",
      [line.id, fake])).rows[0]);
    expect(pay.created_by).toBe(fin);
    await asUserCommit(db, fin, () => db.query("update mc_budget_payments set created_by = $2 where id = $1", [pay.id, fake]));
    expect((await db.query("select created_by from mc_budget_payments where id = $1", [pay.id])).rows[0]).toEqual({ created_by: fin });
    await expect(asUserCommit(db, fin, () => db.query(
      "update mc_budget_payments set tags = array[$2] where id = $1", [pay.id, "x".repeat(41)]))).rejects.toThrow(/up to 40 characters/);
  });
});
