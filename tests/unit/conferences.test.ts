import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  addDays, checkBlocks, defaultConferenceName, feeWithServiceCharge, isOverdue, layoutParallel, nextStatus, overlaps,
  TIMELINE_TEMPLATE, timelineDates, weekColumns,
} from "@/lib/conferences";

describe("conference names and statuses", () => {
  it("builds the default name", () => {
    expect(defaultConferenceName("wn_co", 2027)).toBe("WNCo 2027");
  });
  it("walks the status order and stops at done", () => {
    expect(nextStatus("draft")).toBe("oc_open");
    expect(nextStatus("live")).toBe("done");
    expect(nextStatus("done")).toBeNull();
  });
});

describe("timeline offsets", () => {
  it("offsets template items from the start date, across months", () => {
    expect(addDays("2027-03-01", -1)).toBe("2027-02-28");
    expect(timelineDates("2027-03-10", { from: -84, to: -70 })).toEqual({ starts_on: "2026-12-16", ends_on: "2026-12-30" });
    expect(timelineDates("2027-03-10", { from: 0, to: 3 })).toEqual({ starts_on: "2027-03-10", ends_on: "2027-03-13" });
  });
  it("matches the template the database seeds", () => {
    const sql = readFileSync("supabase/migrations/20261211003_conference_planning.sql", "utf8");
    const rows = [...sql.matchAll(/\('(\w+)', '((?:[^']|'')+)', (-?\d+), (-?\d+), \d+\)/g)]
      .map(([, track, title, from, to]) => ({ track, title: title.replace(/''/g, "'"), from: Number(from), to: Number(to) }));
    expect(rows).toEqual(TIMELINE_TEMPLATE.map(({ track, title, from, to }) => ({ track, title, from, to })));
  });
  it("never ends before it starts", () => {
    for (const item of TIMELINE_TEMPLATE) {
      const d = timelineDates("2027-03-10", item);
      expect(d.ends_on >= d.starts_on).toBe(true);
    }
  });
  it("flags overdue only when not done and past the end", () => {
    expect(isOverdue({ ends_on: "2027-01-01", done: false }, "2027-01-02")).toBe(true);
    expect(isOverdue({ ends_on: "2027-01-01", done: true }, "2027-01-02")).toBe(false);
    expect(isOverdue({ ends_on: "2027-01-02", done: false }, "2027-01-02")).toBe(false);
    expect(isOverdue({ ends_on: null, done: false }, "2027-01-02")).toBe(false);
  });
  it("lists week columns covering the range", () => {
    const weeks = weekColumns("2027-01-06", "2027-01-20");
    expect(weeks.length).toBeGreaterThanOrEqual(3);
    expect(weeks[0] <= "2027-01-06").toBe(true);
  });
});

describe("agenda layout", () => {
  const s = (id: string, starts_at: string, ends_at: string) => ({ id, starts_at, ends_at });
  it("detects overlaps but not back-to-back sessions", () => {
    expect(overlaps(s("a", "09:00", "10:00"), s("b", "09:30", "10:30"))).toBe(true);
    expect(overlaps(s("a", "09:00", "10:00"), s("b", "10:00", "11:00"))).toBe(false);
  });
  it("puts parallel sessions side by side", () => {
    const l = layoutParallel([s("a", "09:00", "10:00"), s("b", "09:00", "10:00"), s("c", "09:30", "11:00"), s("d", "11:00", "12:00")]);
    expect(l.get("a")).toEqual({ column: 0, columns: 3 });
    expect(l.get("b")).toEqual({ column: 1, columns: 3 });
    expect(l.get("c")).toEqual({ column: 2, columns: 3 });
    expect(l.get("d")).toEqual({ column: 0, columns: 1 });
  });
  it("reuses a freed column", () => {
    const l = layoutParallel([s("a", "09:00", "12:00"), s("b", "09:00", "10:00"), s("c", "10:00", "11:00")]);
    expect(l.get("c")).toEqual({ column: l.get("b")!.column, columns: 2 });
    expect(l.get("a")!.column).not.toBe(l.get("c")!.column);
  });
});

describe("session blocks", () => {
  const session = { starts_at: "09:00", ends_at: "10:00" };
  it("accepts blocks that fill the session and end with the buffer", () => {
    const r = checkBlocks(session, [
      { starts_at: "09:00", ends_at: "09:50", topic: "Content" },
      { starts_at: "09:50", ends_at: "10:00", topic: "Compulsory buffer" },
    ]);
    expect(r).toMatchObject({ minutes: 60, fits: true, endsWithBuffer: true, warnings: [] });
  });
  it("warns when blocks are short or the buffer is missing", () => {
    const r = checkBlocks(session, [{ starts_at: "09:00", ends_at: "09:45", topic: "Content" }]);
    expect(r.fits).toBe(false);
    expect(r.warnings).toHaveLength(2);
  });
  it("says nothing for a session without blocks", () => {
    expect(checkBlocks(session, []).warnings).toEqual([]);
  });
});

describe("fees", () => {
  it("adds the service charge and rounds to cents", () => {
    expect(feeWithServiceCharge(120, 5)).toBe(126);
    expect(feeWithServiceCharge(99.99, 3.5)).toBe(103.49);
    expect(feeWithServiceCharge(50, null)).toBe(50);
    expect(feeWithServiceCharge(null, 5)).toBeNull();
  });
});
