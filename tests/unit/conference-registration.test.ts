import { describe, expect, it } from "vitest";
import { countBy, dietaryKey, dietarySummary, feeTotals, formatMoney, type Delegate } from "@/lib/conferenceRegistration";

const d = (fee_status: string, fee_amount: number | string | null, status = "registered", extra: Partial<Delegate> = {}): Delegate => ({
  registration_id: Math.random().toString(), user_id: "u", name: "Casey Example", email: "casey@example.com", lc_name: "LC North",
  delegate_role: "Member", phone: null, dietary: null, medical_notes: null, tshirt_size: null, emergency_contact_name: null,
  emergency_contact_phone: null, fee_amount, fee_currency: "EUR", fee_status, status, created_at: "2027-01-01", ...extra,
});

describe("registration summaries", () => {
  it("counts by key, largest first", () => {
    expect(countBy([{ lc: "B" }, { lc: "A" }, { lc: "B" }], (r) => r.lc)).toEqual([{ key: "B", count: 2 }, { key: "A", count: 1 }]);
  });

  it("groups dietary needs regardless of case and spacing, and leaves out none", () => {
    expect(dietaryKey("  vegan ")).toBe("Vegan");
    expect(dietaryKey("NONE")).toBe("None");
    expect(dietaryKey(null)).toBe("None");
    expect(dietarySummary([{ dietary: "vegan" }, { dietary: "Vegan" }, { dietary: "no" }, { dietary: "Halal" }]))
      .toEqual([{ key: "Vegan", count: 2 }, { key: "Halal", count: 1 }]);
  });

  it("totals fees by status, skipping cancelled delegates", () => {
    expect(feeTotals([d("paid", 105), d("paid", "105.50"), d("covered_lc", 100), d("unpaid", 105), d("unpaid", 99.99), d("unpaid", 500, "cancelled"), d("scholarship", null)]))
      .toEqual({ paid: 210.5, covered: 100, scholarship: 0, unpaid: 204.99, unpaidCount: 2 });
  });

  it("formats money in the conference currency", () => {
    expect(formatMoney(105, "EUR")).toMatch(/105[.,]00/);
    expect(formatMoney("12.5", "ZZZ")).toMatch(/12[.,]50/);
  });
});
