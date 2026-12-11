"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { CalendarDays } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { Button, ErrorText, Field, Modal, Panel, inputStyle, selectStyle } from "@/components/lc/ui";
import { KINDS, defaultConferenceName, kindLabel, statusLabel, type ConferenceKind } from "@/lib/conferences";
import { formatDay } from "@/lib/dates";
import type { Mc } from "@/hooks/useMcs";

export interface ConferenceRow {
  id: string; mc_id: string; kind: ConferenceKind; name: string; edition_year: number;
  starts_on: string | null; ends_on: string | null; venue: string | null; project_id: string | null; status: string;
}

/** The MC's conferences, newest edition first, with Create. On /mc. */
export default function McConferences({ mc }: { mc: Mc }) {
  const [rows, setRows] = useState<ConferenceRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let cancelled = false;
    supabase.from("conferences").select("id, mc_id, kind, name, edition_year, starts_on, ends_on, venue, project_id, status")
      .eq("mc_id", mc.id).order("edition_year", { ascending: false }).order("starts_on", { ascending: true })
      .then(({ data, error: err }) => {
        if (cancelled) return;
        // Before migration 20261211002 there's no conferences table: the panel stays hidden.
        if (err) { setRows(null); setError(err.code === "42P01" || err.code === "PGRST205" ? null : err.message); return; }
        setRows((data ?? []) as ConferenceRow[]);
      });
    return () => { cancelled = true; };
  }, [mc.id]);

  if (rows === null && !error) return null;

  return (
    <Panel tour="mc-conferences" title="Conferences" action={<Button variant="secondary" onClick={() => setCreating(true)}>Create</Button>}>
      <div style={{ padding: "10px 14px" }}>
        <ErrorText>{error}</ErrorText>
        {rows && rows.length === 0 && (
          <p style={{ fontSize: 13, color: "var(--color-secondary)", margin: 0 }}>
            No conferences yet. Create FallCo, WNCo, SpringCo or the Summer LCP Conference, then open OC applications.
          </p>
        )}
        {rows && rows.length > 0 && (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            {rows.map((c) => (
              <li key={c.id}>
                <Link href={`/conferences/${c.id}`} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, padding: "8px 10px", border: "1px solid var(--color-border)", borderRadius: 8, textDecoration: "none", color: "var(--color-body)" }}>
                  <CalendarDays size={15} color="var(--color-navy)" aria-hidden="true" />
                  <span style={{ fontWeight: 600, flex: "1 1 160px" }}>{c.name}</span>
                  <span style={{ fontSize: 12, color: "var(--color-secondary)" }}>{kindLabel(c.kind)} · {c.edition_year}</span>
                  {c.starts_on && <span style={{ fontSize: 12, color: "var(--color-secondary)" }}>{formatDay(c.starts_on)}{c.ends_on && c.ends_on !== c.starts_on ? ` – ${formatDay(c.ends_on)}` : ""}</span>}
                  <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 999, backgroundColor: "var(--color-navy-dim)", color: "var(--color-navy)" }}>{statusLabel(c.status)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      {creating && <CreateConference mc={mc} onClose={() => setCreating(false)} />}
    </Panel>
  );
}

function CreateConference({ mc, onClose }: { mc: Mc; onClose: () => void }) {
  const router = useRouter();
  const year = new Date().getFullYear() + 1;
  const [kind, setKind] = useState<ConferenceKind>("wn_co");
  const [edition, setEdition] = useState(String(year));
  const [name, setName] = useState(defaultConferenceName("wn_co", year));
  const [nameTouched, setNameTouched] = useState(false);
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [venue, setVenue] = useState("");
  const [hostLc, setHostLc] = useState("");
  const [lcs, setLcs] = useState<{ id: string; name: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    supabase.rpc("mc_linked_lcs", { p_mc_id: mc.id }).then(({ data }) => {
      if (!cancelled) setLcs(Array.isArray(data) ? data as { id: string; name: string }[] : []);
    });
    return () => { cancelled = true; };
  }, [mc.id]);

  const pick = (k: ConferenceKind, y: string) => {
    if (!nameTouched) setName(defaultConferenceName(k, Number(y) || year));
  };

  async function create() {
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase.rpc("create_conference", {
      p_mc_id: mc.id, p_kind: kind, p_name: name.trim(), p_edition_year: Number(edition),
      p_starts_on: startsOn || null, p_ends_on: endsOn || null, p_venue: venue.trim() || null, p_project_id: hostLc || null,
    });
    setBusy(false);
    if (err || typeof data !== "string") { setError(err?.message ?? "Couldn't create the conference."); return; }
    router.push(`/conferences/${data}`);
  }

  const valid = name.trim().length > 0 && /^\d{4}$/.test(edition) && (!startsOn || !endsOn || endsOn >= startsOn);

  return (
    <Modal title="Create a conference" onClose={onClose} footer={
      <>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={() => void create()} disabled={!valid || busy}>{busy ? "Creating…" : "Create"}</Button>
      </>
    }>
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <Field label="Kind" htmlFor="conf-kind" hint={KINDS.find((k) => k.id === kind)?.note}>
          <select id="conf-kind" value={kind} onChange={(e) => { const k = e.target.value as ConferenceKind; setKind(k); pick(k, edition); }} style={selectStyle}>
            {KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
          </select>
        </Field>
        <Field label="Edition (year)" htmlFor="conf-year">
          <input id="conf-year" inputMode="numeric" value={edition} onChange={(e) => { setEdition(e.target.value); pick(kind, e.target.value); }} style={inputStyle} />
        </Field>
        <Field label="Name" htmlFor="conf-name">
          <input id="conf-name" value={name} maxLength={120} onChange={(e) => { setName(e.target.value); setNameTouched(true); }} style={inputStyle} />
        </Field>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 140px" }}>
            <Field label="Starts" htmlFor="conf-start"><input id="conf-start" type="date" value={startsOn} onChange={(e) => setStartsOn(e.target.value)} style={inputStyle} /></Field>
          </div>
          <div style={{ flex: "1 1 140px" }}>
            <Field label="Ends" htmlFor="conf-end"><input id="conf-end" type="date" value={endsOn} min={startsOn || undefined} onChange={(e) => setEndsOn(e.target.value)} style={inputStyle} /></Field>
          </div>
        </div>
        <Field label="Venue" htmlFor="conf-venue">
          <input id="conf-venue" value={venue} maxLength={200} onChange={(e) => setVenue(e.target.value)} style={inputStyle} />
        </Field>
        <Field label="Host LC" htmlFor="conf-host" hint="Optional. One of the LCs linked to your MC.">
          <select id="conf-host" value={hostLc} onChange={(e) => setHostLc(e.target.value)} style={selectStyle}>
            <option value="">No host LC</option>
            {lcs.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </Field>
        <ErrorText>{error}</ErrorText>
      </div>
    </Modal>
  );
}
