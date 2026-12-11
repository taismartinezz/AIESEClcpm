"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { Button, ErrorText, Field, Panel, inputStyle } from "@/components/lc/ui";
import { STATUSES, nextStatus, statusLabel, type ConferenceStatus } from "@/lib/conferences";
import { formatDay } from "@/lib/dates";
import type { ConferenceState } from "./useConference";
import { DaysPanel, IdentityPanel } from "./IdentityPanels";

/** The conference at a glance; admins move its status along and edit its details. */
export default function OverviewTab({ state, onChanged }: { state: ConferenceState; onChanged: () => void }) {
  const c = state.conference!;
  const { admin } = state.access;
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function setStatus(status: ConferenceStatus) {
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.from("conferences").update({ status }).eq("id", c.id);
    setBusy(false);
    if (err) { setError(err.message); return; }
    onChanged();
  }

  const next = nextStatus(c.status);
  const row = (label: string, value: string | null | undefined) => (
    <div style={{ display: "flex", gap: 12, fontSize: 13, padding: "6px 0", borderTop: "1px solid var(--color-border)" }}>
      <span style={{ width: 110, color: "var(--color-secondary)", flexShrink: 0 }}>{label}</span>
      <span style={{ color: "var(--color-body)" }}>{value || "-"}</span>
    </div>
  );

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Panel tour="conference-status" title="Status">
        <div style={{ padding: "12px 14px" }}>
          <ol aria-label="Conference status" style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexWrap: "wrap", gap: 6 }}>
            {STATUSES.map((s) => {
              const current = s.id === c.status;
              return (
                <li key={s.id} aria-current={current ? "step" : undefined}
                  style={{ fontSize: 12, fontWeight: current ? 700 : 500, padding: "4px 10px", borderRadius: 999,
                    backgroundColor: current ? "var(--color-navy)" : "var(--color-navy-dim)", color: current ? "#fff" : "var(--color-navy)" }}>
                  {s.label}
                </li>
              );
            })}
          </ol>
          {admin && next && (
            <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
              <Button onClick={() => void setStatus(next)} disabled={busy}>Move to {statusLabel(next)}</Button>
              <select aria-label="Set status" value={c.status} onChange={(e) => void setStatus(e.target.value as ConferenceStatus)} disabled={busy}
                style={{ ...inputStyle, width: "auto", height: 36 }}>
                {STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
              </select>
            </div>
          )}
          <ErrorText>{error}</ErrorText>
        </div>
      </Panel>

      <IdentityPanel state={state} onChanged={onChanged} />
      <DaysPanel state={state} onChanged={onChanged} />

      <Panel title="Details" action={admin && !editing ? <Button variant="secondary" onClick={() => setEditing(true)}>Edit</Button> : undefined}>
        <div style={{ padding: "4px 14px 10px" }}>
          {editing ? <EditDetails state={state} onDone={() => { setEditing(false); onChanged(); }} /> : (
            <>
              {row("Dates", c.starts_on ? `${formatDay(c.starts_on)}${c.ends_on && c.ends_on !== c.starts_on ? ` – ${formatDay(c.ends_on)}` : ""}` : null)}
              {row("Venue", c.venue)}
              {row("OC", `${state.people.filter((p) => p.role !== "facilitator").length} people`)}
            </>
          )}
        </div>
      </Panel>
    </div>
  );
}

function EditDetails({ state, onDone }: { state: ConferenceState; onDone: () => void }) {
  const c = state.conference!;
  const [name, setName] = useState(c.name);
  const [startsOn, setStartsOn] = useState(c.starts_on ?? "");
  const [endsOn, setEndsOn] = useState(c.ends_on ?? "");
  const [venue, setVenue] = useState(c.venue ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save() {
    setBusy(true);
    const { error: err } = await supabase.from("conferences").update({
      name: name.trim(), starts_on: startsOn || null, ends_on: endsOn || null, venue: venue.trim() || null,
    }).eq("id", c.id);
    setBusy(false);
    if (err) { setError(err.message); return; }
    onDone();
  }

  return (
    <div style={{ paddingTop: 10 }}>
      <Field label="Name" htmlFor="ov-name"><input id="ov-name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} style={inputStyle} /></Field>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 140px" }}><Field label="Starts" htmlFor="ov-start"><input id="ov-start" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} style={inputStyle} /></Field></div>
        <div style={{ flex: "1 1 140px" }}><Field label="Ends" htmlFor="ov-end"><input id="ov-end" type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} style={inputStyle} /></Field></div>
      </div>
      <Field label="Venue" htmlFor="ov-venue"><input id="ov-venue" value={venue} maxLength={200} onChange={(e) => setVenue(e.target.value)} style={inputStyle} /></Field>
      <div style={{ display: "flex", gap: 8 }}>
        <Button onClick={() => void save()} disabled={busy || !name.trim()}>Save</Button>
        <Button variant="secondary" onClick={onDone}>Cancel</Button>
      </div>
      <ErrorText>{error}</ErrorText>
    </div>
  );
}
