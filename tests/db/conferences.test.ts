// @vitest-environment node
import { describe, it, expect, beforeAll } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshDatabase, asUser, type Tx } from "./harness";
import { createUser, createLc, addMember, asUserCommit, type Lc } from "./fixtures";

// Two MCs. MC "US": Max (MCP) and Mia (member); LCs North (LCP Nora, members
// Ana, Ben) and South (LCP Sam, member Sol) are linked to it. MC "PT": Pia, and
// LC Lisbon (LCP Lia) is linked to it. Owen is in no LC and no MC.

let db: PGlite;
let north: Lc, south: Lc, lisbon: Lc;
let us: string, pt: string;
const u: Record<string, string> = {};

const q = async <T = Record<string, unknown>>(who: string | null, sql: string, params: unknown[] = []) =>
  asUser(db, who === null ? null : u[who], async (tx: Tx) => (await tx.query<T>(sql, params)).rows);
const commit = async <T = Record<string, unknown>>(who: string, sql: string, params: unknown[] = []) =>
  asUserCommit(db, u[who], async () => (await db.query<T>(sql, params)).rows);
const refused = async (fn: () => Promise<unknown>) => { try { await fn(); return false; } catch { return true; } };

async function newConference(who = "max", status = "oc_open", kind = "wn_co"): Promise<string> {
  const id = (await commit<{ id: string }>(who, "select create_conference($1, $2, 'WNCo 2027', 2027, '2027-01-10', '2027-01-13', 'Hotel Demo', $3) as id", [us, kind, north.id]))[0].id;
  await commit(who, "update conferences set status = $2 where id = $1", [id, status]);
  return id;
}
const roleId = async (conf: string, key: string) =>
  (await db.query<{ id: string }>("select id from conference_oc_roles where conference_id = $1 and key = $2", [conf, key])).rows[0].id;

beforeAll(async () => {
  db = await freshDatabase();
  for (const n of ["max", "mia", "nora", "ana", "ben", "sam", "sol", "pia", "lia", "owen"]) u[n] = await createUser(db, n);
  north = await createLc(db, u.nora, "AIESEC in North");
  south = await createLc(db, u.sam, "AIESEC in South");
  lisbon = await createLc(db, u.lia, "AIESEC in Lisbon");
  await addMember(db, north, u.ana);
  await addMember(db, north, u.ben);
  await addMember(db, south, u.sol);
  us = (await commit<{ id: string }>("max", "select create_mc('AIESEC in the United States', 'US') as id"))[0].id;
  pt = (await commit<{ id: string }>("pia", "select create_mc('AIESEC in Portugal', 'PT') as id"))[0].id;
  const code = async (mc: string) => (await db.query<{ member_code: string; lc_code: string }>("select member_code, lc_code from mcs where id = $1", [mc])).rows[0];
  const usCodes = await code(us), ptCodes = await code(pt);
  await commit("mia", "select join_mc($1)", [usCodes.member_code]);
  await commit("nora", "select link_lc_to_mc($1, $2)", [north.id, usCodes.lc_code]);
  await commit("sam", "select link_lc_to_mc($1, $2)", [south.id, usCodes.lc_code]);
  await commit("lia", "select link_lc_to_mc($1, $2)", [lisbon.id, ptCodes.lc_code]);
}, 60_000);

describe("creating a conference", () => {
  it("only MC members create one, and it starts with the default OC roles", async () => {
    for (const who of ["nora", "ana", "pia", "owen"]) {
      expect(await refused(async () => q(who, "select create_conference($1, 'wn_co', 'X', 2027)", [us])), who).toBe(true);
    }
    const id = await newConference("mia", "draft");
    const roles = (await db.query<{ key: string }>("select key from conference_oc_roles where conference_id = $1 order by sort_order", [id])).rows.map((r) => r.key);
    expect(roles).toEqual(["ocp", "agenda", "logistics", "icomm", "delegate_experience", "finance", "partnerships"]);
  });

  it("the host LC must be linked to the MC, and the MC never changes", async () => {
    expect(await refused(async () => q("max", "select create_conference($1, 'fall_co', 'FallCo', 2026, null, null, null, $2)", [us, lisbon.id]))).toBe(true);
    const id = await newConference();
    await commit("max", "update conferences set mc_id = $2 where id = $1", [id, pt]);
    expect((await db.query("select mc_id from conferences where id = $1", [id])).rows[0]).toEqual({ mc_id: us });
  });

  it("a draft is the MC's only; once announced, members of linked LCs see it, other MCs and LCs never", async () => {
    const id = await newConference("max", "draft");
    expect(await q("ana", "select id from conferences where id = $1", [id])).toEqual([]);
    await commit("max", "update conferences set status = 'oc_open' where id = $1", [id]);
    expect(await q("ana", "select id from conferences where id = $1", [id])).toHaveLength(1);
    for (const who of ["pia", "lia", "owen"]) {
      expect(await q(who, "select id from conferences where id = $1", [id]), who).toEqual([]);
      expect(await q(who, "select id from conference_oc_roles where conference_id = $1", [id]), who).toEqual([]);
    }
    // LC members can't change it.
    await asUserCommit(db, u.nora, () => db.query("update conferences set name = 'Mine' where id = $1", [id]));
    expect((await db.query("select name from conferences where id = $1", [id])).rows[0]).toEqual({ name: "WNCo 2027" });
  });
});

describe("OC applications", () => {
  let conf: string;
  let ana: string, sol: string;

  beforeAll(async () => {
    conf = await newConference();
    ana = (await commit<{ id: string }>("ana", "select apply_to_oc($1, $2, $3, null, 'I love agendas', 'Ran 3 LC conferences', 'Weekends', '{\"tshirt\":\"M\"}') as id",
      [conf, await roleId(conf, "agenda"), await roleId(conf, "icomm")]))[0].id;
    sol = (await commit<{ id: string }>("sol", "select apply_to_oc($1, $2) as id", [conf, await roleId(conf, "logistics")]))[0].id;
  });

  it("only members of a linked LC apply, only while applications are open, once", async () => {
    const agenda = await roleId(conf, "agenda");
    for (const who of ["lia", "owen", "pia"]) expect(await refused(async () => q(who, "select apply_to_oc($1, $2)", [conf, agenda])), who).toBe(true);
    expect(await refused(async () => q("ana", "select apply_to_oc($1, $2)", [conf, agenda]))).toBe(true);   // already applied
    const closed = await newConference("max", "planning");
    expect(await refused(async () => q("ben", "select apply_to_oc($1, $2)", [closed, await roleId(closed, "agenda")]))).toBe(true);
    // A role from another conference.
    expect(await refused(async () => q("ben", "select apply_to_oc($1, $2)", [conf, await roleId(closed, "agenda")]))).toBe(true);
    // The applicant's LC is recorded.
    expect((await db.query("select project_id from conference_oc_applications where id = $1", [ana])).rows[0]).toEqual({ project_id: north.id });
  });

  it("only admins decide; accepting puts them on the OC with the role, and tells them", async () => {
    for (const who of ["ana", "nora", "sol", "pia"]) {
      expect(await refused(async () => q(who, "select decide_oc_application($1, 'accepted')", [ana])), who).toBe(true);
    }
    await commit("mia", "select decide_oc_application($1, 'accepted', 'Strong agenda experience')", [ana]);
    expect((await db.query("select role, oc_role_id from conference_members where conference_id = $1 and user_id = $2", [conf, u.ana])).rows)
      .toEqual([{ role: "oc", oc_role_id: await roleId(conf, "agenda") }]);
    const note = (await db.query<{ title: string; link_to: string }>("select title, link_to from notifications where user_id = $1 and type = 'conference_application'", [u.ana])).rows;
    expect(note).toEqual([{ title: "WNCo 2027: you're on the OC", link_to: "/conferences" }]);
    // Now on the OC, Ana sees the team; she still isn't an admin.
    expect(await q("ana", "select user_id from conference_members where conference_id = $1", [conf])).toHaveLength(1);
    expect(await refused(async () => q("ana", "select decide_oc_application($1, 'rejected')", [sol]))).toBe(true);
  });

  it("an accepted OCP application makes them the OCP, who then decides like the MC", async () => {
    const ben = (await commit<{ id: string }>("ben", "select apply_to_oc($1, $2) as id", [conf, await roleId(conf, "ocp")]))[0].id;
    await commit("max", "select decide_oc_application($1, 'accepted')", [ben]);
    expect((await db.query("select role from conference_members where conference_id = $1 and user_id = $2", [conf, u.ben])).rows).toEqual([{ role: "ocp" }]);
    await commit("ben", "select decide_oc_application($1, 'shortlisted', 'Call him')", [sol]);
    expect((await db.query("select status from conference_oc_applications where id = $1", [sol])).rows[0]).toEqual({ status: "shortlisted" });
    // The OCP can't name another OCP, or make an OC member one.
    expect(await refused(async () => q("ben", "update conference_members set role = 'ocp' where conference_id = $1 and user_id = $2", [conf, u.ana]))).toBe(true);
  });

  it("applicants see their own application, never the reviewer notes", async () => {
    const mine = await q<Record<string, unknown>>("ana", "select * from my_oc_applications()");
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ conference_name: "WNCo 2027", oc_role: "Agenda / Content", second_role: "iComm", status: "accepted", motivation: "I love agendas" });
    expect(Object.keys(mine[0])).not.toContain("reviewer_notes");
    expect(JSON.stringify(mine)).not.toContain("Strong agenda experience");
    expect(await q("ana", "select * from conference_oc_applications")).toEqual([]);
    expect(await q("sol", "select * from conference_applications($1)", [conf])).toEqual([]);
  });

  it("admins see every application with notes; an LCP only their own LC's applicants and statuses", async () => {
    const all = await q<{ applicant_name: string; reviewer_notes: string | null }>("mia", "select applicant_name, reviewer_notes from conference_applications($1) order by applicant_name", [conf]);
    expect(all.map((a) => a.applicant_name)).toEqual(["ana", "ben", "sol"]);
    expect(all.find((a) => a.applicant_name === "ana")?.reviewer_notes).toBe("Strong agenda experience");

    const nora = await q<Record<string, unknown>>("nora", "select * from lc_oc_applicants($1) order by member_name", [north.id]);
    expect(nora.map((r) => [r.member_name, r.status])).toEqual([["ana", "accepted"], ["ben", "accepted"]]);
    expect(Object.keys(nora[0]).sort()).toEqual(["application_id", "conference_id", "conference_name", "created_at", "member_name", "oc_role", "status"]);
    expect(JSON.stringify(nora)).not.toMatch(/agendas|Strong/);
    // Not another LC's, and only the LCP.
    expect(await q("nora", "select * from lc_oc_applicants($1)", [south.id])).toEqual([]);
    expect(await q("ana", "select * from lc_oc_applicants($1)", [north.id])).toEqual([]);
    expect((await q<{ member_name: string }>("sam", "select * from lc_oc_applicants($1)", [south.id])).map((r) => r.member_name)).toEqual(["sol"]);
  });

  it("an MC from another country sees nothing of it", async () => {
    for (const sql of [
      "select * from conferences where id = $1", "select * from conference_oc_roles where conference_id = $1",
      "select * from conference_members where conference_id = $1", "select * from conference_oc_applications where conference_id = $1",
      "select * from conference_applications($1)", "select * from conference_people($1)",
    ]) expect(await q("pia", sql, [conf]), sql).toEqual([]);
    expect(await refused(async () => q("pia", "select decide_oc_application($1, 'rejected')", [sol]))).toBe(true);
  });

  it("withdrawing: only your own open application, and then you may apply again", async () => {
    expect(await refused(async () => q("ana", "select withdraw_oc_application($1)", [sol]))).toBe(true);
    await commit("sol", "select withdraw_oc_application($1)", [sol]);
    expect((await db.query("select status from conference_oc_applications where id = $1", [sol])).rows[0]).toEqual({ status: "withdrawn" });
    expect(await refused(async () => q("max", "select decide_oc_application($1, 'accepted')", [sol]))).toBe(true);
    expect(await refused(async () => q("sol", "select apply_to_oc($1, $2)", [conf, await roleId(conf, "icomm")]))).toBe(false);
  });

  it("conference members see the people with names; LC members who aren't on it don't", async () => {
    const people = await q<{ name: string; role: string }>("ana", "select name, role from conference_people($1)", [conf]);
    expect(people.map((p) => [p.name, p.role])).toEqual([["ben", "ocp"], ["ana", "oc"]]);
    expect(await q("nora", "select * from conference_people($1)", [conf])).toEqual([]);
    expect(await q("nora", "select * from conference_members where conference_id = $1", [conf])).toEqual([]);
  });
});

describe("planning: identity, days and timeline", () => {
  let conf: string;
  let agenda: string;

  beforeAll(async () => {
    conf = await newConference();
    agenda = await roleId(conf, "agenda");
    // Ben joins the OC; Ana stays an LC member who can see the conference.
    const app = (await commit<{ id: string }>("ben", "select apply_to_oc($1, $2) as id", [conf, agenda]))[0].id;
    await commit("max", "select decide_oc_application($1, 'accepted')", [app]);
  });

  it("creating a conference with dates seeds day 0 to the last day and the timeline template", async () => {
    const days = (await db.query<{ day_index: number; date: string }>("select day_index, date::text from conference_days where conference_id = $1 order by day_index", [conf])).rows;
    expect(days).toEqual([
      { day_index: 0, date: "2027-01-10" }, { day_index: 1, date: "2027-01-11" },
      { day_index: 2, date: "2027-01-12" }, { day_index: 3, date: "2027-01-13" },
    ]);
    const items = (await db.query<{ title: string; starts_on: string; ends_on: string }>(
      "select title, starts_on::text, ends_on::text from conference_timeline_items where conference_id = $1 order by sort_order", [conf])).rows;
    expect(items).toHaveLength(30);
    expect(items[0]).toEqual({ title: "Realization pre-meeting", starts_on: "2026-10-18", ends_on: "2026-10-18" });
    expect(items.at(-1)).toEqual({ title: "Takeover", starts_on: "2027-01-10", ends_on: "2027-01-13" });
  });

  it("a conference without dates is seeded later by an admin, once", async () => {
    const id = (await commit<{ id: string }>("max", "select create_conference($1, 'fall_co', 'FallCo 2026', 2026) as id", [us]))[0].id;
    expect((await db.query("select count(*)::int as n from conference_timeline_items where conference_id = $1", [id])).rows[0]).toEqual({ n: 0 });
    expect(await refused(async () => commit("max", "select seed_conference_plan($1)", [id]))).toBe(true);   // no start date yet
    await commit("max", "update conferences set starts_on = '2026-11-06', ends_on = '2026-11-08' where id = $1", [id]);
    expect(await refused(async () => q("nora", "select seed_conference_plan($1)", [id]))).toBe(true);
    expect((await commit<{ n: number }>("max", "select seed_conference_plan($1) as n", [id]))[0].n).toBe(33);   // 3 days + 30 items
    expect((await commit<{ n: number }>("max", "select seed_conference_plan($1) as n", [id]))[0].n).toBe(0);
  });

  it("everyone who sees the conference sees its identity and days; only the team sees the timeline", async () => {
    await commit("max", "update conferences set main_message = 'Own It', objective_cultural = 'One team' where id = $1", [conf]);
    expect(await q("ana", "select main_message from conferences where id = $1", [conf])).toEqual([{ main_message: "Own It" }]);
    expect(await q("ana", "select count(*)::int as n from conference_days where conference_id = $1", [conf])).toEqual([{ n: 4 }]);
    expect(await q("ana", "select count(*)::int as n from conference_timeline_items where conference_id = $1", [conf])).toEqual([{ n: 0 }]);
    expect(await q("nora", "select count(*)::int as n from conference_timeline_items where conference_id = $1", [conf])).toEqual([{ n: 0 }]);
    expect(await q("ben", "select count(*)::int as n from conference_timeline_items where conference_id = $1", [conf])).toEqual([{ n: 30 }]);
    expect(await q("mia", "select count(*)::int as n from conference_timeline_items where conference_id = $1", [conf])).toEqual([{ n: 30 }]);
    for (const who of ["pia", "lia", "owen"]) {
      expect(await q(who, "select count(*)::int as n from conference_days where conference_id = $1", [conf]), who).toEqual([{ n: 0 }]);
      expect(await q(who, "select count(*)::int as n from conference_timeline_items where conference_id = $1", [conf]), who).toEqual([{ n: 0 }]);
    }
  });

  it("the OC edits days and the timeline; only admins edit the identity", async () => {
    await commit("ben", "update conference_days set theme = 'Own your why' where conference_id = $1 and day_index = 1", [conf]);
    expect((await db.query("select theme from conference_days where conference_id = $1 and day_index = 1", [conf])).rows[0]).toEqual({ theme: "Own your why" });
    await commit("ben", "insert into conference_timeline_items (conference_id, title, track, owner_id) values ($1, 'Print badges', 'oc', $2)", [conf, u.ben]);
    await commit("ben", "update conference_timeline_items set done = true where conference_id = $1 and title = 'Budget'", [conf]);
    expect((await db.query("select done from conference_timeline_items where conference_id = $1 and title = 'Budget'", [conf])).rows[0]).toEqual({ done: true });
    // An OC member (not the OCP) can't change the identity: the update touches no rows.
    await commit("ben", "update conferences set main_message = 'Mine' where id = $1", [conf]);
    expect((await db.query("select main_message from conferences where id = $1", [conf])).rows[0]).toEqual({ main_message: "Own It" });
    // LC members and other MCs change nothing.
    for (const who of ["ana", "nora", "pia"]) {
      await commit(who, "update conference_days set theme = 'X' where conference_id = $1", [conf]);
      await commit(who, "delete from conference_timeline_items where conference_id = $1", [conf]);
      expect(await refused(async () => q(who, "insert into conference_timeline_items (conference_id, title) values ($1, 'X')", [conf])), who).toBe(true);
    }
    expect((await db.query("select count(*)::int as n from conference_timeline_items where conference_id = $1", [conf])).rows[0]).toEqual({ n: 31 });
    expect((await db.query("select count(*)::int as n from conference_days where conference_id = $1 and theme = 'X'", [conf])).rows[0]).toEqual({ n: 0 });
  });

  it("a timeline owner is on the OC or the MC, and rows never move to another conference", async () => {
    expect(await refused(async () => q("ben", "insert into conference_timeline_items (conference_id, title, owner_id) values ($1, 'X', $2)", [conf, u.ana]))).toBe(true);
    await commit("ben", "insert into conference_timeline_items (conference_id, title, owner_id) values ($1, 'Ask Mia', $2)", [conf, u.mia]);
    const other = await newConference();
    expect(await refused(async () => q("max", "update conference_timeline_items set conference_id = $2 where conference_id = $1 and title = 'Ask Mia'", [conf, other]))).toBe(true);
  });
});

describe("agenda: sessions and outlines", () => {
  let conf: string, day1: string, otherDay: string;
  let opening: string, other: string;

  const insertSession = (who: string, title: string, extra = "", params: unknown[] = []) =>
    commit<{ id: string }>(who, `insert into conference_sessions (conference_id, day_id, title, starts_at, ends_at${extra ? ", " + extra.split("=")[0] : ""})
      values ($1, $2, $3, '09:00', '10:00'${extra ? ", $4" : ""}) returning id`, [conf, day1, title, ...params]);

  beforeAll(async () => {
    conf = await newConference();
    // Ben runs the agenda; Sol is on the OC (logistics); Ana facilitates.
    for (const [who, key] of [["ben", "agenda"], ["sol", "logistics"]] as const) {
      const app = (await commit<{ id: string }>(who, "select apply_to_oc($1, $2) as id", [conf, await roleId(conf, key)]))[0].id;
      await commit("max", "select decide_oc_application($1, 'accepted')", [app]);
    }
    await commit("max", "insert into conference_members (conference_id, user_id, role) values ($1, $2, 'facilitator')", [conf, u.ana]);
    day1 = (await db.query<{ id: string }>("select id from conference_days where conference_id = $1 and day_index = 1", [conf])).rows[0].id;
    otherDay = (await db.query<{ id: string }>("select id from conference_days where conference_id <> $1 limit 1", [conf])).rows[0].id;
    opening = (await insertSession("ben", "Opening", "facilitator_1=", [u.ana]))[0].id;
    other = (await insertSession("max", "MCP Election"))[0].id;
  });

  it("admins and the Agenda role add sessions; other OC members, facilitators and LCs don't", async () => {
    for (const who of ["sol", "ana", "nora", "pia", "owen"]) {
      expect(await refused(async () => q(who, "insert into conference_sessions (conference_id, day_id, title, starts_at, ends_at) values ($1, $2, 'X', '11:00', '12:00')", [conf, day1])), who).toBe(true);
    }
    expect((await db.query("select count(*)::int as n from conference_sessions where conference_id = $1", [conf])).rows[0]).toEqual({ n: 2 });
  });

  it("the team sees the agenda and outlines; LCs and other MCs see nothing", async () => {
    await commit("ana", "insert into conference_session_blocks (session_id, starts_at, ends_at, topic) values ($1, '09:00', '09:50', 'Welcome'), ($1, '09:50', '10:00', 'Compulsory buffer')", [opening]);
    for (const who of ["max", "mia", "ben", "sol", "ana"]) {
      expect(await q(who, "select count(*)::int as n from conference_sessions where conference_id = $1", [conf]), who).toEqual([{ n: 2 }]);
      expect(await q(who, "select count(*)::int as n from conference_session_blocks where session_id = $1", [opening]), who).toEqual([{ n: 2 }]);
    }
    for (const who of ["nora", "pia", "lia", "owen"]) {
      expect(await q(who, "select count(*)::int as n from conference_sessions where conference_id = $1", [conf]), who).toEqual([{ n: 0 }]);
      expect(await q(who, "select count(*)::int as n from conference_session_blocks where session_id = $1", [opening]), who).toEqual([{ n: 0 }]);
      expect(await q(who, "select session_conference($1) as c", [opening]), who).toEqual([{ c: null }]);
    }
  });

  it("a facilitator edits their own session's content and outline, not other sessions or who facilitates", async () => {
    await commit("ana", "update conference_sessions set objective = 'Set the tone', ppt_done = true where id = $1", [opening]);
    expect((await db.query("select objective, ppt_done from conference_sessions where id = $1", [opening])).rows[0]).toEqual({ objective: "Set the tone", ppt_done: true });
    expect(await refused(async () => q("ana", "update conference_sessions set facilitator_1 = null where id = $1", [opening]))).toBe(true);
    expect(await refused(async () => q("ana", "update conference_sessions set facilitator_text = 'Someone' where id = $1", [opening]))).toBe(true);
    await commit("ana", "update conference_sessions set notes = 'mine now' where id = $1", [other]);
    expect(await refused(async () => q("ana", "insert into conference_session_blocks (session_id, starts_at, ends_at) values ($1, '09:00', '09:10')", [other]))).toBe(true);
    // Sol (OC, not agenda) edits nothing.
    await commit("sol", "update conference_sessions set title = 'Hijacked' where conference_id = $1", [conf]);
    await commit("sol", "delete from conference_session_blocks where session_id = $1", [opening]);
    expect((await db.query("select count(*)::int as n from conference_sessions where title = 'Hijacked' or notes = 'mine now'")).rows[0]).toEqual({ n: 0 });
    expect((await db.query("select count(*)::int as n from conference_session_blocks where session_id = $1", [opening])).rows[0]).toEqual({ n: 2 });
  });

  it("the Agenda role moves sessions and reassigns facilitators, but only to the team or the MC", async () => {
    await commit("ben", "update conference_sessions set starts_at = '10:00', ends_at = '11:30' where id = $1", [other]);
    await commit("ben", "update conference_sessions set facilitator_1 = $2, facilitator_2 = $3 where id = $1", [other, u.ana, u.mia]);
    expect((await db.query("select starts_at::text, facilitator_1, facilitator_2 from conference_sessions where id = $1", [other])).rows[0])
      .toEqual({ starts_at: "10:00:00", facilitator_1: u.ana, facilitator_2: u.mia });
    expect(await refused(async () => q("ben", "update conference_sessions set facilitator_2 = $2 where id = $1", [other, u.nora]))).toBe(true);
    expect(await refused(async () => q("ben", "update conference_sessions set day_id = $2 where id = $1", [other, otherDay]))).toBe(true);
    expect(await refused(async () => q("ben", "update conference_sessions set ends_at = '09:00' where id = $1", [other]))).toBe(true);
    await commit("ben", "delete from conference_sessions where id = $1", [other]);
    expect((await db.query("select count(*)::int as n from conference_sessions where id = $1", [other])).rows[0]).toEqual({ n: 0 });
  });
});

describe("registration, fees and feedback", () => {
  let conf: string;
  const reg: Record<string, string> = {};
  const register = (who: string, project: string, role = "Member", conference = conf) =>
    commit<{ id: string }>(who, "select register_for_conference($1, $2, $3, '+1 555 0100', 'Vegetarian', 'Asthma inhaler', 'M', 'Pat Example', '+1 555 0199') as id", [conference, project, role]);

  beforeAll(async () => {
    conf = await newConference("max", "planning");
    await commit("max", "update conferences set fee_amount = 100, service_charge_pct = 5 where id = $1", [conf]);
    // Fia (Finance) and Dex (Delegate Experience) are South members on the OC; Ben is on the OC (logistics).
    for (const n of ["fia", "dex"]) { u[n] = await createUser(db, n); await addMember(db, south, u[n]); }
    for (const [who, key] of [["ben", "logistics"], ["fia", "finance"], ["dex", "delegate_experience"]] as const) {
      const app = (await commit<{ id: string }>(who, "select apply_to_oc($1, $2) as id", [conf, await roleId(conf, key)]).catch(async () => {
        await commit("max", "update conferences set status = 'oc_open' where id = $1", [conf]);
        return commit<{ id: string }>(who, "select apply_to_oc($1, $2) as id", [conf, await roleId(conf, key)]);
      }))[0].id;
      await commit("max", "select decide_oc_application($1, 'accepted')", [app]);
    }
  });

  it("only members of a linked LC register, through their own LC, while registration is open", async () => {
    expect(await refused(async () => register("ana", north.id))).toBe(true);                  // not open yet
    await commit("max", "update conferences set status = 'registration_open' where id = $1", [conf]);
    expect(await refused(async () => register("ana", south.id))).toBe(true);                  // not her LC
    for (const [who, lc] of [["pia", north.id], ["lia", lisbon.id], ["owen", north.id]] as const) {
      expect(await refused(async () => register(who, lc)), who).toBe(true);
    }
    reg.ana = (await register("ana", north.id))[0].id;
    reg.nora = (await register("nora", north.id, "LCP"))[0].id;
    reg.sol = (await register("sol", south.id))[0].id;
    expect((await db.query("select fee_amount::text, fee_currency, fee_status, status from conference_registrations where id = $1", [reg.ana])).rows[0])
      .toEqual({ fee_amount: "105.00", fee_currency: "EUR", fee_status: "unpaid", status: "registered" });
  });

  it("the Summer LCP Conference takes LC presidents only", async () => {
    const summer = await newConference("max", "registration_open", "summer_lcp");
    expect(await refused(async () => register("ana", north.id, "Member", summer))).toBe(true);
    expect(await register("nora", north.id, "LCP", summer)).toHaveLength(1);
  });

  it("a delegate sees only their own registration and can't change the fee or status directly", async () => {
    expect((await q<{ id: string }>("ana", "select id from conference_registrations where conference_id = $1", [conf])).map((r) => r.id)).toEqual([reg.ana]);
    expect(await refused(async () => q("ana", "update conference_registrations set fee_status = 'paid' where id = $1", [reg.ana]))).toBe(true);
    expect(await refused(async () => q("ana", "insert into conference_registrations (conference_id, user_id, project_id, delegate_role) values ($1, $2, $3, 'Member')", [conf, u.ana, north.id]))).toBe(true);
    expect(await refused(async () => q("ana", "select set_registration_status($1, 'confirmed', 'paid')", [reg.ana]))).toBe(true);
  });

  it("admins, Finance and Delegate Experience see everything; the rest of the OC only names, LCs and dietary needs", async () => {
    for (const who of ["max", "mia", "fia", "dex"]) {
      expect(await q(who, "select count(*)::int as n from conference_registrations where conference_id = $1", [conf]), who).toEqual([{ n: 3 }]);
      const rows = await q<{ name: string; medical_notes: string; email: string }>(who, "select name, medical_notes, email from conference_delegates($1)", [conf]);
      expect(rows, who).toHaveLength(3);
      expect(rows.every((r) => r.medical_notes === "Asthma inhaler" && r.email), who).toBe(true);
    }
    expect(await q("ben", "select count(*)::int as n from conference_registrations where conference_id = $1", [conf])).toEqual([{ n: 0 }]);
    expect(await q("ben", "select * from conference_delegates($1)", [conf])).toEqual([]);
    const catering = await q<Record<string, unknown>>("ben", "select * from conference_catering($1)", [conf]);
    expect(catering).toHaveLength(3);
    expect(Object.keys(catering[0]).sort()).toEqual(["delegate_role", "dietary", "lc_name", "name"]);
    for (const who of ["ana", "nora", "pia", "owen"]) {
      expect(await q(who, "select * from conference_catering($1)", [conf]), who).toEqual([]);
      expect(await q(who, "select * from conference_delegates($1)", [conf]), who).toEqual([]);
    }
    expect(await q("pia", "select count(*)::int as n from conference_registrations where conference_id = $1", [conf])).toEqual([{ n: 0 }]);
  });

  it("an LCP sees their own LC's delegates with fee status, and covers their fees", async () => {
    const north_ = await q<{ name: string; fee_status: string; conference_id: string }>("nora", "select name, fee_status, conference_id from lc_conference_delegates($1) where conference_id = $2", [north.id, conf]);
    expect(north_.map((r) => r.name).sort()).toEqual(["ana", "nora"]);
    expect(await q("sam", "select * from lc_conference_delegates($1)", [north.id])).toEqual([]);
    expect(await q("ana", "select * from lc_conference_delegates($1)", [north.id])).toEqual([]);
    expect(await refused(async () => q("sam", "select cover_registration_fee($1)", [reg.ana]))).toBe(true);
    expect(await refused(async () => q("max", "select cover_registration_fee($1)", [reg.ana]))).toBe(true);
    await commit("nora", "select cover_registration_fee($1)", [reg.ana]);
    expect((await db.query("select fee_status from conference_registrations where id = $1", [reg.ana])).rows[0]).toEqual({ fee_status: "covered_lc" });
  });

  it("Finance records payments; the plain OC and delegates can't", async () => {
    expect(await refused(async () => q("ben", "select set_registration_status($1, null, 'paid')", [reg.sol]))).toBe(true);
    await commit("fia", "select set_registration_status($1, 'confirmed', 'paid')", [reg.sol]);
    expect((await db.query("select status, fee_status from conference_registrations where id = $1", [reg.sol])).rows[0]).toEqual({ status: "confirmed", fee_status: "paid" });
    expect(await refused(async () => q("sam", "select cover_registration_fee($1)", [reg.sol]))).toBe(true);   // already paid
  });

  it("cancelling and registering again starts over with a fresh fee", async () => {
    await commit("max", "update conferences set fee_amount = 200 where id = $1", [conf]);
    await commit("sol", "select cancel_my_registration($1)", [conf]);
    expect(await refused(async () => q("sol", "select cancel_my_registration($1)", [conf]))).toBe(true);
    await register("sol", south.id);
    expect((await db.query("select status, fee_amount::text from conference_registrations where id = $1", [reg.sol])).rows[0]).toEqual({ status: "registered", fee_amount: "210.00" });
    // Updating details keeps the fee.
    await commit("max", "update conferences set fee_amount = 300 where id = $1", [conf]);
    await register("sol", south.id, "Elect");
    expect((await db.query("select delegate_role, fee_amount::text from conference_registrations where id = $1", [reg.sol])).rows[0]).toEqual({ delegate_role: "Elect", fee_amount: "210.00" });
  });

  it("feedback: delegates and the team, once live, one per day; the team sees anonymous totals", async () => {
    const day1 = (await db.query<{ id: string }>("select id from conference_days where conference_id = $1 and day_index = 1", [conf])).rows[0].id;
    expect(await refused(async () => q("ana", "select submit_conference_feedback($1, 5, 'Great')", [day1]))).toBe(true);   // not live yet
    await commit("max", "update conferences set status = 'live' where id = $1", [conf]);
    await commit("ana", "select submit_conference_feedback($1, 5, 'Great')", [day1]);
    await commit("ana", "select submit_conference_feedback($1, 4, 'Great, long')", [day1]);       // replaces
    await commit("ben", "select submit_conference_feedback($1, 2)", [day1]);
    for (const who of ["owen", "sam", "pia"]) expect(await refused(async () => q(who, "select submit_conference_feedback($1, 1)", [day1])), who).toBe(true);
    expect(await q("ana", "select rating from conference_feedback where day_id = $1", [day1])).toEqual([{ rating: 4 }]);
    expect(await q("max", "select count(*)::int as n from conference_feedback where day_id = $1", [day1])).toEqual([{ n: 0 }]);   // no raw rows
    const summary = async (who: string) => (await q<{ day_index: number; responses: number; average_rating: string; comments: string[] | null }>(
      who, "select day_index, responses, average_rating::text, comments from conference_feedback_summary($1)", [conf])).find((r) => r.day_index === 1);
    expect(await summary("max")).toEqual({ day_index: 1, responses: 2, average_rating: "3.00", comments: ["Great, long"] });
    expect(await summary("ben")).toEqual({ day_index: 1, responses: 2, average_rating: "3.00", comments: null });
    expect(await summary("ana")).toBeUndefined();
  });
});
