// Conferences: FallCo, WNCo, SpringCo and the Summer LCP Conference, run by an
// MC with an OC (supabase/migrations/20261211002_conferences.sql and after).
// Labels, and the pure helpers the pages and tests share. Client-safe.

export type ConferenceKind = "fall_co" | "wn_co" | "spring_co" | "summer_lcp";
export type ConferenceStatus = "draft" | "oc_open" | "planning" | "registration_open" | "live" | "done";
export type ApplicationStatus = "applied" | "shortlisted" | "interview" | "accepted" | "rejected" | "withdrawn";

export const KINDS: { id: ConferenceKind; label: string; short: string; note?: string }[] = [
  { id: "fall_co", label: "FallCo", short: "FallCo" },
  { id: "wn_co", label: "WNCo (Winter National Conference)", short: "WNCo" },
  { id: "spring_co", label: "SpringCo", short: "SpringCo" },
  { id: "summer_lcp", label: "Summer LCP Conference", short: "Summer LCP", note: "Delegates are LCPs only." },
];
export const kindLabel = (k: string) => KINDS.find((x) => x.id === k)?.short ?? k;

export const STATUSES: { id: ConferenceStatus; label: string }[] = [
  { id: "draft", label: "Draft" },
  { id: "oc_open", label: "OC applications open" },
  { id: "planning", label: "Planning" },
  { id: "registration_open", label: "Registration open" },
  { id: "live", label: "Live" },
  { id: "done", label: "Done" },
];
export const statusLabel = (s: string) => STATUSES.find((x) => x.id === s)?.label ?? s;
/** The status after this one, for the "next step" button. */
export function nextStatus(s: ConferenceStatus): ConferenceStatus | null {
  const i = STATUSES.findIndex((x) => x.id === s);
  return i >= 0 && i < STATUSES.length - 1 ? STATUSES[i + 1].id : null;
}

export const APPLICATION_STATUSES: { id: ApplicationStatus; label: string }[] = [
  { id: "applied", label: "Applied" },
  { id: "shortlisted", label: "Shortlisted" },
  { id: "interview", label: "Interview" },
  { id: "accepted", label: "Accepted" },
  { id: "rejected", label: "Not selected" },
  { id: "withdrawn", label: "Withdrawn" },
];
export const applicationLabel = (s: string) => APPLICATION_STATUSES.find((x) => x.id === s)?.label ?? s;

/** "WNCo 2027": the default name for a new conference. */
export function defaultConferenceName(kind: ConferenceKind, year: number): string {
  return `${kindLabel(kind)} ${year}`;
}

// ── Dates ────────────────────────────────────────────────────────────────────

/** YYYY-MM-DD plus `days` (UTC, so no time-zone drift). */
export function addDays(isoDay: string, days: number): string {
  const d = new Date(`${isoDay}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Today as YYYY-MM-DD in the viewer's time zone. */
export function localToday(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
}

/** "Arrival" for day 0, then "Day 1", "Day 2"… */
export const dayLabel = (index: number) => (index === 0 ? "Arrival" : `Day ${index}`);

/** Whole days from `a` to `b` (YYYY-MM-DD). */
export function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

// ── Prep timeline (phase 2) ─────────────────────────────────────────────────

export type TimelineTrack = "agenda" | "oc" | "venue" | "icomm";

export interface TimelineTemplateItem {
  track: TimelineTrack;
  title: string;
  /** Days relative to the conference's first day (negative: before it). */
  from: number;
  to: number;
}

// From the conference sheet. Mirrors _seed_conference_timeline() in
// supabase/migrations/20261211003_conference_planning.sql (a unit test checks it).
export const TIMELINE_TEMPLATE: TimelineTemplateItem[] = [
  { track: "agenda", title: "Realization pre-meeting",        from: -84, to: -84 },
  { track: "agenda", title: "Budget",                         from: -84, to: -70 },
  { track: "agenda", title: "Session allocation",             from: -70, to: -56 },
  { track: "agenda", title: "Delegate applications",          from: -56, to: -21 },
  { track: "agenda", title: "Session outlines",               from: -49, to: -28 },
  { track: "agenda", title: "Dry runs",                       from: -28, to: -14 },
  { track: "agenda", title: "PPTs",                           from: -21, to: -10 },
  { track: "agenda", title: "Wet runs with AM",               from: -10, to: -5 },
  { track: "agenda", title: "Session needs",                  from: -14, to: -7 },
  { track: "agenda", title: "Chair dry run",                  from: -5,  to: -3 },
  { track: "agenda", title: "CT meeting",                     from: -2,  to: -2 },
  { track: "agenda", title: "Equipment check",                from: -1,  to: -1 },
  { track: "agenda", title: "Realization post-meeting",       from: 7,   to: 7 },
  { track: "agenda", title: "Conference output release",      from: 7,   to: 14 },
  { track: "oc",     title: "OC meetings",                    from: -84, to: -1 },
  { track: "oc",     title: "General prep",                   from: -56, to: -7 },
  { track: "oc",     title: "Sugar cubes",                    from: -21, to: -7 },
  { track: "oc",     title: "Badges",                         from: -14, to: -5 },
  { track: "oc",     title: "Merch",                          from: -42, to: -14 },
  { track: "venue",  title: "Pay venue, round 1",             from: -70, to: -63 },
  { track: "venue",  title: "Pay venue, round 2",             from: -21, to: -14 },
  { track: "venue",  title: "Rooming",                        from: -14, to: -5 },
  { track: "venue",  title: "Info email",                     from: -7,  to: -5 },
  { track: "icomm",  title: "Registration open",              from: -56, to: -56 },
  { track: "icomm",  title: "IG stories",                     from: -56, to: 0 },
  { track: "icomm",  title: "Feed post",                      from: -49, to: -49 },
  { track: "icomm",  title: "Carousel",                       from: -35, to: -35 },
  { track: "icomm",  title: "Reels",                          from: -28, to: -7 },
  { track: "icomm",  title: "Video",                          from: -14, to: -14 },
  { track: "icomm",  title: "Takeover",                       from: 0,   to: 3 },
];

export const TRACK_LABELS: Record<string, string> = { agenda: "Agenda", oc: "OC", venue: "Venue", icomm: "iComm" };
export const trackLabel = (t: string) => TRACK_LABELS[t] ?? t.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase());

/** A template item's dates for a conference starting on `start`. */
export function timelineDates(start: string, item: { from: number; to: number }): { starts_on: string; ends_on: string } {
  return { starts_on: addDays(start, item.from), ends_on: addDays(start, Math.max(item.from, item.to)) };
}

/** Not done and its end date has passed. */
export function isOverdue(item: { ends_on: string | null; done: boolean }, today: string): boolean {
  return !item.done && !!item.ends_on && item.ends_on < today;
}

/** Monday-start weeks covering [from, to]: the Gantt's columns. */
export function weekColumns(from: string, to: string): string[] {
  const dow = new Date(`${from}T00:00:00Z`).getUTCDay();
  let w = addDays(from, -((dow + 6) % 7));
  const out: string[] = [];
  while (w <= to && out.length < 104) { out.push(w); w = addDays(w, 7); }
  return out;
}

// ── Agenda (phase 3) ────────────────────────────────────────────────────────

export const SESSION_KINDS: { id: string; label: string; color: string }[] = [
  { id: "plenary",           label: "Plenary",            color: "#037EF3" },
  { id: "lead",              label: "Lead",               color: "#7552CC" },
  { id: "functional",        label: "Functional",         color: "#0CB9C1" },
  { id: "capacity_building", label: "Capacity building",  color: "#00C16E" },
  { id: "planning",          label: "Planning",           color: "#FFC845" },
  { id: "special_event",     label: "Special event",      color: "#F85A40" },
  { id: "break",             label: "Break",              color: "#B0B7C3" },
  { id: "roll_call",         label: "Roll call",          color: "#8A94A6" },
  { id: "chair",             label: "Chair",              color: "#0A8F96" },
  { id: "meal",              label: "Meal",               color: "#D9A441" },
  { id: "rest",              label: "Rest",               color: "#C9CED6" },
];
export const sessionKind = (k: string) => SESSION_KINDS.find((x) => x.id === k) ?? SESSION_KINDS[0];

export const AUDIENCES: { id: string; label: string }[] = [
  { id: "all", label: "Everyone" },
  { id: "elects", label: "Elects" },
  { id: "currents", label: "Currents" },
  { id: "lcp", label: "LCPs" },
  { id: "lcvp_e", label: "LCVP elects" },
  { id: "lcvp_c", label: "LCVP currents" },
];
export const audienceLabel = (a: string) => AUDIENCES.find((x) => x.id === a)?.label ?? (a.startsWith("fn:") ? a.slice(3) : a);

export const ELEMENTS = ["water", "earth", "air", "fire"] as const;
export const MOODS = ["endorphin", "serotonin", "oxytocin", "dopamine"] as const;

export const PROGRESS_FLAGS: { key: "outline_done" | "dry_run" | "ppt_done" | "wet_run" | "final_ppt_linked" | "needs_sent"; label: string }[] = [
  { key: "outline_done", label: "Outline" },
  { key: "dry_run", label: "Dry run" },
  { key: "ppt_done", label: "PPT" },
  { key: "wet_run", label: "Wet run" },
  { key: "final_ppt_linked", label: "Final PPT" },
  { key: "needs_sent", label: "Needs sent" },
];
/** Share of a session's prep done, 0–1. */
export function sessionProgress(s: Partial<Record<(typeof PROGRESS_FLAGS)[number]["key"], boolean | null>>): number {
  return PROGRESS_FLAGS.filter((f) => s[f.key]).length / PROGRESS_FLAGS.length;
}

/** "08:15" or "08:15:00" → minutes since midnight. */
export function toMinutes(t: string): number {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + (m || 0);
}
/** Minutes since midnight → "08:15". 24:00 stays 24:00. */
export function fromMinutes(n: number): string {
  return `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
}

export interface Timed { id: string; starts_at: string; ends_at: string }

/**
 * Side-by-side layout for one day: sessions that overlap in time share the
 * width, each in its own column. Returns, per session, its column and how
 * many columns its overlapping group has.
 */
export function layoutParallel<T extends Timed>(sessions: T[]): Map<string, { column: number; columns: number }> {
  const sorted = [...sessions].sort((a, b) => toMinutes(a.starts_at) - toMinutes(b.starts_at) || toMinutes(a.ends_at) - toMinutes(b.ends_at));
  const out = new Map<string, { column: number; columns: number }>();
  let group: { s: T; column: number }[] = [];
  let groupEnd = -1;
  const flush = () => {
    const columns = Math.max(1, ...group.map((g) => g.column + 1));
    for (const g of group) out.set(g.s.id, { column: g.column, columns });
    group = [];
  };
  for (const s of sorted) {
    const start = toMinutes(s.starts_at), end = toMinutes(s.ends_at);
    if (group.length && start >= groupEnd) { flush(); groupEnd = -1; }
    // First column free at this start.
    const busy = new Set(group.filter((g) => toMinutes(g.s.ends_at) > start).map((g) => g.column));
    let column = 0;
    while (busy.has(column)) column++;
    group.push({ s, column });
    groupEnd = Math.max(groupEnd, end);
  }
  if (group.length) flush();
  return out;
}

/** Do two time ranges overlap (touching ends don't)? */
export function overlaps(a: { starts_at: string; ends_at: string }, b: { starts_at: string; ends_at: string }): boolean {
  return toMinutes(a.starts_at) < toMinutes(b.ends_at) && toMinutes(b.starts_at) < toMinutes(a.ends_at);
}

/** The minute-by-minute outline's checks: does it fill the session, and end on the buffer? */
export function checkBlocks(
  session: { starts_at: string; ends_at: string },
  blocks: { starts_at: string; ends_at: string; topic: string | null }[],
): { minutes: number; sessionMinutes: number; fits: boolean; endsWithBuffer: boolean; warnings: string[] } {
  const sessionMinutes = toMinutes(session.ends_at) - toMinutes(session.starts_at);
  const minutes = blocks.reduce((n, b) => n + Math.max(0, toMinutes(b.ends_at) - toMinutes(b.starts_at)), 0);
  const ordered = [...blocks].sort((a, b) => toMinutes(a.starts_at) - toMinutes(b.starts_at));
  const last = ordered[ordered.length - 1];
  const endsWithBuffer = !!last && /buffer/i.test(last.topic ?? "");
  const warnings: string[] = [];
  if (blocks.length && minutes !== sessionMinutes) {
    warnings.push(minutes < sessionMinutes
      ? `The blocks add up to ${minutes} min; the session is ${sessionMinutes} min.`
      : `The blocks add up to ${minutes} min, more than the session's ${sessionMinutes} min.`);
  }
  if (blocks.length && !endsWithBuffer) warnings.push("End with the compulsory buffer.");
  return { minutes, sessionMinutes, fits: minutes === sessionMinutes, endsWithBuffer, warnings };
}

// ── Registration (phase 4) ──────────────────────────────────────────────────

export const FEE_STATUSES: { id: "unpaid" | "paid" | "covered_lc" | "scholarship"; label: string }[] = [
  { id: "unpaid", label: "Unpaid" },
  { id: "paid", label: "Paid" },
  { id: "covered_lc", label: "Covered by LC" },
  { id: "scholarship", label: "Scholarship" },
];
export const feeLabel = (s: string) => FEE_STATUSES.find((x) => x.id === s)?.label ?? s;

/** The fee with the service charge, rounded to cents. */
export function feeWithServiceCharge(amount: number | null, servicePct: number | null): number | null {
  if (amount == null) return null;
  return Math.round(amount * (1 + (servicePct ?? 0) / 100) * 100) / 100;
}

export const DELEGATE_ROLES = ["LCP", "LCVP", "Member", "Elect", "Current", "MC", "Alumni"] as const;
