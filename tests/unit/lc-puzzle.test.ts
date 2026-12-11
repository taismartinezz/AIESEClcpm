import { describe, it, expect } from "vitest";
import { homeLcFromExpa, rosterFromExpa, type ExpaProfile } from "@/lib/expa-profile";
import { asPuzzle, puzzleProgress, type LcPuzzle } from "@/lib/lcPuzzle";

const profile = (over: Partial<ExpaProfile>): ExpaProfile => ({
  fullName: "Test Person", firstName: "Test", photoUrl: null, lcId: null, lcName: null, mcName: null, positions: [], ...over,
});

describe("homeLcFromExpa", () => {
  it("is the home LC with its country, or nothing without one", () => {
    expect(homeLcFromExpa(profile({ lcId: "1500", lcName: "Cairo University", mcName: "Egypt" })))
      .toEqual({ expaId: "1500", name: "Cairo University", country: "EG" });
    expect(homeLcFromExpa(profile({}))).toBeNull();
  });
});

describe("rosterFromExpa", () => {
  it("finds positions in any shape, one per person with their highest role, skipping MC positions", () => {
    const data = { committee: { member_positions: { data: [
      { person: { id: 1, full_name: " Ana " }, role: { name: "LCP" }, function: { name: "" } },
      { person: { id: 2, full_name: "Ben" }, role: { name: "Member" }, function: { name: "Outgoing Global Volunteer" } },
      { person: { id: 2, full_name: "Ben" }, role: { name: "LCVP" }, function: { name: "oGV" } },
      { person: { id: 3, full_name: "Cy" }, role: { name: "Team Member" }, function: { name: "Marketing" } },
      { person: { id: 4, full_name: "Dee" }, role: { name: "MCVP" }, function: { name: "Finance" } },
      { person: null, role: { name: "Member" } },
    ] } } };
    expect(rosterFromExpa(data)).toEqual([
      { expaPersonId: "1", fullName: "Ana", role: "president", department: null },
      { expaPersonId: "2", fullName: "Ben", role: "vp", department: "ogv" },
      { expaPersonId: "3", fullName: "Cy", role: "member", department: "mkt" },
    ]);
  });

  it("is empty when GIS answered something else", () => {
    expect(rosterFromExpa(null)).toEqual([]);
    expect(rosterFromExpa({ committee: null })).toEqual([]);
  });
});

describe("puzzleProgress", () => {
  const base: LcPuzzle = {
    joined: 4, expected: 10, synced_at: null, president: "Ana", president_expected: "Ana", without_department: 0,
    departments: [{ id: "d", name: "oGV", color: "#000", vp: null, joined: 2, expected: 5, missing: [{ name: "X", role: "member" }, { name: "Y", role: "vp" }] }],
    missing_elsewhere: [{ name: "Z", role: "member" }], requests: [], can_manage: true,
  };

  it("the LCP's count: everyone EXPA lists minus who is still missing", () => {
    expect(puzzleProgress(base)).toEqual({ placed: 7, total: 10, pct: 70 });
  });

  it("others count members, capped at EXPA's total; without a roster just who joined", () => {
    const member = { ...base, joined: 12, missing_elsewhere: null, departments: base.departments.map((d) => ({ ...d, missing: null })) };
    expect(puzzleProgress(member)).toEqual({ placed: 10, total: 10, pct: 100 });
    expect(puzzleProgress({ ...base, expected: null })).toEqual({ placed: 4, total: null, pct: null });
  });
});

describe("asPuzzle", () => {
  it("accepts lc_puzzle()'s answer and nothing else", () => {
    expect(asPuzzle({ joined: 1, departments: [] })).toEqual({ joined: 1, departments: [] });
    for (const bad of [null, {}, [], "x", { joined: 1 }, { departments: [] }]) expect(asPuzzle(bad)).toBeNull();
  });
});
