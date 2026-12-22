import { describe, it, expect } from "vitest";
import { writeFailure } from "@/lib/db-write";

describe("writeFailure", () => {
  it("passes when rows came back", () => {
    expect(writeFailure({ data: [{ id: "1" }], error: null })).toBeNull();
  });
  it("reports the database error", () => {
    expect(writeFailure({ data: null, error: { message: "boom" } })).toBe("boom");
  });
  it("treats no rows as refused (what RLS does)", () => {
    expect(writeFailure({ data: [], error: null })).toMatch(/permission/);
    expect(writeFailure({ data: null, error: null }, "nope")).toBe("nope");
  });
});
