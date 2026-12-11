"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import { Button, ErrorText, Field, Panel, inputStyle } from "@/components/lc/ui";
import { NeedsDatabase } from "@/components/ui/TeachingEmpty";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { APP_NAME } from "@/lib/brand";
import { PROGRESS_FLAGS, checkBlocks, fromMinutes, sessionKind, sessionProgress, toMinutes } from "@/lib/conferences";
import { useConference } from "@/components/conferences/useConference";
import { editsSession, facilitatorNames, type Session } from "@/components/conferences/agenda";

interface Block { id: string; session_id: string; starts_at: string; ends_at: string; topic: string | null; method: string | null; notes: string | null; sort_order: number }

const area: React.CSSProperties = { ...inputStyle, height: "auto", padding: 10, resize: "vertical" };
const OUTLINE = [
  { key: "objective", label: "Objective", rows: 2, max: 2000 },
  { key: "key_takeaways", label: "Key takeaways", rows: 3, max: 4000 },
  { key: "methodology", label: "Methodology", rows: 3, max: 4000 },
  { key: "materials", label: "Materials and needs", rows: 2, max: 2000 },
  { key: "notes", label: "Notes", rows: 2, max: 4000 },
] as const;

/** A session's outline: objective, takeaways, prep progress and its minute-by-minute blocks. */
export default function SessionPage({ params }: { params: Promise<{ id: string; sessionId: string }> }) {
  const { id, sessionId } = use(params);
  const state = useConference(id);
  const [session, setSession] = useState<Session | null>(null);
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [version, setVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  useDocumentTitle(`${session?.title ?? "Session"} · ${APP_NAME}`);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      supabase.from("conference_sessions").select("*").eq("id", sessionId).maybeSingle(),
      supabase.from("conference_session_blocks").select("*").eq("session_id", sessionId).order("starts_at").order("sort_order"),
    ]).then(([s, b]) => {
      if (cancelled) return;
      const row = s.data as Session | null;
      setSession(row ? { ...row, starts_at: row.starts_at.slice(0, 5), ends_at: row.ends_at.slice(0, 5) } : null);
      setBlocks(((b.data ?? []) as Block[]).map((x) => ({ ...x, starts_at: x.starts_at.slice(0, 5), ends_at: x.ends_at.slice(0, 5) })));
      setLoaded(true);
      if (s.error) setError(s.error.message);
    });
    return () => { cancelled = true; };
  }, [sessionId, version]);

  const canEdit = !!session && state.loaded && editsSession(state, session);
  const names = new Map(state.people.map((p) => [p.user_id, p.name ?? "Someone"]));
  const set = (patch: Partial<Session>) => { setSession((s) => (s ? { ...s, ...patch } : s)); setSaved(false); };

  async function save() {
    if (!session) return;
    setError(null);
    const row = Object.fromEntries([...OUTLINE.map((o) => o.key), "slides_url", ...PROGRESS_FLAGS.map((f) => f.key)]
      .map((k) => { const v = session[k as keyof Session]; return [k, typeof v === "string" ? v.trim() || null : v]; }));
    const { error: err } = await supabase.from("conference_sessions").update(row).eq("id", session.id);
    if (err) { setError(err.message); return; }
    setSaved(true);
  }

  async function addBlock() {
    if (!session) return;
    const last = blocks[blocks.length - 1];
    const start = last ? toMinutes(last.ends_at) : toMinutes(session.starts_at);
    const end = Math.min(start + 15, toMinutes(session.ends_at) > start ? toMinutes(session.ends_at) : start + 15, 24 * 60);
    const { error: err } = await supabase.from("conference_session_blocks").insert({ session_id: session.id, starts_at: fromMinutes(start), ends_at: fromMinutes(end), sort_order: blocks.length });
    if (err) { setError(err.message); return; }
    setVersion((v) => v + 1);
  }

  async function saveBlock(b: Block) {
    const { error: err } = await supabase.from("conference_session_blocks")
      .update({ starts_at: b.starts_at, ends_at: b.ends_at, topic: b.topic?.trim() || null, method: b.method?.trim() || null }).eq("id", b.id);
    if (err) { setError(err.message); setVersion((v) => v + 1); }
  }

  async function removeBlock(b: Block) {
    const { error: err } = await supabase.from("conference_session_blocks").delete().eq("id", b.id);
    if (err) { setError(err.message); return; }
    setBlocks((list) => list.filter((x) => x.id !== b.id));
  }

  const check = session ? checkBlocks(session, blocks) : null;
  const kind = session ? sessionKind(session.kind) : null;

  return (
    <div className="flex flex-col h-full">
      <PageHeader title={session?.title ?? "Session"}
        subtitle={session && kind ? `${kind.label} · ${session.starts_at}–${session.ends_at}${facilitatorNames(session, names) ? ` · ${facilitatorNames(session, names)}` : ""}` : undefined} />
      <div className="flex-1 overflow-auto">
        <div style={{ padding: "12px clamp(16px, 3vw, 28px) 28px", maxWidth: 1000, width: "100%", display: "flex", flexDirection: "column", gap: 16 }}>
        <Link href={`/conferences/${id}`} style={{ fontSize: 13, color: "var(--color-navy)" }}>← Back to {state.conference?.name ?? "the conference"}</Link>
        {!isSupabaseConfigured ? (
          <NeedsDatabase what="Conferences">Session outlines for your conference.</NeedsDatabase>
        ) : !loaded ? (
          <div className="animate-pulse" style={{ height: 200, borderRadius: 10, backgroundColor: "var(--color-dimmed-bg)" }} />
        ) : !session ? (
          <>
            <ErrorText>{error}</ErrorText>
            <p style={{ fontSize: 14, color: "var(--color-secondary)" }}>This session doesn&apos;t exist, or it isn&apos;t shared with you.</p>
          </>
        ) : (
          <>
            <Panel tour="session-progress" title={`Prep · ${Math.round(sessionProgress(session) * 100)}%`}>
              <div style={{ padding: "10px 14px", display: "flex", flexWrap: "wrap", gap: 14 }}>
                {PROGRESS_FLAGS.map((f) => (
                  <label key={f.key} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                    <input type="checkbox" checked={session[f.key]} disabled={!canEdit} onChange={(e) => set({ [f.key]: e.target.checked } as Partial<Session>)} style={{ width: 18, height: 18 }} />
                    {f.label}
                  </label>
                ))}
              </div>
            </Panel>

            <Panel tour="session-outline" title="Outline">
              <div style={{ padding: "10px 14px" }}>
                {OUTLINE.map((o) => (
                  <Field key={o.key} label={o.label} htmlFor={`out-${o.key}`}>
                    <textarea id={`out-${o.key}`} rows={o.rows} maxLength={o.max} readOnly={!canEdit} value={session[o.key] ?? ""} onChange={(e) => set({ [o.key]: e.target.value } as Partial<Session>)} style={area} />
                  </Field>
                ))}
                <Field label="Slides link" htmlFor="out-slides">
                  <input id="out-slides" type="url" readOnly={!canEdit} value={session.slides_url ?? ""} placeholder="https://" onChange={(e) => set({ slides_url: e.target.value })} style={inputStyle} />
                </Field>
                {canEdit && (
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <Button onClick={() => void save()}>Save outline</Button>
                    {saved && <span role="status" style={{ fontSize: 13, color: "var(--color-secondary)" }}>Saved</span>}
                  </div>
                )}
              </div>
            </Panel>

            <Panel tour="session-blocks" title="Blocks" action={canEdit ? <Button variant="secondary" onClick={() => void addBlock()}>Add block</Button> : undefined}>
              <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
                {check && check.warnings.length > 0 && (
                  <ul role="alert" style={{ margin: 0, padding: "8px 12px 8px 28px", borderRadius: 8, fontSize: 13, backgroundColor: "#FFF4D6", color: "#6B4E00" }}>
                    {check.warnings.map((w) => <li key={w}>{w}</li>)}
                  </ul>
                )}
                {blocks.length === 0 ? (
                  <p style={{ fontSize: 13, color: "var(--color-secondary)", margin: 0 }}>No blocks yet. Break the session into parts, ending with the compulsory buffer.</p>
                ) : (
                  blocks.map((b, i) => (
                    <div key={b.id} style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end", borderTop: i ? "1px solid var(--color-border)" : undefined, paddingTop: i ? 8 : 0 }}>
                      {(["starts_at", "ends_at"] as const).map((k) => (
                        <label key={k} style={{ fontSize: 11, color: "var(--color-secondary)", display: "flex", flexDirection: "column", gap: 2 }}>
                          {k === "starts_at" ? "From" : "To"}
                          <input type="time" step={300} value={b[k]} readOnly={!canEdit} aria-label={`Block ${i + 1} ${k === "starts_at" ? "start" : "end"}`}
                            onChange={(e) => setBlocks((list) => list.map((x) => (x.id === b.id ? { ...x, [k]: e.target.value } : x)))}
                            onBlur={() => canEdit && void saveBlock(blocks.find((x) => x.id === b.id)!)} style={{ ...inputStyle, width: 110 }} />
                        </label>
                      ))}
                      <label style={{ fontSize: 11, color: "var(--color-secondary)", display: "flex", flexDirection: "column", gap: 2, flex: "1 1 160px" }}>
                        Topic
                        <input value={b.topic ?? ""} maxLength={200} readOnly={!canEdit} aria-label={`Block ${i + 1} topic`}
                          onChange={(e) => setBlocks((list) => list.map((x) => (x.id === b.id ? { ...x, topic: e.target.value } : x)))}
                          onBlur={() => canEdit && void saveBlock(blocks.find((x) => x.id === b.id)!)} style={inputStyle} />
                      </label>
                      <label style={{ fontSize: 11, color: "var(--color-secondary)", display: "flex", flexDirection: "column", gap: 2, flex: "1 1 160px" }}>
                        Method
                        <input value={b.method ?? ""} maxLength={1000} readOnly={!canEdit} aria-label={`Block ${i + 1} method`}
                          onChange={(e) => setBlocks((list) => list.map((x) => (x.id === b.id ? { ...x, method: e.target.value } : x)))}
                          onBlur={() => canEdit && void saveBlock(blocks.find((x) => x.id === b.id)!)} style={inputStyle} />
                      </label>
                      <span style={{ fontSize: 12, color: "var(--color-secondary)", paddingBottom: 10 }}>{Math.max(0, toMinutes(b.ends_at) - toMinutes(b.starts_at))} min</span>
                      {canEdit && <Button variant="ghost" onClick={() => void removeBlock(b)} aria-label={`Remove block ${i + 1}`}>Remove</Button>}
                    </div>
                  ))
                )}
                {check && blocks.length > 0 && (
                  <p style={{ fontSize: 12, color: "var(--color-secondary)", margin: 0 }}>{check.minutes} of {check.sessionMinutes} minutes planned.</p>
                )}
              </div>
            </Panel>
            <ErrorText>{error}</ErrorText>
          </>
        )}
        </div>
      </div>
    </div>
  );
}
