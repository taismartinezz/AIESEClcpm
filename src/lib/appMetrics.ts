// App metrics for moderators: shape of app_metrics() and the target tiles.

export interface AppMetricsTotals {
  registered: number; new_7d: number; onboarded: number; dau: number; wau: number; mau: number;
  lcs: number; lcs_active: number; mcs: number; ratings: number; rating_avg: number | string | null; satisfied: number;
}
export interface AppMetricsData {
  generated_at: string;
  totals: AppMetricsTotals;
  weekly: { week: string; registered: number; new_users: number; active: number }[];
  retention: { cohort: string; size: number; weeks: number[] | null }[];
  features: { feature: string; users_7d: number; users_28d: number }[];
  lcs: { name: string; mc: string | null; members: number; active_7d: number; active_28d: number; last_active: string | null }[];
  comments: { rating: number; comment: string; at: string }[];
  /** Missing before migration 20261212003. */
  funnel?: AppMetricsFunnel;
}
export interface AppMetricsFunnel {
  registered: number; expa_connected: number; onboarded: number; returned: number; active_7d: number; stuck: number;
}

export interface FunnelStep { key: keyof AppMetricsFunnel; label: string; count: number; ofRegistered: number; lost: number }

/** The onboarding funnel as steps, each with its share of everyone registered and how many dropped since the step before. */
export function funnelSteps(f: AppMetricsFunnel): FunnelStep[] {
  const steps: [keyof AppMetricsFunnel, string][] = [
    ["registered", "Created an account"],
    ["expa_connected", "Signed in with EXPA"],
    ["onboarded", "Joined their LC or MC"],
    ["returned", "Came back another day"],
    ["active_7d", "Active this week"],
  ];
  return steps.map(([key, label], i) => ({
    key, label, count: f[key],
    ofRegistered: pct(f[key], f.registered),
    lost: i === 0 ? 0 : Math.max(0, f[steps[i - 1][0]] - f[key]),
  }));
}

export interface MetricTile { label: string; value: string; target?: string; met: boolean | null; note?: string }

const pct = (n: number, d: number) => (d > 0 ? n / d : 0);
const showPct = (x: number) => `${Math.round(x * 100)}%`;

/** First-month targets from the launch plan. */
export const TARGETS = { registered: 50, wau: 35, activeRate: 0.7, onboarding: 0.9, lcs: 5, satisfaction: 0.85 } as const;

/** The tiles at the top of the metrics page, each against its target (met is null when there's no data yet). */
export function metricTiles(t: AppMetricsTotals): MetricTile[] {
  const activeRate = pct(t.wau, t.registered);
  const onboarding = pct(t.onboarded, t.registered);
  const satisfaction = pct(t.satisfied, t.ratings);
  return [
    { label: "Registered users", value: String(t.registered), target: String(TARGETS.registered), met: t.registered >= TARGETS.registered, note: `${t.new_7d} new this week` },
    { label: "Weekly active users", value: String(t.wau), target: `${TARGETS.wau}+`, met: t.wau >= TARGETS.wau, note: `${t.dau} today · ${t.mau} in 28 days` },
    { label: "Active user rate", value: t.registered ? showPct(activeRate) : "-", target: showPct(TARGETS.activeRate), met: t.registered ? activeRate >= TARGETS.activeRate : null, note: t.registered ? undefined : "No users yet" },
    { label: "Onboarding completion", value: t.registered ? showPct(onboarding) : "-", target: showPct(TARGETS.onboarding), met: t.registered ? onboarding >= TARGETS.onboarding : null, note: t.registered ? `${t.onboarded} in an LC or MC` : "No users yet" },
    { label: "Participating LCs", value: String(t.lcs_active), target: `${TARGETS.lcs}+`, met: t.lcs_active >= TARGETS.lcs, note: `active this week, of ${t.lcs}` },
    {
      label: "User satisfaction", value: t.ratings ? showPct(satisfaction) : "-", target: `${showPct(TARGETS.satisfaction)}+`,
      met: t.ratings ? satisfaction >= TARGETS.satisfaction : null,
      note: t.ratings ? `${t.ratings} ratings · avg ${Number(t.rating_avg).toFixed(1)}/5` : "No ratings yet",
    },
  ];
}

const FEATURES: Record<string, string> = {
  dashboard: "Dashboard", tasks: "Tasks", chat: "Chat", reminders: "Reminders", scheduling: "Calendar", pipeline: "Pipeline",
  outreach: "Outreach", goals: "Goals", partners: "Partners", team: "Team", members: "Members", attendance: "Attendance",
  tabling: "Tabling", finance: "Finance", drive: "Drive", handover: "Handover", checkin: "Check-in", help: "Help",
  settings: "Settings", profile: "Profile", national: "National (MC)", conferences: "Conferences", plan: "Plan", routines: "Routines",
  compliance: "Compliance",
};
export const featureLabel = (f: string) => FEATURES[f] ?? f.charAt(0).toUpperCase() + f.slice(1).replace(/[-_]/g, " ");
