"use client";

import { useEffect, useState } from "react";
import { supabase, isSupabaseConfigured, isPreview } from "@/lib/supabase";
import { APP_NAME } from "@/lib/brand";

const SNOOZE_KEY = "aiesec_rate_app_snoozed_until";
const RATINGS = [
  { value: 1, label: "Not useful" }, { value: 2, label: "A little" }, { value: 3, label: "Somewhat" },
  { value: 4, label: "Useful" }, { value: 5, label: "Very useful" },
];

/**
 * Once a month: "How useful is the app?" Shown only to people who joined over a
 * week ago and have used it on a few days (should_rate_app). "Not now" hides it
 * for a week. Answers feed the satisfaction number on the moderators' metrics.
 */
export default function RateAppCard() {
  const [ask, setAsk] = useState(false);
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isSupabaseConfigured || isPreview) return;
    try { if (Number(localStorage.getItem(SNOOZE_KEY) ?? 0) > Date.now()) return; } catch { /* ignore */ }
    let cancelled = false;
    supabase.rpc("should_rate_app").then(({ data, error: err }) => { if (!cancelled && !err && data === true) setAsk(true); });
    return () => { cancelled = true; };
  }, []);

  function snooze() {
    try { localStorage.setItem(SNOOZE_KEY, String(Date.now() + 7 * 86_400_000)); } catch { /* ignore */ }
    setAsk(false);
  }

  async function send() {
    if (rating == null) return;
    setError(null);
    const { error: err } = await supabase.rpc("rate_app", { p_rating: rating, p_comment: comment });
    if (err) { setError("Couldn't send that. Try again later."); return; }
    setDone(true);
  }

  if (!ask) return null;

  return (
    <section aria-label={`Rate ${APP_NAME}`} style={{ backgroundColor: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 10, padding: "12px 16px", boxShadow: "0 1px 3px rgba(0,0,0,0.05)" }}>
      {done ? (
        <p role="status" style={{ fontSize: 14, margin: 0 }}>Thanks! This helps decide what to improve next.</p>
      ) : (
        <>
          <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
            <h2 style={{ fontSize: 14, fontWeight: 700, margin: 0, flex: 1 }}>How useful is {APP_NAME} for your work this month?</h2>
            <button type="button" onClick={snooze} style={{ fontSize: 12, color: "var(--color-secondary)", background: "none", border: "none", cursor: "pointer", padding: 4 }}>Not now</button>
          </div>
          <div role="radiogroup" aria-label="Usefulness" style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 10 }}>
            {RATINGS.map((r) => (
              <button key={r.value} type="button" role="radio" aria-checked={rating === r.value} onClick={() => setRating(r.value)}
                style={{ fontSize: 13, padding: "6px 10px", borderRadius: 8, cursor: "pointer", fontFamily: "inherit",
                  border: `1px solid ${rating === r.value ? "var(--color-navy)" : "var(--color-border)"}`,
                  backgroundColor: rating === r.value ? "var(--color-navy-dim)" : "transparent", color: "var(--color-body)" }}>
                {r.value} · {r.label}
              </button>
            ))}
          </div>
          {rating != null && (
            <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
              <input aria-label="What would make it more useful? (optional)" placeholder="What would make it more useful? (optional)" value={comment} maxLength={1000}
                onChange={(e) => setComment(e.target.value)}
                style={{ flex: "1 1 240px", height: 36, borderRadius: 8, border: "1px solid var(--color-border)", padding: "0 10px", fontSize: 13, backgroundColor: "var(--color-surface)", color: "var(--color-body)" }} />
              <button type="button" onClick={() => void send()}
                style={{ height: 36, padding: "0 14px", borderRadius: 8, border: "none", backgroundColor: "var(--color-navy)", color: "#fff", fontWeight: 600, cursor: "pointer" }}>
                Send
              </button>
            </div>
          )}
          {error && <p role="alert" style={{ fontSize: 12, color: "var(--color-danger, #C0392B)", margin: "6px 0 0" }}>{error}</p>}
          <p style={{ fontSize: 11, color: "var(--color-secondary)", margin: "8px 0 0" }}>Anonymous: the app team sees the score and comment, never who sent it.</p>
        </>
      )}
    </section>
  );
}
