"use client";

// After "Continue with EXPA", for someone with no current position on EXPA:
// join_from_expa() asked their home LC to let them in, and its LCP decides.
// Checking again runs join_from_expa(), which answers "already" once accepted.

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { APP_NAME } from "@/lib/brand";
import BrandLogo from "@/components/ui/BrandLogo";
import { Button } from "@/components/lc/ui";
import { ACTIVE_LC_STORAGE_KEY } from "@/context/ProjectContext";
import { destinationAfterJoin, type ExpaJoin } from "@/lib/expa-profile";

export default function WaitingPage() {
  const router = useRouter();
  const [lcName, setLcName] = useState<string | null>(null);
  const [checking, setChecking] = useState(true);
  const [note, setNote] = useState("");

  // join_from_expa(): "already" once the LCP has let them in.
  const check = useCallback(async (): Promise<string | null> => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) { router.replace("/login"); return null; }
    const { data } = await supabase.rpc("join_from_expa", { p_timezone: null });
    const j = data && typeof data === "object" && "status" in data ? data as ExpaJoin : null;
    if (j?.status === "already" || j?.status === "joined") {
      if (j.kind === "lc" && j.id) {
        try { localStorage.setItem(ACTIVE_LC_STORAGE_KEY, j.id); } catch { /* storage blocked */ }
      }
      router.replace(destinationAfterJoin(j) ?? "/");
      return null;
    }
    if (j?.status !== "pending") {
      if (j?.status === "lc_missing" || j?.status === "mc_missing") {
        try { sessionStorage.setItem("expa_missing", JSON.stringify({ kind: j.kind, name: j.name ?? "" })); } catch { /* storage blocked */ }
      }
      router.replace(j?.status === "create_mc" ? "/mc" : "/onboarding");
      return null;
    }
    return j.name ?? "";
  }, [router]);

  useEffect(() => {
    let cancelled = false;
    void check().then((name) => {
      if (cancelled || name === null) return;
      setLcName(name || null);
      setChecking(false);
    });
    return () => { cancelled = true; };
  }, [check]);

  async function checkAgain() {
    setChecking(true);
    setNote("");
    const name = await check();
    if (name === null) return;
    setChecking(false);
    setNote("Not yet. We'll let you in as soon as your LCP accepts you.");
  }

  async function signOut() {
    await supabase.auth.signOut();
    router.replace("/login");
  }

  return (
    <main style={{ minHeight: "100dvh", backgroundColor: "var(--color-canvas)", display: "flex", alignItems: "center", justifyContent: "center", padding: "24px 16px", fontFamily: "var(--font-roboto)" }}>
      <div style={{ backgroundColor: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 10, maxWidth: 440, width: "100%", padding: "40px 32px", textAlign: "center" }}>
        <div style={{ display: "flex", justifyContent: "center", marginBottom: 20 }}><BrandLogo size={44} /></div>
        <h1 style={{ fontFamily: "var(--font-lora)", fontWeight: 600, fontSize: 20, color: "var(--color-navy)", margin: "0 0 10px" }}>
          Waiting for your LCP
        </h1>
        <p style={{ fontSize: 14, lineHeight: 1.6, color: "var(--color-secondary)", margin: "0 0 24px" }}>
          {checking && lcName === null && !note
            ? "Checking…"
            : <>EXPA doesn&apos;t show a current position for you, so the LCP of <strong>{lcName ?? "your LC"}</strong> needs to let you into {APP_NAME}. They&apos;ll see your request on their dashboard and pick your role.</>}
        </p>
        <div style={{ display: "flex", gap: 10, justifyContent: "center" }}>
          <Button onClick={() => void checkAgain()} disabled={checking}>Check again</Button>
          <Button variant="secondary" onClick={() => void signOut()}>Sign out</Button>
        </div>
        {note && <p role="status" style={{ fontSize: 13, color: "var(--color-secondary)", marginTop: 16 }}>{note}</p>}
      </div>
    </main>
  );
}
