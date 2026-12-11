"use client";

import { useState } from "react";
import { DndContext, KeyboardSensor, PointerSensor, useDraggable, useSensor, useSensors, type DragEndEvent } from "@dnd-kit/core";
import { supabase } from "@/lib/supabase";
import { ErrorText, Panel, Tabs } from "@/components/lc/ui";
import { SESSION_KINDS, audienceLabel, dayLabel, fromMinutes, layoutParallel, sessionKind, toMinutes } from "@/lib/conferences";
import { SessionModal, facilitatorNames, managesAgenda, textOn, useAgenda, type Session } from "./agenda";
import type { ConferenceState } from "./useConference";

const DAY_START = 8 * 60;      // 08:00
const DAY_END = 24 * 60;       // 24:00
const SLOT = 15;               // minutes per row
const ROW = 14;                // px per row
const GUTTER = 52;             // px for the hour labels
const HEIGHT = ((DAY_END - DAY_START) / SLOT) * ROW;

const y = (minutes: number) => ((Math.max(minutes, DAY_START) - DAY_START) / SLOT) * ROW;

/** One day of the agenda in 15-minute rows; parallel sessions sit side by side. */
export default function AgendaTab({ state }: { state: ConferenceState }) {
  const c = state.conference!;
  const [version, setVersion] = useState(0);
  const [agenda, setAgenda] = useAgenda(c.id, version);
  const [dayId, setDayId] = useState<string | null>(null);
  const [open, setOpen] = useState<Session | null>(null);
  const [draft, setDraft] = useState<{ day_id: string; starts_at: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const manage = managesAgenda(state);
  const reload = () => setVersion((v) => v + 1);
  const names = new Map(state.people.map((p) => [p.user_id, p.name ?? "Someone"]));
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: (_e, { currentCoordinates }) => {
      const k = (_e as KeyboardEvent).key;
      const step = k === "ArrowDown" ? ROW : k === "ArrowUp" ? -ROW : 0;
      return { ...currentCoordinates, y: currentCoordinates.y + step };
    } }),
  );

  if (!agenda.loaded) return <div className="animate-pulse" style={{ height: 300, borderRadius: 10, backgroundColor: "var(--color-dimmed-bg)" }} />;
  if (agenda.days.length === 0) {
    return <Panel title="Agenda"><p style={{ fontSize: 13, color: "var(--color-secondary)", padding: "12px 14px", margin: 0 }}>Set the conference dates and set up the days on Overview first.</p></Panel>;
  }
  const day = agenda.days.find((d) => d.id === dayId) ?? agenda.days[Math.min(1, agenda.days.length - 1)];
  const sessions = agenda.sessions.filter((s) => s.day_id === day.id);
  const layout = layoutParallel(sessions);

  async function onDragEnd(e: DragEndEvent) {
    const s = sessions.find((x) => x.id === e.active.id);
    if (!s) return;
    const shift = Math.round(e.delta.y / ROW) * SLOT;
    if (!shift) return;
    const length = toMinutes(s.ends_at) - toMinutes(s.starts_at);
    const start = Math.min(Math.max(toMinutes(s.starts_at) + shift, DAY_START), DAY_END - length);
    const moved = { starts_at: fromMinutes(start), ends_at: fromMinutes(start + length) };
    setAgenda((a) => ({ ...a, sessions: a.sessions.map((x) => (x.id === s.id ? { ...x, ...moved } : x)) }));
    const { error: err } = await supabase.from("conference_sessions").update(moved).eq("id", s.id);
    if (err) { setError(err.message); reload(); }
  }

  function addAt(e: React.MouseEvent<HTMLDivElement>) {
    if (!manage || e.target !== e.currentTarget) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const minutes = DAY_START + Math.floor((e.clientY - rect.top) / ROW) * SLOT;
    setDraft({ day_id: day.id, starts_at: fromMinutes(Math.min(minutes, DAY_END - SLOT)) });
  }

  return (
    <Panel tour="conference-agenda" title="Agenda" action={manage ? <span style={{ fontSize: 12, color: "var(--color-secondary)" }}>Click an empty slot to add; drag to move</span> : undefined}>
      <div style={{ padding: "4px 14px 14px" }}>
        <Tabs value={day.id} onChange={setDayId} tabs={agenda.days.map((d) => ({ id: d.id, label: `${dayLabel(d.day_index)}${d.theme && d.theme !== dayLabel(d.day_index) ? ` · ${d.theme}` : ""}` }))} />
        <ErrorText>{error ?? agenda.error}</ErrorText>
        <ul aria-label="Session kinds" style={{ listStyle: "none", display: "flex", flexWrap: "wrap", gap: 8, padding: 0, margin: "10px 0" }}>
          {SESSION_KINDS.filter((k) => sessions.some((s) => s.kind === k.id)).map((k) => (
            <li key={k.id} style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color: "var(--color-secondary)" }}>
              <span aria-hidden style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: k.color }} />{k.label}
            </li>
          ))}
        </ul>
        <div style={{ position: "relative", height: HEIGHT, border: "1px solid var(--color-border)", borderRadius: 8, overflow: "hidden" }}>
          {Array.from({ length: (DAY_END - DAY_START) / 60 }, (_, h) => (
            <div key={h} aria-hidden style={{ position: "absolute", left: 0, right: 0, top: h * 4 * ROW, height: 4 * ROW, borderTop: h ? "1px solid var(--color-border)" : undefined, pointerEvents: "none" }}>
              <span style={{ position: "absolute", left: 6, top: 2, fontSize: 10, color: "var(--color-secondary)" }}>{fromMinutes(DAY_START + h * 60)}</span>
            </div>
          ))}
          <DndContext sensors={sensors} onDragEnd={(e) => void onDragEnd(e)}>
            <div role="list" aria-label={`${dayLabel(day.day_index)} sessions`} onClick={addAt}
              style={{ position: "absolute", left: GUTTER, right: 4, top: 0, bottom: 0, cursor: manage ? "copy" : "default" }}>
              {sessions.map((s) => (
                <SessionBlock key={s.id} session={s} place={layout.get(s.id) ?? { column: 0, columns: 1 }}
                  draggable={manage} who={facilitatorNames(s, names)} onOpen={() => setOpen(s)} />
              ))}
            </div>
          </DndContext>
        </div>
      </div>
      {(open || draft) && (
        <SessionModal state={state} days={agenda.days} session={open} draft={draft ?? undefined}
          onClose={() => { setOpen(null); setDraft(null); }} onSaved={() => { setOpen(null); setDraft(null); reload(); }} />
      )}
    </Panel>
  );
}

function SessionBlock({ session: s, place, draggable, who, onOpen }: {
  session: Session; place: { column: number; columns: number }; draggable: boolean; who: string; onOpen: () => void;
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({ id: s.id, disabled: !draggable });
  const kind = sessionKind(s.kind);
  const top = y(toMinutes(s.starts_at));
  const height = Math.max(y(toMinutes(s.ends_at)) - top, ROW) - 2;
  const width = 100 / place.columns;
  const color = textOn(kind.color);
  return (
    <div role="listitem" ref={setNodeRef}
      style={{ position: "absolute", top: top + 1, height, left: `calc(${place.column * width}% + 2px)`, width: `calc(${width}% - 4px)`,
        transform: transform ? `translateY(${Math.round(transform.y / ROW) * ROW}px)` : undefined, zIndex: isDragging ? 5 : 1 }}>
      <button type="button" {...(draggable ? listeners : {})} {...(draggable ? attributes : {})} onClick={(e) => { e.stopPropagation(); onOpen(); }}
        aria-label={`${s.title}, ${s.starts_at} to ${s.ends_at}, ${kind.label}${who ? `, ${who}` : ""}${draggable ? ". Press space to move with the arrow keys" : ""}`}
        style={{ width: "100%", height: "100%", textAlign: "left", overflow: "hidden", borderRadius: 6, border: "none", padding: "2px 6px",
          backgroundColor: kind.color, color, cursor: draggable ? (isDragging ? "grabbing" : "grab") : "pointer", fontFamily: "inherit",
          boxShadow: isDragging ? "0 6px 16px rgba(0,0,0,0.25)" : undefined, opacity: isDragging ? 0.9 : 1 }}>
        <span style={{ display: "block", fontSize: 12, fontWeight: 700, lineHeight: 1.2, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{s.title}</span>
        {height > 26 && (
          <span style={{ display: "block", fontSize: 10, lineHeight: 1.3, opacity: 0.9, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {s.starts_at}–{s.ends_at}{s.audience !== "all" ? ` · ${audienceLabel(s.audience)}` : ""}{who ? ` · ${who}` : ""}
          </span>
        )}
      </button>
    </div>
  );
}
