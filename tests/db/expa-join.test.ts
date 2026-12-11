// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, asUser } from "./harness";
import { asUserCommit, createLc, createUser, type Lc } from "./fixtures";

let db: PGlite;
let lc: Lc;
let n = 0;

/** A new EXPA sign-in: an account with no profile yet, and where EXPA places them. */
async function expaUser(name: string, placement: Record<string, unknown> | null, extra: Record<string, unknown> = {}): Promise<string> {
  n += 1;
  const id = `00000000-0000-4000-9000-${String(n).padStart(12, "0")}`;
  await db.query("insert into auth.users (id, email) values ($1, $2)", [id, `${name}@expa.org`]);
  await db.query("insert into expa_connections (user_id, expa_person_id, access_token, profile) values ($1, $2, 'x', $3)",
    [id, `p${n}`, JSON.stringify({ fullName: `${name[0].toUpperCase()}${name.slice(1)} Hassan`, positions: [], ...extra, placement })]);
  return id;
}
const join = (uid: string) => asUserCommit(db, uid, async () =>
  (await db.query<{ j: Record<string, unknown> }>("select join_from_expa('Africa/Cairo') as j")).rows[0].j);
const membership = async (uid: string) => (await db.query<{ role: string; department: string | null }>(
  "select tm.role, d.name as department from team_members tm left join departments d on d.id = tm.department_id where tm.project_id = $1 and tm.user_id = $2",
  [lc.id, uid])).rows[0];

const cairo = { kind: "lc", expaId: "1500", name: "Cairo University", country: "EG" };

beforeAll(async () => {
  db = await freshDatabase();
  const lcp = await createUser(db, "lcp");
  lc = await createLc(db, lcp, "AIESEC in Cairo University");
  await db.query("update projects set country_code = 'EG' where id = $1", [lc.id]);
}, 60_000);

describe("joining from EXPA", () => {
  it("an LCVP joins their LC as a VP, leading their function's department, with a profile from EXPA", async () => {
    const vp = await expaUser("omar", { ...cairo, role: "vp", department: "ogv" }, { photoUrl: "https://cdn.expa/omar.jpg" });
    expect(await join(vp)).toMatchObject({ status: "joined", kind: "lc", id: lc.id, role: "vp" });
    expect(await membership(vp)).toEqual({ role: "vp", department: "Outgoing Global Volunteer" });
    const { rows } = await db.query("select name, avatar_initials, avatar_url, country_code from user_profiles where id = $1", [vp]);
    expect(rows[0]).toEqual({ name: "Omar Hassan", avatar_initials: "OH", avatar_url: "https://cdn.expa/omar.jpg", country_code: "EG" });
    expect((await db.query("select vp_user_id from departments where id = $1", [lc.departments["Outgoing Global Volunteer"]])).rows[0])
      .toEqual({ vp_user_id: vp });
    expect((await db.query("select timezone from user_settings where user_id = $1", [vp])).rows[0]).toEqual({ timezone: "Africa/Cairo" });
  });

  it("the first match by name remembers the LC's EXPA id; then the id is enough, even if the LC is renamed", async () => {
    expect((await db.query("select expa_lc_id from projects where id = $1", [lc.id])).rows[0]).toEqual({ expa_lc_id: "1500" });
    await db.query("update projects set name = 'AIESEC Cairo Uni' where id = $1", [lc.id]);
    const m = await expaUser("mona", { ...cairo, role: "member", department: "mkt" });
    expect(await join(m)).toMatchObject({ status: "joined", id: lc.id });
    expect(await membership(m)).toEqual({ role: "member", department: "Marketing" });
  });

  it("a second VP of the same function joins the department without taking over its lead", async () => {
    const vp2 = await expaUser("karim", { ...cairo, role: "vp", department: "ogv" });
    await join(vp2);
    expect(await membership(vp2)).toEqual({ role: "vp", department: "Outgoing Global Volunteer" });
    expect((await db.query<{ vp_user_id: string }>("select vp_user_id from departments where id = $1", [lc.departments["Outgoing Global Volunteer"]])).rows[0].vp_user_id)
      .not.toBe(vp2);
  });

  it("joining again changes nothing: roles the president set later stay", async () => {
    const m = await expaUser("sara", { ...cairo, role: "member" });
    await join(m);
    await db.query("update team_members set role = 'vp' where project_id = $1 and user_id = $2", [lc.id, m]);
    expect(await join(m)).toMatchObject({ status: "already", kind: "lc", id: lc.id });
    expect((await membership(m)).role).toBe("vp");
  });

  it("an LC not on the app yet: the first member to arrive starts it, with no owner until its LCP joins", async () => {
    const other = { kind: "lc", expaId: "2000", name: "Alexandria", country: "EG" };
    await db.query("insert into expa_lc_roster (expa_lc_id, expa_person_id, full_name, role, department) values ('2000', 'x1', 'Some One', 'vp', 'ogv')");
    const m = await expaUser("memalex", { ...other, role: "member", department: "mkt" });
    const joined = await join(m);
    expect(joined).toMatchObject({ status: "joined", kind: "lc", role: "member", created: true });
    const alexId = joined.id as string;
    const { rows } = await db.query<{ name: string; owner_id: string | null; expa_lc_id: string; country_code: string }>(
      "select name, owner_id, expa_lc_id, country_code from projects where id = $1", [alexId]);
    expect(rows[0]).toEqual({ name: "AIESEC in Alexandria", owner_id: null, expa_lc_id: "2000", country_code: "EG" });
    // Its departments come from EXPA: the roster saved at sign-in, and their own function.
    expect((await db.query("select name from departments where project_id = $1 order by sort_order", [alexId])).rows)
      .toEqual([{ name: "Outgoing Global Volunteer" }, { name: "Marketing" }]);
    expect((await db.query("select role from team_members where project_id = $1 and user_id = $2", [alexId, m])).rows).toEqual([{ role: "member" }]);

    // A member who started it can't edit it or make themselves president.
    await asUserCommit(db, m, () => db.query("update projects set name = 'Mine' where id = $1", [alexId]));
    expect((await db.query("select name from projects where id = $1", [alexId])).rows[0]).toEqual({ name: "AIESEC in Alexandria" });

    // Its LCP joins it as president and becomes its owner.
    const p = await expaUser("lcpalex", { ...other, role: "president" });
    expect(await join(p)).toMatchObject({ status: "joined", id: alexId, role: "president", created: false });
    expect((await db.query("select owner_id from projects where id = $1", [alexId])).rows[0]).toEqual({ owner_id: p });
  });

  it("an LC EXPA gave no id for is still left to its LCP to create", async () => {
    const noId = { kind: "lc", expaId: null, name: "Giza", country: "EG" };
    const p = await expaUser("lcpgiza", { ...noId, role: "president" });
    const m = await expaUser("memgiza", { ...noId, role: "member" });
    expect(await join(p)).toEqual({ status: "create_lc", kind: "lc", name: "Giza" });
    expect(await join(m)).toEqual({ status: "lc_missing", kind: "lc", name: "Giza" });
  });

  it("no position on EXPA: they ask to join their home LC, and only its LCP lets them in", async () => {
    const homeLc = { expaId: "1500", name: "Cairo University", country: "EG" };
    const ep = await expaUser("visitor", null, { homeLc });
    expect(await join(ep)).toEqual({ status: "pending", kind: "lc", id: lc.id, name: expect.any(String) });
    expect(await join(ep)).toMatchObject({ status: "pending" });
    expect((await db.query("select 1 from team_members where project_id = $1 and user_id = $2", [lc.id, ep])).rows).toHaveLength(0);
    // They can't see the LC's data while waiting.
    expect(await asUser(db, ep, async (tx) => (await tx.query("select id from departments where project_id = $1", [lc.id])).rows)).toEqual([]);

    const req = await asUser(db, ep, async (tx) => (await tx.query<{ id: string }>("select id from lc_join_requests")).rows);
    expect(req).toHaveLength(1);
    const member = await expaUser("plain", { ...cairo, role: "member" });
    await join(member);
    await expect(asUser(db, member, (tx) => tx.query("select accept_join_request($1)", [req[0].id]))).rejects.toThrow(/Only the LCP/);
    await expect(asUser(db, ep, (tx) => tx.query("select accept_join_request($1)", [req[0].id]))).rejects.toThrow(/Only the LCP/);
    await expect(asUser(db, ep, (tx) => tx.query("insert into lc_join_requests (project_id, user_id) values ($1, $2)", [lc.id, ep]))).rejects.toThrow(/permission denied/);

    const mkt = lc.departments["Marketing"];
    await asUserCommit(db, lc.president, () => db.query("select accept_join_request($1, 'member', $2)", [req[0].id, mkt]));
    expect((await db.query("select role, department_id from team_members where project_id = $1 and user_id = $2", [lc.id, ep])).rows)
      .toEqual([{ role: "member", department_id: mkt }]);
    expect((await db.query("select 1 from lc_join_requests where user_id = $1", [ep])).rows).toHaveLength(0);
    expect(await join(ep)).toMatchObject({ status: "already", id: lc.id });
  });

  it("the LCP can decline; no home LC on the app means nothing to ask", async () => {
    const ep = await expaUser("declined", null, { homeLc: { expaId: "1500", name: "Cairo University", country: "EG" } });
    await join(ep);
    const id = (await db.query<{ id: string }>("select id from lc_join_requests where user_id = $1", [ep])).rows[0].id;
    await asUserCommit(db, lc.president, () => db.query("select decline_join_request($1)", [id]));
    expect((await db.query("select 1 from lc_join_requests where user_id = $1", [ep])).rows).toHaveLength(0);

    const far = await expaUser("far", null, { homeLc: { expaId: "7777", name: "Nowhere", country: "EG" } });
    expect(await join(far)).toEqual({ status: "lc_missing", kind: "lc", name: "Nowhere" });
    expect((await db.query("select 1 from projects where expa_lc_id = '7777'")).rows).toHaveLength(0);
  });

  it("the puzzle: everyone sees the counts, only the LCP sees who EXPA says is missing and who's waiting", async () => {
    await db.query("insert into expa_lc_roster (expa_lc_id, expa_person_id, full_name, role, department) values ('1500', 'p1', 'Omar Hassan', 'vp', 'ogv'), ('1500', 'zz1', 'Not Yet', 'member', 'ogv'), ('1500', 'zz2', 'Also Not', 'member', null)");
    const asking = await expaUser("asking", null, { homeLc: { expaId: "1500", name: "Cairo University", country: "EG" } });
    await join(asking);
    const lcpView = await asUser(db, lc.president, async (tx) => (await tx.query<{ j: Record<string, unknown> }>("select lc_puzzle($1) as j", [lc.id])).rows[0].j);
    expect(lcpView).toMatchObject({ expected: 3, can_manage: true, missing_elsewhere: [{ name: "Also Not", role: "member" }] });
    const ogv = (lcpView.departments as { name: string; expected: number; missing: unknown[]; vp: string | null }[]).find((d) => d.name === "Outgoing Global Volunteer")!;
    expect(ogv).toMatchObject({ expected: 2, vp: "Omar Hassan", missing: [{ name: "Not Yet", role: "member" }] });
    expect(lcpView.requests).toEqual([expect.objectContaining({ name: "Asking Hassan" })]);

    const someone = (await db.query<{ user_id: string }>("select user_id from team_members where project_id = $1 and role = 'member' limit 1", [lc.id])).rows[0].user_id;
    const memberView = await asUser(db, someone, async (tx) => (await tx.query<{ j: Record<string, unknown> }>("select lc_puzzle($1) as j", [lc.id])).rows[0].j);
    expect(memberView).toMatchObject({ expected: 3, can_manage: false, requests: null, missing_elsewhere: null });
    expect((memberView.departments as { missing: unknown }[]).every((d) => d.missing === null)).toBe(true);
    expect(await asUser(db, asking, async (tx) => (await tx.query("select lc_puzzle($1) as j", [lc.id])).rows)).toEqual([{ j: null }]);
    await expect(asUser(db, someone, (tx) => tx.query("select * from expa_lc_roster"))).rejects.toThrow(/permission denied/);
  });

  it("no one sets an LC's or MC's EXPA id by hand", async () => {
    await asUserCommit(db, lc.president, () => db.query("update projects set expa_lc_id = '9999' where id = $1", [lc.id]));
    expect((await db.query("select expa_lc_id from projects where id = $1", [lc.id])).rows[0]).toEqual({ expa_lc_id: "1500" });
    const sneaky = await createUser(db, "sneaky");
    const id = await asUserCommit(db, sneaky, async () => (await db.query<{ id: string }>(
      "insert into projects (name, owner_id, expa_lc_id) values ('Fake LC', $1, '3000') returning id", [sneaky])).rows[0].id);
    expect((await db.query("select expa_lc_id from projects where id = $1", [id])).rows[0]).toEqual({ expa_lc_id: null });
  });

  it("MC: members join the country's MC; the MCP creates it when there's none", async () => {
    const egypt = { kind: "mc", expaId: "1609", name: "Egypt", country: "EG", department: null };
    const mcp = await expaUser("mcp", { ...egypt, role: "mcp" });
    const mcvp = await expaUser("mcvp", { ...egypt, role: "member" });
    expect(await join(mcvp)).toEqual({ status: "mc_missing", kind: "mc", name: "Egypt" });
    expect(await join(mcp)).toEqual({ status: "create_mc", kind: "mc", name: "Egypt" });

    // Created by an MCP without EXPA first; the first EXPA sign-in finds it by country.
    const someone = await createUser(db, "founder");
    const mcId = await asUserCommit(db, someone, async () => (await db.query<{ id: string }>("select create_mc('AIESEC in Egypt', 'EG') as id")).rows[0].id);
    expect(await join(mcvp)).toMatchObject({ status: "joined", kind: "mc", id: mcId, role: "member" });
    expect(await join(mcp)).toMatchObject({ status: "joined", kind: "mc", id: mcId, role: "mcp" });
    expect((await db.query("select user_id, role from mc_members where mc_id = $1 order by role", [mcId])).rows).toEqual(
      expect.arrayContaining([{ user_id: mcp, role: "mcp" }, { user_id: mcvp, role: "member" }]));
    expect((await db.query("select expa_mc_id from mcs where id = $1", [mcId])).rows[0]).toEqual({ expa_mc_id: "1609" });
    // MC members are not added to any LC.
    expect((await db.query("select 1 from team_members where user_id = any($1)", [[mcp, mcvp]])).rows).toHaveLength(0);
  });

  it("without a placement (an EP, or no EXPA) nothing happens; the role can't be made up", async () => {
    const ep = await expaUser("ep", null);
    expect(await join(ep)).toEqual({ status: "none" });
    const odd = await expaUser("odd", { ...cairo, role: "owner" });
    expect(await join(odd)).toMatchObject({ status: "joined", role: "member" });
    const stranger = await createUser(db, "stranger");
    expect(await join(stranger)).toEqual({ status: "none" });
  });

  it("members can't write their own placement, and anonymous callers can't join", async () => {
    const m = await createUser(db, "writer");
    await expect(asUser(db, m, (tx) => tx.query("update expa_connections set profile = '{}' where user_id = $1", [m]))).rejects.toThrow(/permission denied/);
    await expect(asUser(db, null, (tx) => tx.query("select join_from_expa()"))).rejects.toThrow(/permission denied/);
  });
});

it('assigns the verified EXPA finance MCVP role on first joining, without giving LC finance access', async () => {
  const mc = (await db.query<{ id: string }>("select id from mcs where country_code='EG'")).rows[0].id;
  const uid = await expaUser('finance-vp', { kind: 'mc', name: 'Egypt', country: 'EG', role: 'vp_finance', department: 'fin' });
  expect(await join(uid)).toMatchObject({ status: 'joined', kind: 'mc', id: mc, role: 'vp_finance' });
  expect((await db.query('select role from mc_members where mc_id=$1 and user_id=$2', [mc, uid])).rows).toEqual([{ role: 'vp_finance' }]);
  expect(await asUser(db, uid, async tx => (await tx.query('select * from finance_entries')).rows)).toEqual([]);
  await expect(asUser(db, uid, tx => tx.query('select * from mc_finance_lcs($1)', [mc]))).rejects.toThrow(/permission denied/);
});
