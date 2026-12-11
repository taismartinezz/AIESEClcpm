"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Button, ErrorText, Field, Modal, Panel, inputStyle } from "@/components/lc/ui";
import { dayLabel } from "@/lib/conferences";
import { formatDay } from "@/lib/dates";
import type { ConferenceState } from "./useConference";

const area: React.CSSProperties = { ...inputStyle, height: "auto", padding: 10, resize: "vertical" };
const muted: React.CSSProperties = { fontSize: 13, color: "var(--color-secondary)", margin: 0 };

const OBJECTIVES = [
  { key: "objective_operational", label: "Operational" },
  { key: "objective_educational", label: "Educational" },
  { key: "objective_cultural", label: "Cultural" },
] as const;

/** Main message, audience insight and objectives. Everyone who sees the conference reads it; admins edit it. */
export function IdentityPanel({ state, onChanged }: { state: ConferenceState; onChanged: () => void }) {
  const c = state.conference!;
  const [editing, setEditing] = useState(false);
  const empty = !c.main_message && !c.audience_insight && OBJECTIVES.every((o) => !c[o.key]);

  return (
    <Panel tour="conference-identity" title="Identity"
      action={state.access.admin ? <Button variant="secondary" onClick={() => setEditing(true)}>Edit</Button> : undefined}>
      <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 12 }}>
        {empty ? (
          <p style={muted}>{state.access.admin ? "Set the main message, who it's for and the three objectives." : "The identity isn't set yet."}</p>
        ) : (
          <>
            {c.main_message && <p style={{ fontSize: 22, fontWeight: 800, color: "var(--color-navy)", margin: 0 }}>{c.main_message}</p>}
            {c.audience_insight && (
              <div>
                <h3 style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4, color: "var(--color-secondary)", margin: "0 0 4px" }}>Audience insight</h3>
                <p style={{ fontSize: 13, margin: 0, whiteSpace: "pre-wrap" }}>{c.audience_insight}</p>
              </div>
            )}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: 10 }}>
              {OBJECTIVES.map((o) => (
                <div key={o.key} style={{ border: "1px solid var(--color-border)", borderRadius: 8, padding: "10px 12px" }}>
                  <h3 style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4, color: "var(--color-secondary)", margin: "0 0 4px" }}>{o.label} objective</h3>
                  <p style={{ fontSize: 13, margin: 0, whiteSpace: "pre-wrap" }}>{c[o.key] || "-"}</p>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
      {editing && <EditIdentity state={state} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); onChanged(); }} />}
    </Panel>
  );
}

function EditIdentity({ state, onClose, onSaved }: { state: ConferenceState; onClose: () => void; onSaved: () => void }) {
  const c = state.conference!;
  const [form, setForm] = useState({
    main_message: c.main_message ?? "", audience_insight: c.audience_insight ?? "",
    objective_operational: c.objective_operational ?? "", objective_educational: c.objective_educational ?? "", objective_cultural: c.objective_cultural ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save() {
    setBusy(true);
    setError(null);
    const row = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim() || null]));
    const { error: err } = await supabase.from("conferences").update(row).eq("id", c.id);
    setBusy(false);
    if (err) { setError(err.message); return; }
    onSaved();
  }

  return (
    <Modal title="Conference identity" onClose={onClose} width={600} footer={
      <>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
      </>
    }>
      <Field label="Main message" htmlFor="id-message" hint="A few words everything else builds on, like “Own It”.">
        <input id="id-message" value={form.main_message} maxLength={200} onChange={set("main_message")} style={inputStyle} />
      </Field>
      <Field label="Audience insight" htmlFor="id-insight" hint="Who's coming, and what they need from this conference.">
        <textarea id="id-insight" rows={3} maxLength={4000} value={form.audience_insight} onChange={set("audience_insight")} style={area} />
      </Field>
      {OBJECTIVES.map((o) => (
        <Field key={o.key} label={`${o.label} objective`} htmlFor={`id-${o.key}`}>
          <textarea id={`id-${o.key}`} rows={2} maxLength={2000} value={form[o.key]} onChange={set(o.key)} style={area} />
        </Field>
      ))}
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

export interface ConferenceDay {
  id: string; conference_id: string; day_index: number; date: string | null;
  theme: string | null; focus: string | null; content: string | null; currents_track: string | null; key_message: string | null;
}

/** One card per day (day 0 is arrival). The OC and admins edit them. */
export function DaysPanel({ state, onChanged }: { state: ConferenceState; onChanged: () => void }) {
  const c = state.conference!;
  const canEdit = state.access.admin || state.access.member;
  const [days, setDays] = useState<ConferenceDay[] | null>(null);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<ConferenceDay | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    supabase.from("conference_days").select("*").eq("conference_id", c.id).order("day_index").then(({ data, error: err }) => {
      if (cancelled) return;
      setDays((data ?? []) as ConferenceDay[]);
      if (err) setError(err.message);
    });
    return () => { cancelled = true; };
  }, [c.id, version]);

  async function setUp() {
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.rpc("seed_conference_plan", { p_conference_id: c.id });
    setBusy(false);
    if (err) { setError(err.message); return; }
    setVersion((v) => v + 1);
    onChanged();
  }

  return (
    <Panel tour="conference-days" title="Days">
      <div style={{ padding: "12px 14px" }}>
        {days === null ? (
          <div className="animate-pulse" style={{ height: 90, borderRadius: 8, backgroundColor: "var(--color-dimmed-bg)" }} />
        ) : days.length === 0 ? (
          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
            <p style={muted}>{c.starts_on ? "No days yet." : "Days appear once the conference has dates."}</p>
            {state.access.admin && c.starts_on && (
              <Button onClick={() => void setUp()} disabled={busy}>Set up days and timeline</Button>
            )}
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 10 }}>
            {days.map((d) => (
              <article key={d.id} aria-label={dayLabel(d.day_index)} style={{ border: "1px solid var(--color-border)", borderRadius: 8, padding: "10px 12px", display: "flex", flexDirection: "column", gap: 4 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                  <strong style={{ fontSize: 13 }}>{dayLabel(d.day_index)}</strong>
                  {d.date && <span style={{ fontSize: 12, color: "var(--color-secondary)" }}>{formatDay(d.date)}</span>}
                  {canEdit && <button type="button" onClick={() => setEditing(d)} aria-label={`Edit ${dayLabel(d.day_index)}`}
                    style={{ marginLeft: "auto", fontSize: 12, color: "var(--color-navy)", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit" }}>Edit</button>}
                </div>
                {d.theme && <p style={{ fontSize: 15, fontWeight: 700, color: "var(--color-navy)", margin: 0 }}>{d.theme}</p>}
                {d.focus && <p style={{ fontSize: 12, margin: 0 }}><strong>Focus:</strong> {d.focus}</p>}
                {d.key_message && <p style={{ fontSize: 12, margin: 0 }}><strong>Key message:</strong> {d.key_message}</p>}
                {d.content && <p style={{ fontSize: 12, margin: 0, whiteSpace: "pre-wrap", color: "var(--color-secondary)" }}>{d.content}</p>}
                {d.currents_track && <p style={{ fontSize: 12, margin: 0 }}><strong>Currents:</strong> {d.currents_track}</p>}
                {!d.theme && !d.focus && !d.content && <p style={{ ...muted, fontSize: 12 }}>Nothing planned yet.</p>}
              </article>
            ))}
          </div>
        )}
        <ErrorText>{error}</ErrorText>
      </div>
      {editing && <EditDay day={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); setVersion((v) => v + 1); }} />}
    </Panel>
  );
}

function EditDay({ day, onClose, onSaved }: { day: ConferenceDay; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState({
    theme: day.theme ?? "", focus: day.focus ?? "", content: day.content ?? "", currents_track: day.currents_track ?? "", key_message: day.key_message ?? "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));

  async function save() {
    setBusy(true);
    setError(null);
    const row = Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim() || null]));
    const { error: err } = await supabase.from("conference_days").update(row).eq("id", day.id);
    setBusy(false);
    if (err) { setError(err.message); return; }
    onSaved();
  }

  return (
    <Modal title={dayLabel(day.day_index)} onClose={onClose} width={560} footer={
      <>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={() => void save()} disabled={busy}>{busy ? "Saving…" : "Save"}</Button>
      </>
    }>
      <Field label="Theme" htmlFor="day-theme"><input id="day-theme" value={form.theme} maxLength={200} onChange={set("theme")} style={inputStyle} /></Field>
      <Field label="Focus" htmlFor="day-focus"><textarea id="day-focus" rows={2} maxLength={2000} value={form.focus} onChange={set("focus")} style={area} /></Field>
      <Field label="Key message" htmlFor="day-key"><input id="day-key" value={form.key_message} maxLength={500} onChange={set("key_message")} style={inputStyle} /></Field>
      <Field label="Content" htmlFor="day-content"><textarea id="day-content" rows={3} maxLength={4000} value={form.content} onChange={set("content")} style={area} /></Field>
      <Field label="Currents track" htmlFor="day-currents" hint="What the current EBs do while elects are in their sessions.">
        <textarea id="day-currents" rows={2} maxLength={2000} value={form.currents_track} onChange={set("currents_track")} style={area} />
      </Field>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}
