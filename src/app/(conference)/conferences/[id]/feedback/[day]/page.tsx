"use client";

import { use, useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import { Button, ErrorText, Field, Panel, inputStyle } from "@/components/lc/ui";
import { NeedsDatabase } from "@/components/ui/TeachingEmpty";
import { isSupabaseConfigured, supabase } from "@/lib/supabase";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { APP_NAME } from "@/lib/brand";
import { dayLabel } from "@/lib/conferences";
import { useConference } from "@/components/conferences/useConference";
import type { ConferenceDay } from "@/components/conferences/IdentityPanels";

const RATINGS = [
  { value: 1, label: "1 · Poor" }, { value: 2, label: "2 · Meh" }, { value: 3, label: "3 · Okay" },
  { value: 4, label: "4 · Good" }, { value: 5, label: "5 · Loved it" },
];

/** A delegate's feedback on one conference day. Answers are anonymous to the team. */
export default function DayFeedbackPage({ params }: { params: Promise<{ id: string; day: string }> }) {
  const { id, day: dayParam } = use(params);
  const index = Number(dayParam);
  const state = useConference(id);
  const c = state.conference;
  const [day, setDay] = useState<ConferenceDay | null | undefined>(undefined);
  const [rating, setRating] = useState<number | null>(null);
  const [comment, setComment] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useDocumentTitle(`Feedback · ${c?.name ?? "Conference"} · ${APP_NAME}`);

  useEffect(() => {
    if (!Number.isInteger(index)) return;
    let cancelled = false;
    (async () => {
      const { data } = await supabase.from("conference_days").select("*").eq("conference_id", id).eq("day_index", index).maybeSingle();
      if (cancelled) return;
      const d = (data as ConferenceDay | null) ?? null;
      setDay(d);
      if (!d) return;
      const { data: mine } = await supabase.from("conference_feedback").select("rating, comment").eq("day_id", d.id).maybeSingle();
      if (cancelled || !mine) return;
      const m = mine as { rating: number; comment: string | null };
      setRating(m.rating);
      setComment(m.comment ?? "");
      setSent(true);
    })();
    return () => { cancelled = true; };
  }, [id, index]);

  async function submit() {
    if (!day || rating == null) return;
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.rpc("submit_conference_feedback", { p_day_id: day.id, p_rating: rating, p_comment: comment });
    setBusy(false);
    if (err) { setError(err.message); return; }
    setSent(true);
  }

  const open = c?.status === "live" || c?.status === "done";
  const title = day ? `${dayLabel(day.day_index)}${day.theme && day.theme !== dayLabel(day.day_index) ? `: ${day.theme}` : ""}` : "Feedback";

  return (
    <div className="flex flex-col h-full">
      <PageHeader title={title} subtitle={c ? `How was it? · ${c.name}` : undefined} />
      <div className="flex-1 overflow-auto">
        <div style={{ padding: "12px clamp(16px, 3vw, 28px) 28px", maxWidth: 640, width: "100%", display: "flex", flexDirection: "column", gap: 16 }}>
          {!isSupabaseConfigured ? (
            <NeedsDatabase what="Conferences">Daily feedback for your conference.</NeedsDatabase>
          ) : !state.loaded || day === undefined ? (
            <div className="animate-pulse" style={{ height: 200, borderRadius: 10, backgroundColor: "var(--color-dimmed-bg)" }} />
          ) : !c || !day ? (
            <p style={{ fontSize: 14, color: "var(--color-secondary)" }}>This feedback link doesn&apos;t work for you. Check that you&apos;re signed in with the account you registered with.</p>
          ) : !open ? (
            <p style={{ fontSize: 14, color: "var(--color-secondary)" }}>Feedback opens when the conference starts.</p>
          ) : (
            <Panel tour="conference-day-feedback" title="Your feedback">
              <div style={{ padding: "12px 14px" }}>
                <fieldset style={{ border: "none", padding: 0, margin: "0 0 12px" }}>
                  <legend style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>How was {dayLabel(day.day_index).toLowerCase() === "arrival" ? "arrival" : "today"}?</legend>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    {RATINGS.map((r) => (
                      <label key={r.value} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 14, padding: "8px 12px", borderRadius: 8, cursor: "pointer",
                        border: `1px solid ${rating === r.value ? "var(--color-navy)" : "var(--color-border)"}`, backgroundColor: rating === r.value ? "var(--color-navy-dim)" : "transparent" }}>
                        <input type="radio" name="rating" value={r.value} checked={rating === r.value} onChange={() => { setRating(r.value); setSent(false); }} />
                        {r.label}
                      </label>
                    ))}
                  </div>
                </fieldset>
                <Field label="Anything to add? (optional)" htmlFor="fb-comment" hint="Your name is never shown with your answer.">
                  <textarea id="fb-comment" rows={4} maxLength={2000} value={comment} onChange={(e) => { setComment(e.target.value); setSent(false); }}
                    style={{ ...inputStyle, height: "auto", padding: 10 }} />
                </Field>
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  <Button onClick={() => void submit()} disabled={busy || rating == null}>{sent ? "Update" : "Send"}</Button>
                  {sent && <span role="status" style={{ fontSize: 13, color: "var(--color-secondary)" }}>Thanks! You can change your answer here any time.</span>}
                </div>
                <ErrorText>{error}</ErrorText>
              </div>
            </Panel>
          )}
          <Link href="/conferences" style={{ fontSize: 13, color: "var(--color-navy)" }}>← Conferences</Link>
        </div>
      </div>
    </div>
  );
}
