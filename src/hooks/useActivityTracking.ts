"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { supabase, isSupabaseConfigured, isPreview } from "@/lib/supabase";

/**
 * The app section a path belongs to, for usage metrics: "/" → "dashboard",
 * "/tasks/123" → "tasks", "/mc" → "national". Only the section, never ids.
 */
export function featureFor(pathname: string): string {
  const first = pathname.split("/").filter(Boolean)[0] ?? "dashboard";
  if (first === "mc") return "national";
  const clean = first.toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 40);
  return /^[a-z]/.test(clean) ? clean : "other";
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

/**
 * Records "used this section today" for the app metrics, at most once per
 * section per day per browser. Best effort: never blocks or shows errors.
 */
export function useActivityTracking() {
  const pathname = usePathname();
  useEffect(() => {
    if (!isSupabaseConfigured || isPreview || !pathname) return;
    const feature = featureFor(pathname);
    const key = `aiesec_activity:${today()}:${feature}`;
    try { if (localStorage.getItem(key)) return; } catch { /* private mode: record anyway */ }
    void supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session?.user) return;
      void supabase.rpc("record_activity", { p_feature: feature }).then(({ error }) => {
        if (error) return;
        try { localStorage.setItem(key, "1"); } catch { /* ignore */ }
      });
    });
  }, [pathname]);
}
