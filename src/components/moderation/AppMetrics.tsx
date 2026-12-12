"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { downloadCsv, toCsv } from "@/lib/csv";
import { formatDay } from "@/lib/dates";
import { featureLabel, funnelSteps, metricTiles, type AppMetricsData } from "@/lib/appMetrics";

const card: React.CSSProperties = { backgroundColor: "var(--color-surface, #fff)", border: "1px solid var(--color-border, #DDE1E7)", borderRadius: 10, overflow: "hidden" };
const h2: React.CSSProperties = { fontSize: 12, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.06em", color: "var(--color-secondary)", margin: 0, padding: "10px 14px", borderBottom: "1px solid var(--color-border, #DDE1E7)" };
const th: React.CSSProperties = { textAlign: "left", padding: "8px 12px", fontSize: 11, color: "var(--color-secondary)", fontWeight: 700, whiteSpace: "nowrap" };
const td: React.CSSProperties = { padding: "8px 12px", fontSize: 13 };
const GOOD = "#00A35C", SHORT = "#C27C0E";

/** Adoption, retention, feature use and satisfaction for app moderators. Counts only, never people. */
export default function AppMetrics() {
  const [data, setData] = useState<AppMetricsData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let cancelled = false;
    supabase.rpc("app_metrics").then(({ data: d, error: err }) => {
      if (cancelled) return;
      if (err) {
        setError(err.code === "PGRST202" || err.code === "42883" ? "Run migration 20261212001_app_metrics.sql in Supabase to turn on metrics." : err.message);
        return;
      }
      if (d == null) { setError("Only app moderators see metrics."); return; }
      setData(d as AppMetricsData);
      setError(null);
    });
    return () => { cancelled = true; };
  }, [version]);

  if (error) return <p role="alert" style={{ fontSize: 14, color: "var(--color-danger, #C0392B)" }}>{error}</p>;
  if (!data) return <div className="animate-pulse" style={{ height: 300, borderRadius: 10, backgroundColor: "var(--color-dimmed-bg, #EEF1F5)" }} />;

  const tiles = metricTiles(data.totals);
  const maxWeekly = Math.max(1, ...data.weekly.map((w) => w.registered));
  const maxFeature = Math.max(1, ...data.features.map((f) => f.users_28d));

  function exportLcs() {
    downloadCsv(`lc-adoption-${new Date().toISOString().slice(0, 10)}.csv`, toCsv(data!.lcs, [
      { header: "LC", value: (l) => l.name }, { header: "MC", value: (l) => l.mc },
      { header: "Members", value: (l) => l.members }, { header: "Active (7 days)", value: (l) => l.active_7d },
      { header: "Active (28 days)", value: (l) => l.active_28d },
      { header: "Active rate (7 days)", value: (l) => (l.members ? `${Math.round((l.active_7d / l.members) * 100)}%` : "") },
      { header: "Last active", value: (l) => l.last_active },
    ]));
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <p style={{ fontSize: 12, color: "var(--color-secondary)", margin: 0, flex: 1 }}>
          Counts only: nobody&apos;s name, messages or journal ever reach this page. Activity is recorded from when this version went live.
        </p>
        <button type="button" onClick={() => setVersion((v) => v + 1)} style={{ fontSize: 13, color: "var(--color-navy)", background: "none", border: "1px solid var(--color-border)", borderRadius: 8, padding: "6px 12px", cursor: "pointer" }}>Refresh</button>
      </div>

      <section aria-label="Targets" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 10 }}>
        {tiles.map((t) => (
          <div key={t.label} style={{ ...card, padding: "12px 14px" }}>
            <div style={{ fontSize: 12, color: "var(--color-secondary)", fontWeight: 600 }}>{t.label}</div>
            <div style={{ fontSize: 26, fontWeight: 800, color: "var(--color-body)", margin: "4px 0" }}>{t.value}</div>
            <div style={{ fontSize: 12, color: t.met == null ? "var(--color-secondary)" : t.met ? GOOD : SHORT, fontWeight: 600 }}>
              {t.met == null ? t.note : `${t.met ? "✓ " : ""}Target ${t.target}`}{t.met != null && t.note ? ` · ${t.note}` : ""}
            </div>
          </div>
        ))}
      </section>

      {data.funnel && (
        <section aria-label="Onboarding funnel" style={card}>
          <h2 style={h2}>Onboarding funnel: where people drop off</h2>
          <ol style={{ listStyle: "none", margin: 0, padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
            {funnelSteps(data.funnel).map((s) => (
              <li key={s.key} style={{ display: "grid", gridTemplateColumns: "minmax(120px, 190px) 1fr auto", gap: 10, alignItems: "center", fontSize: 13 }}>
                <span>{s.label}</span>
                <div aria-hidden style={{ height: 10, borderRadius: 5, backgroundColor: "var(--color-dimmed-bg, #EEF1F5)", overflow: "hidden" }}>
                  <div style={{ height: "100%", width: `${s.ofRegistered * 100}%`, backgroundColor: "var(--color-navy, #0263C4)" }} />
                </div>
                <span style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                  <strong>{s.count}</strong>{data.funnel!.registered ? ` · ${Math.round(s.ofRegistered * 100)}%` : ""}
                  {s.lost > 0 && <span style={{ color: SHORT, fontSize: 12 }}> (−{s.lost})</span>}
                </span>
              </li>
            ))}
          </ol>
          {data.funnel.stuck > 0 && (
            <p style={{ fontSize: 12, color: SHORT, margin: 0, padding: "0 14px 12px" }}>
              {data.funnel.stuck === 1 ? "1 person signed up 2+ days ago and still isn't" : `${data.funnel.stuck} people signed up 2+ days ago and still aren't`} in an LC or MC.
            </p>
          )}
        </section>
      )}

      <section aria-label="Last 8 weeks" style={card}>
        <h2 style={h2}>Last 8 weeks</h2>
        <div style={{ padding: "14px", display: "grid", gridTemplateColumns: `repeat(${data.weekly.length}, minmax(0, 1fr))`, gap: 8, alignItems: "end", height: 180 }}>
          {data.weekly.map((w) => (
            <div key={w.week} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, height: "100%", justifyContent: "flex-end" }}
              title={`Week of ${formatDay(w.week)}: ${w.registered} registered, ${w.active} active, ${w.new_users} new`}>
              <div style={{ display: "flex", gap: 3, alignItems: "flex-end", height: "100%", width: "100%", justifyContent: "center" }}>
                <div aria-hidden style={{ width: "40%", maxWidth: 28, height: `${(w.registered / maxWeekly) * 100}%`, minHeight: 2, backgroundColor: "var(--color-navy-dim, #DCE9F8)", borderRadius: "4px 4px 0 0" }} />
                <div aria-hidden style={{ width: "40%", maxWidth: 28, height: `${(w.active / maxWeekly) * 100}%`, minHeight: 2, backgroundColor: "var(--color-navy, #0263C4)", borderRadius: "4px 4px 0 0" }} />
              </div>
              <span style={{ fontSize: 10, color: "var(--color-secondary)", whiteSpace: "nowrap" }}>{Number(w.week.slice(8))}/{Number(w.week.slice(5, 7))}</span>
            </div>
          ))}
        </div>
        <div style={{ display: "flex", gap: 14, padding: "0 14px 12px", fontSize: 12, color: "var(--color-secondary)" }}>
          <span><span aria-hidden style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, backgroundColor: "var(--color-navy-dim, #DCE9F8)", marginRight: 4 }} />Registered</span>
          <span><span aria-hidden style={{ display: "inline-block", width: 10, height: 10, borderRadius: 2, backgroundColor: "var(--color-navy, #0263C4)", marginRight: 4 }} />Active that week</span>
        </div>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={th}>Week of</th><th style={th}>Registered</th><th style={th}>New</th><th style={th}>Active</th></tr></thead>
          <tbody>{data.weekly.map((w) => (
            <tr key={w.week} style={{ borderTop: "1px solid var(--color-border)" }}><td style={td}>{formatDay(w.week)}</td><td style={td}>{w.registered}</td><td style={td}>{w.new_users}</td><td style={td}>{w.active}</td></tr>
          ))}</tbody>
        </table>
      </section>

      <section aria-label="Retention" style={card}>
        <h2 style={h2}>Retention: of people who joined each week, how many came back</h2>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={th}>Joined week of</th><th style={th}>People</th>{[1, 2, 3, 4].map((k) => <th key={k} style={th}>Week {k + 1}</th>)}</tr></thead>
            <tbody>{data.retention.map((c) => (
              <tr key={c.cohort} style={{ borderTop: "1px solid var(--color-border)" }}>
                <td style={td}>{formatDay(c.cohort)}</td><td style={td}>{c.size}</td>
                {[0, 1, 2, 3].map((k) => {
                  const n = c.weeks?.[k];
                  return <td key={k} style={td}>{n == null ? "" : c.size ? `${Math.round((n / c.size) * 100)}% (${n})` : "-"}</td>;
                })}
              </tr>
            ))}</tbody>
          </table>
        </div>
      </section>

      <section aria-label="Feature adoption" style={card}>
        <h2 style={h2}>Feature adoption (people using each section)</h2>
        {data.features.length === 0 ? <p style={{ ...td, color: "var(--color-secondary)" }}>No activity recorded yet.</p> : (
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={th}>Section</th><th style={th}>Last 7 days</th><th style={th}>Last 28 days</th><th style={{ ...th, width: "40%" }} /></tr></thead>
            <tbody>{data.features.map((f) => (
              <tr key={f.feature} style={{ borderTop: "1px solid var(--color-border)" }}>
                <td style={td}>{featureLabel(f.feature)}</td><td style={td}>{f.users_7d}</td><td style={td}>{f.users_28d}</td>
                <td style={td}><div aria-hidden style={{ height: 8, borderRadius: 4, backgroundColor: "var(--color-navy, #0263C4)", width: `${(f.users_28d / maxFeature) * 100}%` }} /></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </section>

      <section aria-label="LCs" style={card}>
        <div style={{ display: "flex", alignItems: "center", borderBottom: "1px solid var(--color-border, #DDE1E7)" }}>
          <h2 style={{ ...h2, borderBottom: "none", flex: 1 }}>LCs ({data.lcs.length})</h2>
          {data.lcs.length > 0 && <button type="button" onClick={exportLcs} style={{ fontSize: 13, color: "var(--color-navy)", background: "none", border: "none", cursor: "pointer", padding: "0 14px" }}>Export CSV</button>}
        </div>
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr><th style={th}>LC</th><th style={th}>MC</th><th style={th}>Members</th><th style={th}>Active 7d</th><th style={th}>Active 28d</th><th style={th}>Active rate</th><th style={th}>Last active</th></tr></thead>
            <tbody>{data.lcs.map((l, i) => {
              const rate = l.members ? l.active_7d / l.members : 0;
              return (
                <tr key={`${l.name}-${i}`} style={{ borderTop: "1px solid var(--color-border)" }}>
                  <td style={{ ...td, fontWeight: 600 }}>{l.name}</td><td style={td}>{l.mc ?? "-"}</td><td style={td}>{l.members}</td>
                  <td style={td}>{l.active_7d}</td><td style={td}>{l.active_28d}</td>
                  <td style={{ ...td, color: rate >= 0.7 ? GOOD : rate > 0 ? SHORT : "var(--color-secondary)", fontWeight: 600 }}>{l.members ? `${Math.round(rate * 100)}%` : "-"}</td>
                  <td style={td}>{l.last_active ? formatDay(l.last_active) : "Never"}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      </section>

      <section aria-label="What people said" style={card}>
        <h2 style={h2}>What people said (anonymous, last 3 months)</h2>
        {data.comments.length === 0 ? <p style={{ ...td, color: "var(--color-secondary)" }}>No comments yet. People are asked once a month on their dashboard, after their first week.</p> : (
          <ul style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {data.comments.map((c, i) => (
              <li key={i} style={{ ...td, borderTop: i ? "1px solid var(--color-border)" : undefined, display: "flex", gap: 10 }}>
                <strong style={{ color: c.rating >= 4 ? GOOD : SHORT, flexShrink: 0 }}>{c.rating}/5</strong>
                <span style={{ flex: 1 }}>{c.comment}</span>
                <span style={{ color: "var(--color-secondary)", fontSize: 12, flexShrink: 0 }}>{formatDay(c.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
