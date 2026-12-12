// Preview sample data for Conferences: a fictional demo MC running a fictional
// "WNCo 2027". Every person here is made up; emails use example.com.

import { TIMELINE_TEMPLATE, timelineDates } from "@/lib/conferences";
import type { Row, Tables } from "./data";

export const PREVIEW_MC_ID = "40000000-0000-4000-8000-000000000001";
export const PREVIEW_CONFERENCE_ID = "41000000-0000-4000-8000-000000000001";

const cid = (prefix: number, n: number) => `${prefix}000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

/** YYYY-MM-DD, `days` from `start`. */
const plus = (start: string, days: number) => {
  const d = new Date(`${start}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

export const OC_ROLE_TEMPLATE = [
  { key: "ocp", title: "OCP", description: "Leads the OC with the MC.", seats: 1 },
  { key: "agenda", title: "Agenda / Content", description: "Builds the agenda and supports facilitators.", seats: 2 },
  { key: "logistics", title: "Logistics & Venue", description: "Venue, rooming, transport and equipment.", seats: 2 },
  { key: "icomm", title: "iComm", description: "Communication before and during the conference.", seats: 2 },
  { key: "delegate_experience", title: "Delegate Experience", description: "Registration, delegate care and energy.", seats: 2 },
  { key: "finance", title: "Finance", description: "Budget, fees and payments.", seats: 1 },
  { key: "partnerships", title: "Partnerships", description: "Partners and sponsors.", seats: 1 },
];

export function ocRolesFor(conferenceId: string, idFor: (i: number) => string): Row[] {
  return OC_ROLE_TEMPLATE.map((r, i) => ({ id: idFor(i), conference_id: conferenceId, ...r, sort_order: i + 1, created_at: new Date().toISOString() }));
}

/** The demo MC and WNCo 2027, starting about two months from `now`. */
export function buildPreviewConferences(now: Date, lc: string, me: string): Tables {
  const iso = now.toISOString();
  const start = plus(now.toISOString().slice(0, 10), 60);
  const conf = PREVIEW_CONFERENCE_ID;
  const mcs = [{ id: PREVIEW_MC_ID, name: "Demo MC (sample data)", member_code: "DEMOMC01", lc_code: "DEMOLC01", term_start: null, country_code: null, created_by: me, created_at: iso }];
  const mc_members = [{ mc_id: PREVIEW_MC_ID, user_id: me, role: "member", joined_at: iso }];
  const conferences = [{
    id: conf, mc_id: PREVIEW_MC_ID, kind: "wn_co", name: "WNCo 2027", edition_year: 2027, starts_on: start, ends_on: plus(start, 3),
    venue: "Lakeside Conference Hotel (fictional)", project_id: lc, status: "registration_open", created_by: me, created_at: iso, updated_at: iso,
    main_message: "Own It",
    audience_insight: "Elects arrive full of ideas and unsure of their role; currents are tired and need to pass the torch well.",
    objective_operational: "Every LC leaves with a signed term plan and a handover date.",
    objective_educational: "Elects can explain the OD model and set goals for their term.",
    objective_cultural: "Elects and currents leave as one national team.",
    fee_amount: 120, fee_currency: "EUR", service_charge_pct: 5, payment_deadline: plus(start, -14),
  }];
  const conference_oc_roles = ocRolesFor(conf, (i) => cid(42, i + 1));
  const roleId = (key: string) => conference_oc_roles.find((r) => r.key === key)!.id as string;

  // Fictional OC members and applicants (not LC members of the demo LC).
  const people = [
    { id: cid(43, 1), name: "Tamsin Okafor-Reyes" },
    { id: cid(43, 2), name: "Jonah Vasquez-Lindqvist" },
    { id: cid(43, 3), name: "Ilse Marchetti" },
    { id: cid(43, 4), name: "Kofi Brennan" },
    { id: cid(43, 5), name: "Wren Takahashi" },
  ];
  const conference_members = [
    { conference_id: conf, user_id: people[0].id, role: "ocp", oc_role_id: roleId("ocp"), created_at: iso, name: people[0].name, lc_name: "Demo LC (sample data)" },
    { conference_id: conf, user_id: people[1].id, role: "oc", oc_role_id: roleId("agenda"), created_at: iso, name: people[1].name, lc_name: "Demo LC (sample data)" },
  ];
  const app = (n: number, who: number, role: string, status: string, motivation: string) => ({
    id: cid(44, n), conference_id: conf, oc_role_id: roleId(role), second_role_id: null, user_id: people[who].id, project_id: lc,
    motivation, experience: "Organised two LC conferences.", availability: "Evenings and weekends", answers: {},
    status, reviewer_notes: null, decided_by: null, decided_at: status === "applied" ? null : iso, created_at: iso,
    applicant_name: people[who].name, lc_name: "Demo LC (sample data)",
  });
  const conference_oc_applications = [
    app(1, 0, "ocp", "accepted", "I want to give elects the start I never had."),
    app(2, 1, "agenda", "accepted", "Sessions are my favourite part of any conference."),
    app(3, 2, "logistics", "shortlisted", "I run our LC's events and love a good spreadsheet."),
    app(4, 3, "icomm", "applied", "I'd like to tell the conference's story on Instagram."),
    app(5, 4, "delegate_experience", "interview", "I want every delegate to feel welcome from day 0."),
  ];
  const conference_days = [
    { theme: "Arrival", focus: "Check-in, rooming and a welcome dinner.", key_message: null, content: null, currents_track: null },
    { theme: "Own your why", focus: "Why AIESEC, why this role, why now.", key_message: "Your term starts with your why.", content: "Opening, MCP Election, Go with US.", currents_track: "Reflection on their own term." },
    { theme: "Own your role", focus: "What an EB does and how an LC works.", key_message: "Know your role, then grow it.", content: "OD Model, functional tracks, Strategic Thinking.", currents_track: "Handover prep with their elects." },
    { theme: "Own your term", focus: "Plans, goals and passing the torch.", key_message: "Leave with a plan you believe in.", content: "Planning, Passing the Torch, Closing.", currents_track: "Passing the Torch." },
  ].map((d, i) => ({ id: cid(45, i + 1), conference_id: conf, day_index: i, date: plus(start, i), ...d, created_at: iso }));
  const today = now.toISOString().slice(0, 10);
  const conference_timeline_items = TIMELINE_TEMPLATE.map((t, i) => {
    const dates = timelineDates(start, t);
    // Past items are done, except the budget: left overdue so the chart shows it.
    const done = dates.ends_on < today && t.title !== "Budget";
    return { id: cid(46, i + 1), conference_id: conf, track: t.track, title: t.title, ...dates, owner_id: t.track === "agenda" ? people[1].id : t.track === "oc" ? people[0].id : null, done, sort_order: i + 1, created_at: iso };
  });
  const flags = (n: number) => ({
    outline_done: n > 0, dry_run: n > 1, ppt_done: n > 2, wet_run: n > 3, final_ppt_linked: n > 4, needs_sent: n > 5,
  });
  const ses = (n: number, day: number, title: string, starts_at: string, ends_at: string, kind: string, extra: Partial<Row> = {}, prep = 0) => ({
    id: cid(47, n), conference_id: conf, day_id: cid(45, day + 1), title, starts_at, ends_at, kind, audience: "all", room: kind === "functional" ? null : "Main hall",
    facilitator_1: null, facilitator_2: null, facilitator_text: null, element: null, mood: null, slides_url: null, notes: null,
    objective: null, key_takeaways: null, methodology: null, materials: null, ...flags(prep), created_at: iso, updated_at: iso, ...extra,
  });
  const conference_sessions = [
    ses(1, 1, "Opening", "09:00", "10:00", "plenary", { facilitator_1: people[0].id, element: "fire", mood: "endorphin",
      objective: "Set the tone: this is the start of their term, and they own it.", key_takeaways: "Why this conference matters.\nWhat Own It means.",
      methodology: "Energiser, story, the three days at a glance." }, 4),
    ses(2, 1, "MCP Election", "10:15", "12:30", "special_event", { facilitator_text: "Chair team (sample)" }, 2),
    ses(3, 1, "Lunch", "12:30", "13:30", "meal"),
    ses(4, 1, "Go with US", "13:30", "15:00", "lead", { facilitator_1: people[1].id, element: "water", mood: "oxytocin" }, 3),
    ses(5, 1, "Break", "15:00", "15:30", "break"),
    ses(6, 1, "Functional: oGV", "15:30", "17:00", "functional", { audience: "fn:oGV", facilitator_1: people[1].id }, 1),
    ses(7, 1, "Functional: iGT", "15:30", "17:00", "functional", { audience: "fn:iGT" }, 0),
    ses(8, 1, "Functional: TM", "15:30", "17:00", "functional", { audience: "fn:TM" }, 0),
    ses(9, 2, "OD Model", "09:00", "10:30", "capacity_building", { facilitator_1: people[0].id, facilitator_2: people[1].id, element: "earth", mood: "serotonin" }, 2),
    ses(10, 2, "Strategic Thinking", "11:00", "12:30", "capacity_building", { facilitator_1: people[1].id }, 1),
    ses(11, 2, "Lunch", "12:30", "13:30", "meal"),
    ses(12, 3, "Passing the Torch", "10:00", "12:00", "special_event", { audience: "currents", facilitator_1: people[0].id, mood: "oxytocin" }, 5),
    ses(13, 3, "Closing", "16:00", "17:00", "plenary", { facilitator_1: people[0].id, element: "fire", mood: "dopamine" }, 6),
  ];
  const conference_session_blocks = [
    { id: cid(48, 1), session_id: cid(47, 1), starts_at: "09:00", ends_at: "09:10", topic: "Energiser", method: "Whole room", notes: null, sort_order: 0, created_at: iso },
    { id: cid(48, 2), session_id: cid(47, 1), starts_at: "09:10", ends_at: "09:35", topic: "Why we're here", method: "Story", notes: null, sort_order: 1, created_at: iso },
    { id: cid(48, 3), session_id: cid(47, 1), starts_at: "09:35", ends_at: "09:50", topic: "The three days", method: "Slides", notes: null, sort_order: 2, created_at: iso },
    { id: cid(48, 4), session_id: cid(47, 1), starts_at: "09:50", ends_at: "10:00", topic: "Compulsory buffer", method: null, notes: null, sort_order: 3, created_at: iso },
  ];
  // Fictional delegates (example.com addresses). Three come from the demo LC, so its LCP sees them.
  const otherLc = "Sample LC North (sample data)";
  const delegate = (n: number, name: string, fromDemoLc: boolean, role: string, dietary: string | null, fee_status: string, status = "registered") => ({
    id: cid(49, n), conference_id: conf, user_id: cid(50, n), project_id: fromDemoLc ? lc : cid(51, 1), delegate_role: role,
    phone: `+1 555 01${String(n).padStart(2, "0")}`, dietary, medical_notes: n === 3 ? "Carries an inhaler" : null, tshirt_size: ["S", "M", "L"][n % 3],
    emergency_contact_name: "Sample Contact", emergency_contact_phone: "+1 555 0199", fee_amount: 126, fee_currency: "EUR", fee_status, status,
    created_at: iso, updated_at: iso,
    // Preview-only display fields (the database joins these in).
    name, email: `${name.split(" ")[0].toLowerCase()}@example.com`, lc_name: fromDemoLc ? "Demo LC (sample data)" : otherLc,
  });
  const conference_registrations = [
    delegate(1, "Avery Lindqvist-Moreau", true, "LCP", "Vegetarian", "covered_lc", "confirmed"),
    delegate(2, "Bastian Oyelaran", true, "Elect", null, "unpaid"),
    delegate(3, "Cleo Varga-Hollis", true, "LCVP", "vegan", "paid", "confirmed"),
    delegate(4, "Dario Fennimore", false, "LCP", "Halal", "paid", "confirmed"),
    delegate(5, "Esme Kowalczyk-Reid", false, "Elect", "Vegan", "unpaid"),
    delegate(6, "Finn Aldana", false, "Current", "No", "scholarship", "confirmed"),
    delegate(7, "Gaia Thorvaldsen", false, "Member", "Gluten free", "unpaid", "waitlist"),
  ];
  return {
    mcs, mc_members, conferences, conference_oc_roles, conference_members, conference_oc_applications, conference_days, conference_timeline_items,
    conference_sessions, conference_session_blocks, conference_registrations, conference_feedback: [],
  } as Tables;
}
