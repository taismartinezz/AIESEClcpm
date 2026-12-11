"use client";

import { useState } from "react";
import Link from "next/link";
import { Panel, selectStyle } from "@/components/lc/ui";
import { PROGRESS_FLAGS, SESSION_KINDS, dayLabel, sessionKind, sessionProgress, toMinutes } from "@/lib/conferences";
import { facilitatorNames, useAgenda } from "./agenda";
import type { ConferenceState } from "./useConference";

// Logistics slots (breaks, meals…) have nothing to prepare.
const PREPPED = new Set(["plenary", "lead", "functional", "capacity_building", "planning", "special_event", "chair"]);

/** Every session's prep progress, with filters and each facilitator's load. */
export default function SessionsTab({ state }: { state: ConferenceState }) {
  const c = state.conference!;
  const [agenda] = useAgenda(c.id, 0);
  const [day, setDay] = useState("");
  const [kind, setKind] = useState("");
  const [who, setWho] = useState("");
  const [pending, setPending] = useState(false);
  const names = new Map(state.people.map((p) => [p.user_id, p.name ?? "Someone"]));
  const days = new Map(agenda.days.map((d) => [d.id, d]));

  const prepped = agenda.sessions.filter((s) => PREPPED.has(s.kind));
  const rows = prepped
    .filter((s) => (!day || s.day_id === day) && (!kind || s.kind === kind) && (!who || s.facilitator_1 === who || s.facilitator_2 === who) && (!pending || sessionProgress(s) < 1))
    .sort((a, b) => (days.get(a.day_id)?.day_index ?? 0) - (days.get(b.day_id)?.day_index ?? 0) || a.starts_at.localeCompare(b.starts_at));
  const overall = prepped.length ? prepped.reduce((n, s) => n + sessionProgress(s), 0) / prepped.length : 0;

  const load = new Map<string, { sessions: number; minutes: number; progress: number }>();
  for (const s of prepped) for (const id of [s.facilitator_1, s.facilitator_2]) {
    if (!id) continue;
    const l = load.get(id) ?? { sessions: 0, minutes: 0, progress: 0 };
    l.sessions += 1;
    l.minutes += toMinutes(s.ends_at) - toMinutes(s.starts_at);
    l.progress += sessionProgress(s);
    load.set(id, l);
  }

  const bar = (value: number, label: string) => (
    <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value * 100)}
      style={{ height: 6, borderRadius: 3, backgroundColor: "var(--color-dimmed-bg)", overflow: "hidden", minWidth: 60 }}>
      <div style={{ width: `${value * 100}%`, height: "100%", backgroundColor: value === 1 ? "#00C16E" : "var(--color-navy)" }} />
    </div>
  );
  const th: React.CSSProperties = { textAlign: "left", padding: "8px 10px", fontSize: 11, color: "var(--color-secondary)", fontWeight: 700, whiteSpace: "nowrap" };
  const td: React.CSSProperties = { padding: "8px 10px", verticalAlign: "top" };

  if (!agenda.loaded) return <div className="animate-pulse" style={{ height: 200, borderRadius: 10, backgroundColor: "var(--color-dimmed-bg)" }} />;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Panel tour="conference-sessions" title={`Sessions (${prepped.length})`}>
        <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 13, fontWeight: 600, whiteSpace: "nowrap" }}>Prep {Math.round(overall * 100)}% done</span>
            <div style={{ flex: 1 }}>{bar(overall, "Overall prep")}</div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <select aria-label="Day" value={day} onChange={(e) => setDay(e.target.value)} style={{ ...selectStyle, width: "auto", height: 36 }}>
              <option value="">All days</option>
              {agenda.days.map((d) => <option key={d.id} value={d.id}>{dayLabel(d.day_index)}</option>)}
            </select>
            <select aria-label="Kind" value={kind} onChange={(e) => setKind(e.target.value)} style={{ ...selectStyle, width: "auto", height: 36 }}>
              <option value="">All kinds</option>
              {SESSION_KINDS.filter((k) => PREPPED.has(k.id)).map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
            </select>
            <select aria-label="Facilitator" value={who} onChange={(e) => setWho(e.target.value)} style={{ ...selectStyle, width: "auto", height: 36 }}>
              <option value="">Everyone</option>
              {[...load.keys()].map((id) => <option key={id} value={id}>{names.get(id) ?? "MC member"}</option>)}
            </select>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
              <input type="checkbox" checked={pending} onChange={(e) => setPending(e.target.checked)} /> Not ready only
            </label>
          </div>
          {rows.length === 0 ? (
            <p style={{ fontSize: 13, color: "var(--color-secondary)", margin: 0 }}>{prepped.length ? "No sessions match." : "No sessions yet. Add them on the Agenda tab."}</p>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                <thead><tr><th style={th}>Session</th><th style={th}>When</th><th style={th}>Facilitators</th>{PROGRESS_FLAGS.map((f) => <th key={f.key} style={{ ...th, textAlign: "center" }}>{f.label}</th>)}<th style={th}>Progress</th></tr></thead>
                <tbody>
                  {rows.map((s) => (
                    <tr key={s.id} style={{ borderTop: "1px solid var(--color-border)" }}>
                      <td style={td}>
                        <Link href={`/conferences/${c.id}/sessions/${s.id}`} style={{ fontWeight: 600, color: "var(--color-navy)" }}>{s.title}</Link>
                        <span style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color: "var(--color-secondary)" }}>
                          <span aria-hidden style={{ width: 8, height: 8, borderRadius: 2, backgroundColor: sessionKind(s.kind).color }} />{sessionKind(s.kind).label}
                        </span>
                      </td>
                      <td style={{ ...td, whiteSpace: "nowrap" }}>{dayLabel(days.get(s.day_id)?.day_index ?? 0)} · {s.starts_at}</td>
                      <td style={td}>{facilitatorNames(s, names) || <span style={{ color: "var(--color-secondary)" }}>Nobody yet</span>}</td>
                      {PROGRESS_FLAGS.map((f) => <td key={f.key} style={{ ...td, textAlign: "center" }} aria-label={`${f.label}: ${s[f.key] ? "done" : "not yet"}`}>{s[f.key] ? "✓" : "·"}</td>)}
                      <td style={{ ...td, minWidth: 90 }}>{bar(sessionProgress(s), `${s.title} progress`)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </Panel>

      <Panel tour="conference-facilitator-load" title="Facilitator load">
        <div style={{ padding: "8px 14px 12px" }}>
          {load.size === 0 ? (
            <p style={{ fontSize: 13, color: "var(--color-secondary)", margin: 0 }}>No facilitators assigned yet.</p>
          ) : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead><tr><th style={th}>Facilitator</th><th style={th}>Sessions</th><th style={th}>Time on stage</th><th style={th}>Prep</th></tr></thead>
              <tbody>
                {[...load.entries()].sort((a, b) => b[1].minutes - a[1].minutes).map(([id, l]) => (
                  <tr key={id} style={{ borderTop: "1px solid var(--color-border)" }}>
                    <td style={td}>{names.get(id) ?? "MC member"}</td>
                    <td style={td}>{l.sessions}</td>
                    <td style={td}>{Math.floor(l.minutes / 60)}h {String(l.minutes % 60).padStart(2, "0")}m</td>
                    <td style={{ ...td, minWidth: 90 }}>{bar(l.progress / l.sessions, `${names.get(id) ?? "MC member"} prep`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Panel>
    </div>
  );
}
