"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase } from "@/lib/supabase";
import { Button, ErrorText, Field, Modal, inputStyle, selectStyle } from "@/components/lc/ui";
import { AUDIENCES, ELEMENTS, MOODS, SESSION_KINDS, dayLabel, fromMinutes, toMinutes } from "@/lib/conferences";
import type { ConferenceDay } from "./IdentityPanels";
import type { ConferenceState } from "./useConference";

export interface Session {
  id: string; conference_id: string; day_id: string; title: string; starts_at: string; ends_at: string;
  kind: string; audience: string; room: string | null;
  facilitator_1: string | null; facilitator_2: string | null; facilitator_text: string | null;
  element: string | null; mood: string | null;
  outline_done: boolean; dry_run: boolean; ppt_done: boolean; wet_run: boolean; final_ppt_linked: boolean; needs_sent: boolean;
  slides_url: string | null; notes: string | null;
  objective: string | null; key_takeaways: string | null; methodology: string | null; materials: string | null;
}

export interface Agenda { days: ConferenceDay[]; sessions: Session[]; loaded: boolean; error: string | null }

/** Days and sessions of a conference. Bump `version` to reload. */
export function useAgenda(conferenceId: string, version: number): [Agenda, React.Dispatch<React.SetStateAction<Agenda>>] {
  const [agenda, setAgenda] = useState<Agenda>({ days: [], sessions: [], loaded: false, error: null });
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      supabase.from("conference_days").select("*").eq("conference_id", conferenceId).order("day_index"),
      supabase.from("conference_sessions").select("*").eq("conference_id", conferenceId).order("starts_at"),
    ]).then(([days, sessions]) => {
      if (cancelled) return;
      setAgenda({
        days: (days.data ?? []) as ConferenceDay[],
        sessions: ((sessions.data ?? []) as Session[]).map((s) => ({ ...s, starts_at: s.starts_at.slice(0, 5), ends_at: s.ends_at.slice(0, 5) })),
        loaded: true,
        error: days.error?.message ?? sessions.error?.message ?? null,
      });
    });
    return () => { cancelled = true; };
  }, [conferenceId, version]);
  return [agenda, setAgenda];
}

/** The agenda team (admins and the Agenda role) runs the agenda. */
export const managesAgenda = (state: ConferenceState) => state.access.admin || state.access.roleKey === "agenda";

/** Can this viewer edit this session (agenda team, or one of its facilitators)? */
export const editsSession = (state: ConferenceState, s: Session) =>
  managesAgenda(state) || (!!state.access.userId && (s.facilitator_1 === state.access.userId || s.facilitator_2 === state.access.userId));

/** "Ana Example & Ben Example", or the free-text name. */
export function facilitatorNames(s: Session, names: Map<string, string>): string {
  const people = [s.facilitator_1, s.facilitator_2].filter(Boolean).map((id) => names.get(id!) ?? "MC member");
  if (s.facilitator_text) people.push(s.facilitator_text);
  return people.join(" & ");
}

/** Black or white text, whichever reads better on `hex`. */
export function textOn(hex: string): string {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  return lum > 0.6 ? "#1B2733" : "#FFFFFF";
}

/** Create or edit a session's slot and basics. Facilitators can't reassign facilitators. */
export function SessionModal({ state, days, session, draft, onClose, onSaved }: {
  state: ConferenceState; days: ConferenceDay[]; session: Session | null;
  draft?: { day_id: string; starts_at: string }; onClose: () => void; onSaved: () => void;
}) {
  const c = state.conference!;
  const manage = managesAgenda(state);
  const canEdit = !session || editsSession(state, session);
  const startDefault = session?.starts_at ?? draft?.starts_at ?? "09:00";
  const [title, setTitle] = useState(session?.title ?? "");
  const [dayId, setDayId] = useState(session?.day_id ?? draft?.day_id ?? days[0]?.id ?? "");
  const [startsAt, setStartsAt] = useState(startDefault);
  const [endsAt, setEndsAt] = useState(session?.ends_at ?? fromMinutes(Math.min(toMinutes(startDefault) + 60, 24 * 60)));
  const [kind, setKind] = useState(session?.kind ?? "plenary");
  const [audience, setAudience] = useState(session?.audience ?? "all");
  const [room, setRoom] = useState(session?.room ?? "");
  const [f1, setF1] = useState(session?.facilitator_1 ?? "");
  const [f2, setF2] = useState(session?.facilitator_2 ?? "");
  const [fText, setFText] = useState(session?.facilitator_text ?? "");
  const [element, setElement] = useState(session?.element ?? "");
  const [mood, setMood] = useState(session?.mood ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const badTime = toMinutes(endsAt) <= toMinutes(startsAt);
  const team = state.people;

  async function save() {
    setBusy(true);
    setError(null);
    const row: Record<string, unknown> = {
      title: title.trim(), day_id: dayId, starts_at: startsAt, ends_at: endsAt, kind, audience, room: room.trim() || null,
      element: element || null, mood: mood || null,
    };
    if (manage) Object.assign(row, { facilitator_1: f1 || null, facilitator_2: f2 || null, facilitator_text: fText.trim() || null });
    const { error: err } = session
      ? await supabase.from("conference_sessions").update(row).eq("id", session.id)
      : await supabase.from("conference_sessions").insert({ ...row, conference_id: c.id });
    setBusy(false);
    if (err) { setError(err.message); return; }
    onSaved();
  }

  async function remove() {
    if (!session) return;
    setBusy(true);
    const { error: err } = await supabase.from("conference_sessions").delete().eq("id", session.id);
    setBusy(false);
    if (err) { setError(err.message); return; }
    onSaved();
  }

  return (
    <Modal title={session ? session.title : "Add a session"} onClose={onClose} width={560} footer={
      <>
        {session && manage && <Button variant="danger" onClick={() => void remove()} disabled={busy}>Delete</Button>}
        {session && <Link href={`/conferences/${c.id}/sessions/${session.id}`} style={{ fontSize: 13, color: "var(--color-navy)", alignSelf: "center", marginRight: "auto" }}>Open outline</Link>}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        {canEdit && <Button onClick={() => void save()} disabled={busy || !title.trim() || !dayId || badTime}>Save</Button>}
      </>
    }>
      <Field label="Title" htmlFor="ses-title"><input id="ses-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} style={inputStyle} /></Field>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 140px" }}>
          <Field label="Day" htmlFor="ses-day">
            <select id="ses-day" value={dayId} onChange={(e) => setDayId(e.target.value)} style={selectStyle} disabled={!manage}>
              {days.map((d) => <option key={d.id} value={d.id}>{dayLabel(d.day_index)}{d.theme ? ` · ${d.theme}` : ""}</option>)}
            </select>
          </Field>
        </div>
        <div style={{ flex: "1 1 100px" }}><Field label="Starts" htmlFor="ses-start"><input id="ses-start" type="time" step={900} value={startsAt} onChange={(e) => setStartsAt(e.target.value)} style={inputStyle} disabled={!manage} /></Field></div>
        <div style={{ flex: "1 1 100px" }}><Field label="Ends" htmlFor="ses-end" hint={badTime ? "Ends before it starts." : undefined}><input id="ses-end" type="time" step={900} value={endsAt} onChange={(e) => setEndsAt(e.target.value)} style={inputStyle} disabled={!manage} /></Field></div>
      </div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 160px" }}>
          <Field label="Kind" htmlFor="ses-kind">
            <select id="ses-kind" value={kind} onChange={(e) => setKind(e.target.value)} style={selectStyle}>
              {SESSION_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
          </Field>
        </div>
        <div style={{ flex: "1 1 160px" }}>
          <Field label="Audience" htmlFor="ses-audience" hint="Or a functional track, like fn:oGV.">
            <input id="ses-audience" list="ses-audiences" value={audience} maxLength={60} onChange={(e) => setAudience(e.target.value)} style={inputStyle} />
            <datalist id="ses-audiences">{AUDIENCES.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</datalist>
          </Field>
        </div>
      </div>
      <Field label="Room" htmlFor="ses-room"><input id="ses-room" value={room} maxLength={100} onChange={(e) => setRoom(e.target.value)} style={inputStyle} /></Field>
      {manage && (
        <>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            {([["Facilitator", f1, setF1, "ses-f1"], ["Second facilitator", f2, setF2, "ses-f2"]] as const).map(([label, value, set, id]) => (
              <div key={id} style={{ flex: "1 1 180px" }}>
                <Field label={label} htmlFor={id}>
                  <select id={id} value={value} onChange={(e) => set(e.target.value)} style={selectStyle}>
                    <option value="">Nobody</option>
                    {team.map((p) => <option key={p.user_id} value={p.user_id}>{p.name ?? "Someone"}</option>)}
                  </select>
                </Field>
              </div>
            ))}
          </div>
          <Field label="Or someone outside the team" htmlFor="ses-ftext" hint="Facilitators picked above must be on the conference team.">
            <input id="ses-ftext" value={fText} maxLength={200} onChange={(e) => setFText(e.target.value)} style={inputStyle} />
          </Field>
        </>
      )}
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 140px" }}>
          <Field label="Element" htmlFor="ses-element">
            <select id="ses-element" value={element} onChange={(e) => setElement(e.target.value)} style={selectStyle}>
              <option value="">-</option>
              {ELEMENTS.map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>)}
            </select>
          </Field>
        </div>
        <div style={{ flex: "1 1 140px" }}>
          <Field label="Mood" htmlFor="ses-mood">
            <select id="ses-mood" value={mood} onChange={(e) => setMood(e.target.value)} style={selectStyle}>
              <option value="">-</option>
              {MOODS.map((x) => <option key={x} value={x}>{x[0].toUpperCase() + x.slice(1)}</option>)}
            </select>
          </Field>
        </div>
      </div>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}
