import { describe, expect, it } from "vitest";
import { featureLabel, metricTiles, type AppMetricsTotals } from "@/lib/appMetrics";
import { featureFor } from "@/hooks/useActivityTracking";

const totals = (over: Partial<AppMetricsTotals> = {}): AppMetricsTotals => ({
  registered: 50, new_7d: 5, onboarded: 45, dau: 10, wau: 35, mau: 40, lcs: 6, lcs_active: 5, mcs: 1, ratings: 20, rating_avg: 4.2, satisfied: 17, ...over,
});

describe("metric tiles", () => {
  it("marks each target met or not", () => {
    const t = metricTiles(totals());
    expect(t.map((x) => [x.label, x.value, x.met])).toEqual([
      ["Registered users", "50", true], ["Weekly active users", "35", true], ["Active user rate", "70%", true],
      ["Onboarding completion", "90%", true], ["Participating LCs", "5", true], ["User satisfaction", "85%", true],
    ]);
    expect(metricTiles(totals({ registered: 49, onboarded: 40, wau: 20, lcs_active: 2, satisfied: 10 })).map((x) => x.met)).toEqual([false, false, false, false, false, false]);
  });
  it("shows no verdict before there's data", () => {
    const t = metricTiles(totals({ registered: 0, onboarded: 0, wau: 0, ratings: 0, satisfied: 0, rating_avg: null }));
    expect(t.find((x) => x.label === "Active user rate")).toMatchObject({ value: "-", met: null });
    expect(t.find((x) => x.label === "User satisfaction")).toMatchObject({ value: "-", met: null, note: "No ratings yet" });
  });
});

describe("activity sections", () => {
  it("maps paths to sections without ids", () => {
    expect(featureFor("/")).toBe("dashboard");
    expect(featureFor("/tasks/123")).toBe("tasks");
    expect(featureFor("/mc")).toBe("national");
    expect(featureFor("/conferences/abc/sessions/def")).toBe("conferences");
    expect(featureFor("/123")).toBe("other");
    expect(featureLabel("scheduling")).toBe("Calendar");
    expect(featureLabel("new-thing")).toBe("New thing");
  });
});
