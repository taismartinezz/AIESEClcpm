import { describe, expect, it } from "vitest";
import { featureLabel, funnelSteps, metricTiles, type AppMetricsTotals } from "@/lib/appMetrics";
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

describe("onboarding funnel", () => {
  it("gives each step its share of everyone and the drop since the step before", () => {
    const steps = funnelSteps({ registered: 50, expa_connected: 48, onboarded: 45, returned: 40, active_7d: 36, stuck: 3 });
    expect(steps.map((s) => [s.key, s.count, Math.round(s.ofRegistered * 100), s.lost])).toEqual([
      ["registered", 50, 100, 0], ["expa_connected", 48, 96, 2], ["onboarded", 45, 90, 3], ["returned", 40, 80, 5], ["active_7d", 36, 72, 4],
    ]);
  });

  it("copes with no users and never shows a negative drop", () => {
    const steps = funnelSteps({ registered: 0, expa_connected: 0, onboarded: 0, returned: 0, active_7d: 0, stuck: 0 });
    expect(steps.every((s) => s.ofRegistered === 0 && s.lost === 0)).toBe(true);
    // Active this week can exceed "came back" (people who joined today): no negative drop.
    expect(funnelSteps({ registered: 5, expa_connected: 5, onboarded: 5, returned: 1, active_7d: 4, stuck: 0 }).at(-1)!.lost).toBe(0);
  });
});
