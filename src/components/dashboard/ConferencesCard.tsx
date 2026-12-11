"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CalendarDays } from "lucide-react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { statusLabel } from "@/lib/conferences";

interface Conf { id: string; name: string; status: string; registration_open: boolean | null }

/**
 * Conferences worth a look: open OC calls and registration from your MC, and
 * the ones you're on the OC of. Hidden when there's none (or before the
 * conferences migration runs).
 */
export default function ConferencesCard({ userId }: { userId: string | null }) {
  const [open, setOpen] = useState<Conf[]>([]);
  const [mine, setMine] = useState<Conf[]>([]);

  useEffect(() => {
    if (!isSupabaseConfigured || !userId) return;
    let cancelled = false;
    (async () => {
      const [confs, members] = await Promise.all([
        supabase.from("conferences").select("id, name, status, registration_open").in("status", ["oc_open", "planning", "registration_open", "live"]),
        supabase.from("conference_members").select("conference_id").eq("user_id", userId),
      ]);
      if (cancelled || confs.error) return;
      const all = (confs.data ?? []) as Conf[];
      const onOc = new Set(((members.data ?? []) as { conference_id: string }[]).map((m) => m.conference_id));
      setMine(all.filter((c) => onOc.has(c.id)));
      setOpen(all.filter((c) => !onOc.has(c.id) && (c.status === "oc_open" || c.status === "registration_open")));
    })();
    return () => { cancelled = true; };
  }, [userId]);

  if (open.length === 0 && mine.length === 0) return null;

  return (
    <section aria-label="Conferences" style={{ backgroundColor: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 10, overflow: "hidden", boxShadow: "0 1px 3px rgba(0,0,0,0.05)" }}>
      <header style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 14px 10px", borderBottom: "1px solid var(--color-border)" }}>
        <CalendarDays size={15} color="var(--color-navy)" aria-hidden="true" />
        <h2 style={{ flex: 1, fontSize: 13, fontWeight: 700, color: "var(--color-navy)", margin: 0 }}>Conferences</h2>
        <Link href="/conferences" style={{ fontSize: 12, color: "var(--color-navy)" }}>All</Link>
      </header>
      <ul style={{ listStyle: "none", margin: 0, padding: "8px 14px 12px", display: "flex", flexDirection: "column", gap: 6, fontSize: 13 }}>
        {mine.map((c) => (
          <li key={c.id}><Link href={`/conferences/${c.id}`} style={{ color: "var(--color-navy)", fontWeight: 600 }}>{c.name}</Link> <span style={{ color: "var(--color-secondary)" }}>· your OC</span></li>
        ))}
        {open.map((c) => (
          <li key={c.id}>
            <Link href="/conferences" style={{ color: "var(--color-body)", fontWeight: 600 }}>{c.name}</Link>{" "}
            <span style={{ color: "var(--color-secondary)" }}>· {c.status === "oc_open" ? "OC applications open" : statusLabel(c.status)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
