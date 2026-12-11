"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Button, ErrorText, Field, Modal, Panel, inputStyle, selectStyle } from "@/components/lc/ui";
import { TRACK_LABELS, addDays, daysBetween, isOverdue, localToday, trackLabel, weekColumns } from "@/lib/conferences";
import { formatDay } from "@/lib/dates";
import type { ConferenceState } from "./useConference";

export interface TimelineItem {
  id: string; conference_id: string; track: string; title: string;
  starts_on: string | null; ends_on: string | null; owner_id: string | null; done: boolean; sort_order: number;
}

const TRACKS = [...Object.keys(TRACK_LABELS), "custom"];
const WEEK = 34;          // px per week column
const LABEL = 220;        // px for the item titles

/** The OC's prep plan: a Gantt by week, grouped by track (a list on small screens). */
export default function TimelineTab({ state }: { state: ConferenceState }) {
  const c = state.conference!;
  const [items, setItems] = useState<TimelineItem[] | null>(null);
  const [version, setVersion] = useState(0);
  const [editing, setEditing] = useState<TimelineItem | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const today = localToday();
  const reload = () => setVersion((v) => v + 1);

  useEffect(() => {
    let cancelled = false;
    supabase.from("conference_timeline_items").select("*").eq("conference_id", c.id).order("sort_order").order("starts_on").then(({ data, error: err }) => {
      if (cancelled) return;
      setItems((data ?? []) as TimelineItem[]);
      if (err) setError(err.message);
    });
    return () => { cancelled = true; };
  }, [c.id, version]);

  const owners = new Map(state.people.map((p) => [p.user_id, p.name ?? "Someone"]));
  const groups = useMemo(() => {
    const list = items ?? [];
    return TRACKS.map((t) => ({ track: t, items: list.filter((i) => i.track === t) })).filter((g) => g.items.length > 0);
  }, [items]);

  async function toggleDone(item: TimelineItem) {
    setItems((list) => list?.map((i) => (i.id === item.id ? { ...i, done: !i.done } : i)) ?? null);
    const { error: err } = await supabase.from("conference_timeline_items").update({ done: !item.done }).eq("id", item.id);
    if (err) { setError(err.message); reload(); }
  }

  const overdue = (items ?? []).filter((i) => isOverdue(i, today)).length;
  const done = (items ?? []).filter((i) => i.done).length;

  return (
    <Panel tour="conference-timeline" title="Timeline" action={<Button onClick={() => setEditing("new")}>Add item</Button>}>
      <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 12 }}>
        <ErrorText>{error}</ErrorText>
        {items === null ? (
          <div className="animate-pulse" style={{ height: 160, borderRadius: 8, backgroundColor: "var(--color-dimmed-bg)" }} />
        ) : items.length === 0 ? (
          <p style={{ fontSize: 13, color: "var(--color-secondary)", margin: 0 }}>
            Nothing planned yet. {c.starts_on ? "Add items, or set up the template from Overview → Days." : "Set the conference dates first; the timeline counts back from them."}
          </p>
        ) : (
          <>
            <p style={{ fontSize: 13, margin: 0 }}>
              {done} of {items.length} done{overdue > 0 && <> · <strong style={{ color: "var(--color-danger, #C0392B)" }}>{overdue} overdue</strong></>}
            </p>
            <div className="hidden md:block"><Gantt groups={groups} today={today} conferenceStart={c.starts_on} owners={owners} onOpen={setEditing} /></div>
            <div className="md:hidden"><TimelineList groups={groups} today={today} owners={owners} onOpen={setEditing} onToggle={toggleDone} /></div>
          </>
        )}
      </div>
      {editing && (
        <EditItem conferenceId={c.id} item={editing === "new" ? null : editing} people={state.people.map((p) => ({ id: p.user_id, name: p.name ?? "Someone" }))}
          defaultStart={c.starts_on} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />
      )}
    </Panel>
  );
}

type Groups = { track: string; items: TimelineItem[] }[];

function Gantt({ groups, today, conferenceStart, owners, onOpen }: {
  groups: Groups; today: string; conferenceStart: string | null; owners: Map<string, string>; onOpen: (i: TimelineItem) => void;
}) {
  const dated = groups.flatMap((g) => g.items).filter((i) => i.starts_on);
  if (dated.length === 0) return <p style={{ fontSize: 13, color: "var(--color-secondary)" }}>Add dates to items to see them on the chart.</p>;
  const from = dated.reduce((m, i) => (i.starts_on! < m ? i.starts_on! : m), dated[0].starts_on!);
  const to = dated.reduce((m, i) => ((i.ends_on ?? i.starts_on!) > m ? (i.ends_on ?? i.starts_on!) : m), dated[0].ends_on ?? dated[0].starts_on!);
  const weeks = weekColumns(from, to);
  const origin = weeks[0];
  const width = weeks.length * WEEK;
  const x = (day: string) => (daysBetween(origin, day) / 7) * WEEK;
  const marker = (day: string | null, color: string, label: string) =>
    day && day >= origin && day <= addDays(weeks[weeks.length - 1], 6) ? (
      <div aria-hidden title={label} style={{ position: "absolute", top: 0, bottom: 0, left: LABEL + x(day), width: 2, backgroundColor: color, opacity: 0.6, pointerEvents: "none" }} />
    ) : null;

  return (
    <div style={{ overflowX: "auto", border: "1px solid var(--color-border)", borderRadius: 8 }}>
      <div role="table" aria-label="Timeline chart" style={{ position: "relative", minWidth: LABEL + width }}>
        <div role="row" style={{ display: "flex", borderBottom: "1px solid var(--color-border)", position: "sticky", top: 0, backgroundColor: "var(--color-surface)" }}>
          <div role="columnheader" style={{ width: LABEL, flexShrink: 0, fontSize: 11, fontWeight: 700, padding: "6px 10px", color: "var(--color-secondary)" }}>Week of</div>
          {weeks.map((w) => (
            <div key={w} role="columnheader" style={{ width: WEEK, flexShrink: 0, fontSize: 10, padding: "6px 0", textAlign: "center", color: "var(--color-secondary)", borderLeft: "1px solid var(--color-border)" }}>
              {Number(w.slice(8))}/{Number(w.slice(5, 7))}
            </div>
          ))}
        </div>
        {groups.map((g) => (
          <div key={g.track} role="rowgroup" aria-label={trackLabel(g.track)}>
            <div role="row" style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4, padding: "8px 10px 4px", color: "var(--color-navy)", backgroundColor: "var(--color-canvas)" }}>
              <span role="rowheader">{trackLabel(g.track)}</span>
            </div>
            {g.items.map((i) => {
              const late = isOverdue(i, today);
              const end = i.ends_on ?? i.starts_on;
              return (
                <div key={i.id} role="row" style={{ display: "flex", alignItems: "center", height: 30, borderTop: "1px solid var(--color-border)" }}>
                  <button type="button" role="rowheader" onClick={() => onOpen(i)} title={i.owner_id ? `Owner: ${owners.get(i.owner_id) ?? "Someone"}` : undefined}
                    style={{ width: LABEL, flexShrink: 0, textAlign: "left", fontSize: 12, padding: "0 10px", background: "none", border: "none", cursor: "pointer", fontFamily: "inherit",
                      whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", textDecoration: i.done ? "line-through" : undefined,
                      color: late ? "var(--color-danger, #C0392B)" : "var(--color-body)", fontWeight: late ? 700 : 500 }}>
                    {i.title}
                  </button>
                  <div role="cell" style={{ position: "relative", width, height: "100%" }}>
                    {i.starts_on && end && (
                      <button type="button" onClick={() => onOpen(i)}
                        aria-label={`${i.title}: ${formatDay(i.starts_on)}${end !== i.starts_on ? ` to ${formatDay(end)}` : ""}${i.done ? ", done" : late ? ", overdue" : ""}`}
                        style={{ position: "absolute", top: 7, height: 16, left: x(i.starts_on), width: Math.max(8, ((daysBetween(i.starts_on, end) + 1) / 7) * WEEK),
                          borderRadius: 4, border: "none", cursor: "pointer", padding: 0,
                          backgroundColor: i.done ? "var(--color-border)" : late ? "var(--color-danger, #C0392B)" : "var(--color-navy)" }} />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ))}
        {marker(today, "var(--color-danger, #C0392B)", "Today")}
        {marker(conferenceStart, "var(--color-navy)", "Conference starts")}
      </div>
    </div>
  );
}

function TimelineList({ groups, today, owners, onOpen, onToggle }: {
  groups: Groups; today: string; owners: Map<string, string>; onOpen: (i: TimelineItem) => void; onToggle: (i: TimelineItem) => void;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {groups.map((g) => (
        <section key={g.track} aria-label={trackLabel(g.track)}>
          <h3 style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.4, color: "var(--color-navy)", margin: "0 0 6px" }}>{trackLabel(g.track)}</h3>
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            {g.items.map((i) => {
              const late = isOverdue(i, today);
              return (
                <li key={i.id} style={{ display: "flex", gap: 10, alignItems: "flex-start", border: "1px solid var(--color-border)", borderRadius: 8, padding: "8px 10px",
                  borderColor: late ? "var(--color-danger, #C0392B)" : "var(--color-border)" }}>
                  <input type="checkbox" checked={i.done} onChange={() => onToggle(i)} aria-label={`${i.title} done`} style={{ marginTop: 3, width: 18, height: 18 }} />
                  <button type="button" onClick={() => onOpen(i)} style={{ flex: 1, textAlign: "left", background: "none", border: "none", padding: 0, cursor: "pointer", fontFamily: "inherit" }}>
                    <span style={{ display: "block", fontSize: 14, fontWeight: 600, textDecoration: i.done ? "line-through" : undefined }}>{i.title}</span>
                    <span style={{ display: "block", fontSize: 12, color: late ? "var(--color-danger, #C0392B)" : "var(--color-secondary)" }}>
                      {i.starts_on ? formatDay(i.starts_on) : "No date"}{i.ends_on && i.ends_on !== i.starts_on ? ` – ${formatDay(i.ends_on)}` : ""}
                      {late ? " · overdue" : ""}{i.owner_id ? ` · ${owners.get(i.owner_id) ?? "Someone"}` : ""}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

function EditItem({ conferenceId, item, people, defaultStart, onClose, onSaved }: {
  conferenceId: string; item: TimelineItem | null; people: { id: string; name: string }[]; defaultStart: string | null; onClose: () => void; onSaved: () => void;
}) {
  const [title, setTitle] = useState(item?.title ?? "");
  const [track, setTrack] = useState(item?.track ?? "custom");
  const [startsOn, setStartsOn] = useState(item?.starts_on ?? (defaultStart ? addDays(defaultStart, -7) : ""));
  const [endsOn, setEndsOn] = useState(item?.ends_on ?? "");
  const [owner, setOwner] = useState(item?.owner_id ?? "");
  const [done, setDone] = useState(item?.done ?? false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const badRange = !!startsOn && !!endsOn && endsOn < startsOn;

  async function save() {
    setBusy(true);
    setError(null);
    const row = { title: title.trim(), track, starts_on: startsOn || null, ends_on: endsOn || startsOn || null, owner_id: owner || null, done };
    const { error: err } = item
      ? await supabase.from("conference_timeline_items").update(row).eq("id", item.id)
      : await supabase.from("conference_timeline_items").insert({ ...row, conference_id: conferenceId, sort_order: 1000 });
    setBusy(false);
    if (err) { setError(err.message); return; }
    onSaved();
  }

  async function remove() {
    if (!item) return;
    setBusy(true);
    const { error: err } = await supabase.from("conference_timeline_items").delete().eq("id", item.id);
    setBusy(false);
    if (err) { setError(err.message); return; }
    onSaved();
  }

  return (
    <Modal title={item ? "Edit timeline item" : "Add a timeline item"} onClose={onClose} footer={
      <>
        {item && <Button variant="danger" onClick={() => void remove()} disabled={busy}>Delete</Button>}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={() => void save()} disabled={busy || !title.trim() || badRange}>Save</Button>
      </>
    }>
      <Field label="Title" htmlFor="tl-title"><input id="tl-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} style={inputStyle} /></Field>
      <Field label="Track" htmlFor="tl-track">
        <select id="tl-track" value={track} onChange={(e) => setTrack(e.target.value)} style={selectStyle}>
          {TRACKS.map((t) => <option key={t} value={t}>{trackLabel(t)}</option>)}
        </select>
      </Field>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 140px" }}><Field label="Starts" htmlFor="tl-start"><input id="tl-start" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} style={inputStyle} /></Field></div>
        <div style={{ flex: "1 1 140px" }}><Field label="Ends" htmlFor="tl-end" hint={badRange ? "Ends before it starts." : undefined}><input id="tl-end" type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} style={inputStyle} /></Field></div>
      </div>
      <Field label="Owner" htmlFor="tl-owner" hint="Someone on the OC.">
        <select id="tl-owner" value={owner} onChange={(e) => setOwner(e.target.value)} style={selectStyle}>
          <option value="">Nobody yet</option>
          {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </Field>
      <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 14 }}>
        <input type="checkbox" checked={done} onChange={(e) => setDone(e.target.checked)} style={{ width: 18, height: 18 }} /> Done
      </label>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}
