"use client";

import { useActivityTracking } from "@/hooks/useActivityTracking";
import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Globe2, LogOut } from "lucide-react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { useMcs } from "@/hooks/useMcs";
import BrandLogo from "@/components/ui/BrandLogo";
import { APP_NAME } from "@/lib/brand";

/**
 * A conference's own space. Its OC comes from several LCs and isn't on the MC,
 * so neither the LC sidebar nor the national view fits: a header with the way
 * back to wherever you came from (your LC, National, or both).
 */
export default function ConferenceShell({ children }: { children: React.ReactNode }) {
  useActivityTracking();
  const router = useRouter();
  const [ready, setReady] = useState(!isSupabaseConfigured);
  const [inAnLc, setInAnLc] = useState(false);
  const { mcs } = useMcs();

  useEffect(() => {
    if (!isSupabaseConfigured) return;
    let cancelled = false;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!session?.user) { router.replace("/login"); return; }
      const { data } = await supabase.from("team_members").select("project_id").eq("user_id", session.user.id).limit(1);
      if (cancelled) return;
      setInAnLc((data ?? []).length > 0);
      setReady(true);
    })();
    return () => { cancelled = true; };
  }, [router]);

  async function signOut() {
    await supabase.auth.signOut();
    router.replace("/login");
  }

  const link: React.CSSProperties = {
    display: "inline-flex", alignItems: "center", gap: 6, height: 34, padding: "0 10px", borderRadius: 7,
    fontSize: 13, fontWeight: 600, color: "var(--color-navy)", background: "none", border: "1px solid var(--color-border)", cursor: "pointer", textDecoration: "none",
  };

  return (
    <div className="flex flex-col h-full" style={{ backgroundColor: "var(--color-canvas)" }}>
      <header style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, padding: "10px clamp(16px, 3vw, 28px)", borderBottom: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)" }}>
        <span style={{ display: "flex", alignItems: "center", gap: 8, flex: 1, minWidth: 0 }}>
          <BrandLogo size={24} />
          <span style={{ fontFamily: "var(--font-lora)", fontWeight: 700, fontSize: 17, color: "var(--color-navy)" }}>{APP_NAME}</span>
          <span style={{ fontSize: 13, color: "var(--color-secondary)", whiteSpace: "nowrap" }}>· Conference</span>
        </span>
        {ready && inAnLc && <Link href="/conferences" style={link}><ArrowLeft size={14} aria-hidden="true" /> Your LC</Link>}
        {ready && mcs.length > 0 && <Link href="/mc" style={link}><Globe2 size={14} aria-hidden="true" /> National</Link>}
        <button type="button" onClick={signOut} style={link}><LogOut size={14} aria-hidden="true" /> Sign out</button>
      </header>
      <main className="flex-1 overflow-auto">{ready ? children : null}</main>
    </div>
  );
}
