"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { Button, ErrorText, Field, Panel, Stat, inputStyle, selectStyle } from "@/components/lc/ui";
import { FEE_STATUSES, dayLabel, feeLabel, feeWithServiceCharge } from "@/lib/conferences";
import {
  REGISTRATION_STATUSES, countBy, dietarySummary, feeTotals, formatMoney, registrationLabel, type CateringRow, type Delegate,
} from "@/lib/conferenceRegistration";
import { downloadCsv, toCsv } from "@/lib/csv";
import type { ConferenceState } from "./useConference";

interface FeedbackDay { day_id: string; day_index: number; responses: number; average_rating: number | string | null; comments: string[] | null }

const th: React.CSSProperties = { textAlign: "left", padding: "8px 10px", fontSize: 11, color: "var(--color-secondary)", fontWeight: 700, whiteSpace: "nowrap" };
const td: React.CSSProperties = { padding: "8px 10px", verticalAlign: "top" };
const muted: React.CSSProperties = { fontSize: 13, color: "var(--color-secondary)", margin: 0 };

/**
 * Registration for the conference team. Admins, Delegate Experience and Finance
 * see every delegate; the rest of the OC sees names, LCs and dietary needs only.
 */
export default function RegistrationTab({ state, onChanged }: { state: ConferenceState; onChanged: () => void }) {
  const c = state.conference!;
  const full = state.access.admin || state.access.roleKey === "delegate_experience" || state.access.roleKey === "finance";
  const [version, setVersion] = useState(0);
  const [delegates, setDelegates] = useState<Delegate[] | null>(null);
  const [catering, setCatering] = useState<CateringRow[] | null>(null);
  const [feedback, setFeedback] = useState<FeedbackDay[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      full ? supabase.rpc("conference_delegates", { p_conference_id: c.id }) : supabase.rpc("conference_catering", { p_conference_id: c.id }),
      supabase.rpc("conference_feedback_summary", { p_conference_id: c.id }),
    ]).then(([rows, fb]) => {
      if (cancelled) return;
      const list = Array.isArray(rows.data) ? rows.data : [];
      if (full) setDelegates(list as Delegate[]);
      else setCatering(list as CateringRow[]);
      setFeedback((Array.isArray(fb.data) ? fb.data : []) as FeedbackDay[]);
      setError(rows.error?.message ?? null);
    });
    return () => { cancelled = true; };
  }, [c.id, full, version]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      {c.status !== "registration_open" && (
        <p role="status" style={{ ...muted, padding: "10px 12px", borderRadius: 8, backgroundColor: "var(--color-navy-dim)", color: "var(--color-navy)" }}>
          {c.status === "live" || c.status === "done" ? "Registration is closed." : "Delegates can register once the status is Registration open (Overview)."}
        </p>
      )}
      {state.access.admin && <FeeSettings state={state} onChanged={onChanged} />}
      <ErrorText>{error}</ErrorText>
      {full ? (
        delegates === null ? <Loading /> : <Delegates conferenceName={c.name} rows={delegates} onChanged={() => setVersion((v) => v + 1)} />
      ) : (
        catering === null ? <Loading /> : <Catering rows={catering} />
      )}
      <Feedback conferenceId={c.id} days={feedback} live={c.status === "live" || c.status === "done"} />
    </div>
  );
}

const Loading = () => <div className="animate-pulse" style={{ height: 160, borderRadius: 10, backgroundColor: "var(--color-dimmed-bg)" }} />;

function FeeSettings({ state, onChanged }: { state: ConferenceState; onChanged: () => void }) {
  const c = state.conference!;
  const [fee, setFee] = useState(c.fee_amount != null ? String(c.fee_amount) : "");
  const [currency, setCurrency] = useState(c.fee_currency ?? "EUR");
  const [service, setService] = useState(c.service_charge_pct != null ? String(c.service_charge_pct) : "");
  const [deadline, setDeadline] = useState(c.payment_deadline ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const feeNum = fee.trim() === "" ? null : Number(fee);
  const serviceNum = service.trim() === "" ? null : Number(service);
  const invalid = (feeNum != null && (!Number.isFinite(feeNum) || feeNum < 0)) || (serviceNum != null && (!Number.isFinite(serviceNum) || serviceNum < 0 || serviceNum > 100)) || !/^[A-Z]{3}$/.test(currency);

  async function save() {
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.from("conferences")
      .update({ fee_amount: feeNum, fee_currency: currency, service_charge_pct: serviceNum, payment_deadline: deadline || null }).eq("id", c.id);
    setBusy(false);
    if (err) { setError(err.message); return; }
    setSaved(true);
    onChanged();
  }

  const total = feeWithServiceCharge(feeNum, serviceNum);
  return (
    <Panel tour="conference-fee" title="Fee">
      <div style={{ padding: "10px 14px" }}>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <div style={{ flex: "1 1 120px" }}><Field label="Fee" htmlFor="fee-amount"><input id="fee-amount" inputMode="decimal" value={fee} onChange={(e) => { setFee(e.target.value); setSaved(false); }} style={inputStyle} /></Field></div>
          <div style={{ flex: "0 1 100px" }}><Field label="Currency" htmlFor="fee-currency"><input id="fee-currency" value={currency} maxLength={3} onChange={(e) => { setCurrency(e.target.value.toUpperCase()); setSaved(false); }} style={inputStyle} /></Field></div>
          <div style={{ flex: "1 1 120px" }}><Field label="Service charge (%)" htmlFor="fee-service"><input id="fee-service" inputMode="decimal" value={service} onChange={(e) => { setService(e.target.value); setSaved(false); }} style={inputStyle} /></Field></div>
          <div style={{ flex: "1 1 150px" }}><Field label="Payment deadline" htmlFor="fee-deadline"><input id="fee-deadline" type="date" value={deadline} onChange={(e) => { setDeadline(e.target.value); setSaved(false); }} style={inputStyle} /></Field></div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <Button onClick={() => void save()} disabled={busy || invalid}>Save</Button>
          <span style={{ fontSize: 13 }}>{total != null && !invalid ? <>Delegates pay <strong>{formatMoney(total, currency)}</strong></> : "No fee set"}</span>
          {saved && <span role="status" style={muted}>Saved</span>}
        </div>
        <p style={{ ...muted, fontSize: 12, marginTop: 8 }}>
          Payments happen outside the app. Only whether a fee is paid is recorded here, never card or bank details.
          A delegate&apos;s fee is fixed when they register.
        </p>
        <ErrorText>{error}</ErrorText>
      </div>
    </Panel>
  );
}

function Delegates({ conferenceName, rows, onChanged }: { conferenceName: string; rows: Delegate[]; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const active = rows.filter((r) => r.status !== "cancelled");
  const totals = feeTotals(rows);
  const currency = rows.find((r) => r.fee_currency)?.fee_currency ?? "EUR";
  const shown = rows.filter((r) => !filter || r.lc_name === filter);

  async function update(r: Delegate, patch: { status?: string; fee_status?: string }) {
    setError(null);
    const { error: err } = await supabase.rpc("set_registration_status", { p_registration_id: r.registration_id, p_status: patch.status ?? null, p_fee_status: patch.fee_status ?? null });
    if (err) { setError(err.message); return; }
    onChanged();
  }

  function exportCsv() {
    downloadCsv(`${conferenceName.replace(/[^\w-]+/g, "-")}-delegates.csv`, toCsv(rows, [
      { header: "Name", value: (r) => r.name }, { header: "Email", value: (r) => r.email }, { header: "LC", value: (r) => r.lc_name },
      { header: "Role", value: (r) => r.delegate_role }, { header: "Status", value: (r) => registrationLabel(r.status) },
      { header: "Fee", value: (r) => (r.fee_amount == null ? null : Number(r.fee_amount).toFixed(2)) }, { header: "Currency", value: (r) => r.fee_currency },
      { header: "Fee status", value: (r) => feeLabel(r.fee_status) }, { header: "Phone", value: (r) => r.phone },
      { header: "Dietary", value: (r) => r.dietary }, { header: "Medical", value: (r) => r.medical_notes }, { header: "T-shirt", value: (r) => r.tshirt_size },
      { header: "Emergency contact", value: (r) => r.emergency_contact_name }, { header: "Emergency phone", value: (r) => r.emergency_contact_phone },
      { header: "Registered", value: (r) => r.created_at.slice(0, 10) },
    ]));
  }

  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 10 }}>
        <Stat label="Delegates" value={String(active.length)} note={rows.length > active.length ? `${rows.length - active.length} cancelled` : undefined} />
        <Stat label="Paid" value={formatMoney(totals.paid, currency)} />
        <Stat label="Covered by LCs" value={formatMoney(totals.covered, currency)} />
        <Stat label="Still due" value={formatMoney(totals.unpaid, currency)} note={`${totals.unpaidCount} unpaid`} />
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 16 }}>
        <Panel title="By LC"><CountList rows={countBy(active, (r) => r.lc_name)} empty="Nobody yet." /></Panel>
        <Panel title="By role"><CountList rows={countBy(active, (r) => r.delegate_role)} empty="Nobody yet." /></Panel>
        <Panel title="Dietary needs"><CountList rows={dietarySummary(active)} empty="No dietary needs." /></Panel>
      </div>
      <Panel tour="conference-delegates" title={`Delegates (${rows.length})`} action={rows.length ? <Button variant="secondary" onClick={exportCsv}>Export CSV</Button> : undefined}>
        <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
          <ErrorText>{error}</ErrorText>
          {rows.length === 0 ? <p style={muted}>No registrations yet.</p> : (
            <>
              <select aria-label="LC" value={filter} onChange={(e) => setFilter(e.target.value)} style={{ ...selectStyle, width: "auto", height: 36 }}>
                <option value="">All LCs</option>
                {countBy(rows, (r) => r.lc_name).map((l) => <option key={l.key} value={l.key}>{l.key}</option>)}
              </select>
              <div style={{ overflowX: "auto" }}>
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead><tr><th style={th}>Delegate</th><th style={th}>LC</th><th style={th}>Role</th><th style={th}>Needs</th><th style={th}>Fee</th><th style={th}>Fee status</th><th style={th}>Status</th></tr></thead>
                  <tbody>
                    {shown.map((r) => (
                      <tr key={r.registration_id} style={{ borderTop: "1px solid var(--color-border)", opacity: r.status === "cancelled" ? 0.6 : 1 }}>
                        <td style={td}><strong>{r.name ?? "Someone"}</strong>{r.email && <span style={{ display: "block", fontSize: 11, color: "var(--color-secondary)" }}>{r.email}</span>}</td>
                        <td style={td}>{r.lc_name}</td>
                        <td style={td}>{r.delegate_role}</td>
                        <td style={{ ...td, fontSize: 12 }}>
                          {[r.dietary, r.medical_notes && `Medical: ${r.medical_notes}`, r.tshirt_size && `T-shirt ${r.tshirt_size}`].filter(Boolean).join(" · ") || "-"}
                          {r.emergency_contact_name && <span style={{ display: "block", color: "var(--color-secondary)" }}>Emergency: {r.emergency_contact_name} {r.emergency_contact_phone ?? ""}</span>}
                        </td>
                        <td style={{ ...td, whiteSpace: "nowrap" }}>{r.fee_amount == null ? "-" : formatMoney(r.fee_amount, r.fee_currency)}</td>
                        <td style={td}>
                          <select aria-label={`Fee status for ${r.name ?? "delegate"}`} value={r.fee_status} onChange={(e) => void update(r, { fee_status: e.target.value })} style={{ ...selectStyle, height: 32, width: "auto" }}>
                            {FEE_STATUSES.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
                          </select>
                        </td>
                        <td style={td}>
                          <select aria-label={`Status for ${r.name ?? "delegate"}`} value={r.status} onChange={(e) => void update(r, { status: e.target.value })} style={{ ...selectStyle, height: 32, width: "auto" }}>
                            {REGISTRATION_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </Panel>
    </>
  );
}

function Catering({ rows }: { rows: CateringRow[] }) {
  return (
    <>
      <Panel title="Dietary needs"><CountList rows={dietarySummary(rows)} empty="No dietary needs." /></Panel>
      <Panel tour="conference-catering" title={`Delegates (${rows.length})`}>
        <div style={{ padding: "10px 14px" }}>
          <p style={{ ...muted, fontSize: 12, marginBottom: 8 }}>Names, LCs and dietary needs. Contact and payment details are with Delegate Experience and Finance.</p>
          {rows.length === 0 ? <p style={muted}>No registrations yet.</p> : (
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead><tr><th style={th}>Delegate</th><th style={th}>LC</th><th style={th}>Role</th><th style={th}>Dietary</th></tr></thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} style={{ borderTop: "1px solid var(--color-border)" }}>
                    <td style={td}>{r.name ?? "Someone"}</td><td style={td}>{r.lc_name}</td><td style={td}>{r.delegate_role}</td><td style={td}>{r.dietary ?? "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Panel>
    </>
  );
}

function CountList({ rows, empty }: { rows: { key: string; count: number }[]; empty: string }) {
  if (rows.length === 0) return <p style={{ ...muted, padding: "10px 14px" }}>{empty}</p>;
  return (
    <ul style={{ listStyle: "none", margin: 0, padding: "6px 14px 10px" }}>
      {rows.map((r) => (
        <li key={r.key} style={{ display: "flex", justifyContent: "space-between", fontSize: 13, padding: "4px 0", borderTop: "1px solid var(--color-border)" }}>
          <span>{r.key}</span><strong>{r.count}</strong>
        </li>
      ))}
    </ul>
  );
}

function Feedback({ conferenceId, days, live }: { conferenceId: string; days: FeedbackDay[]; live: boolean }) {
  const [copied, setCopied] = useState<string | null>(null);
  const link = (index: number) => `${typeof window === "undefined" ? "" : window.location.origin}/conferences/${conferenceId}/feedback/${index}`;
  async function copy(index: number, id: string) {
    try { await navigator.clipboard.writeText(link(index)); setCopied(id); } catch { setCopied(null); }
  }
  return (
    <Panel tour="conference-feedback" title="Daily feedback">
      <div style={{ padding: "10px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
        <p style={{ ...muted, fontSize: 12 }}>
          Share each day&apos;s link with delegates at the end of the day. {live ? "" : "Links open when the conference is live."} Answers are anonymous to the team.
        </p>
        {days.length === 0 ? <p style={muted}>Set up the days on Overview first.</p> : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead><tr><th style={th}>Day</th><th style={th}>Responses</th><th style={th}>Average</th><th style={th}>Link</th></tr></thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.day_id} style={{ borderTop: "1px solid var(--color-border)" }}>
                  <td style={td}>{dayLabel(d.day_index)}</td>
                  <td style={td}>{d.responses}</td>
                  <td style={td}>{d.average_rating == null ? "-" : `${Number(d.average_rating).toFixed(1)} / 5`}</td>
                  <td style={td}>
                    <Button variant="ghost" onClick={() => void copy(d.day_index, d.day_id)}>{copied === d.day_id ? "Copied" : "Copy link"}</Button>
                    {d.comments && d.comments.length > 0 && (
                      <details style={{ marginTop: 4 }}>
                        <summary style={{ fontSize: 12, cursor: "pointer" }}>{d.comments.length} comment{d.comments.length === 1 ? "" : "s"}</summary>
                        <ul style={{ margin: "4px 0 0", paddingLeft: 18, fontSize: 12 }}>{d.comments.map((cm, i) => <li key={i}>{cm}</li>)}</ul>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Panel>
  );
}

