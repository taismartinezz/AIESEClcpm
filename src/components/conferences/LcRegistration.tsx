"use client";

import { useState } from "react";
import { supabase } from "@/lib/supabase";
import { Button, ErrorText, Field, Modal, Panel, inputStyle, selectStyle } from "@/components/lc/ui";
import { DELEGATE_ROLES, feeLabel, feeWithServiceCharge } from "@/lib/conferences";
import { TSHIRT_SIZES, formatMoney, registrationLabel } from "@/lib/conferenceRegistration";
import { formatDay } from "@/lib/dates";
import { askConfirm } from "@/components/ui/confirm";

export interface RegConf {
  id: string; name: string; kind: string; status: string;
  fee_amount: number | string | null; fee_currency: string | null; service_charge_pct: number | string | null; payment_deadline: string | null;
}
export interface MyRegistration {
  id: string; conference_id: string; project_id: string; delegate_role: string; phone: string | null; dietary: string | null;
  medical_notes: string | null; tshirt_size: string | null; emergency_contact_name: string | null; emergency_contact_phone: string | null;
  fee_amount: number | string | null; fee_currency: string | null; fee_status: string; status: string;
}
export interface LcDelegate {
  registration_id: string; conference_id: string; conference_name: string; name: string | null; delegate_role: string;
  fee_amount: number | string | null; fee_currency: string | null; fee_status: string; status: string;
}

const num = (v: number | string | null) => (v == null || v === "" ? null : Number(v));

/** The fee a delegate pays for this conference, with the service charge. */
export function conferenceFee(c: RegConf): string | null {
  const total = feeWithServiceCharge(num(c.fee_amount), num(c.service_charge_pct));
  return total == null ? null : formatMoney(total, c.fee_currency);
}

/** Register for a conference through your LC, or edit your registration. No payment details are collected. */
export function RegisterForm({ conference, projectId, existing, isPresident, onClose, onDone }: {
  conference: RegConf; projectId: string; existing: MyRegistration | null; isPresident: boolean; onClose: () => void; onDone: () => void;
}) {
  const summerLcp = conference.kind === "summer_lcp";
  const [role, setRole] = useState(existing?.delegate_role ?? (summerLcp || isPresident ? "LCP" : "Member"));
  const [phone, setPhone] = useState(existing?.phone ?? "");
  const [dietary, setDietary] = useState(existing?.dietary ?? "");
  const [medical, setMedical] = useState(existing?.medical_notes ?? "");
  const [tshirt, setTshirt] = useState(existing?.tshirt_size ?? "");
  const [emName, setEmName] = useState(existing?.emergency_contact_name ?? "");
  const [emPhone, setEmPhone] = useState(existing?.emergency_contact_phone ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fee = conferenceFee(conference);
  const again = existing?.status === "cancelled";

  async function submit() {
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.rpc("register_for_conference", {
      p_conference_id: conference.id, p_project_id: projectId, p_delegate_role: role,
      p_phone: phone, p_dietary: dietary, p_medical_notes: medical, p_tshirt_size: tshirt,
      p_emergency_contact_name: emName, p_emergency_contact_phone: emPhone,
    });
    setBusy(false);
    if (err) { setError(err.message); return; }
    onDone();
  }

  return (
    <Modal title={existing && !again ? `Your ${conference.name} registration` : `Register for ${conference.name}`} onClose={onClose} width={560} footer={
      <>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={() => void submit()} disabled={busy || !emName.trim() || !emPhone.trim()}>{busy ? "Saving…" : existing && !again ? "Save" : "Register"}</Button>
      </>
    }>
      {(fee || conference.payment_deadline) && (
        <p style={{ fontSize: 13, margin: "0 0 12px", padding: "8px 12px", borderRadius: 8, backgroundColor: "var(--color-navy-dim)", color: "var(--color-navy)" }}>
          {fee && <>Fee: <strong>{existing && !again && existing.fee_amount != null ? formatMoney(existing.fee_amount, existing.fee_currency) : fee}</strong> (service charge included). </>}
          {conference.payment_deadline && <>Pay by {formatDay(conference.payment_deadline)}. </>}
          Your MC tells you how to pay; the app never asks for card details.
        </p>
      )}
      <Field label="You're coming as" htmlFor="reg-role">
        <select id="reg-role" value={role} onChange={(e) => setRole(e.target.value)} style={selectStyle} disabled={summerLcp}>
          {DELEGATE_ROLES.map((r) => <option key={r} value={r}>{r}</option>)}
        </select>
      </Field>
      <Field label="Phone" htmlFor="reg-phone"><input id="reg-phone" type="tel" value={phone} maxLength={40} onChange={(e) => setPhone(e.target.value)} style={inputStyle} /></Field>
      <Field label="Dietary needs" htmlFor="reg-dietary" hint="Vegetarian, vegan, halal, allergies… The whole OC sees this, for catering.">
        <input id="reg-dietary" value={dietary} maxLength={500} onChange={(e) => setDietary(e.target.value)} style={inputStyle} />
      </Field>
      <Field label="Medical notes (optional)" htmlFor="reg-medical" hint="Only the MC, Delegate Experience and Finance see this.">
        <textarea id="reg-medical" rows={2} value={medical} maxLength={1000} onChange={(e) => setMedical(e.target.value)} style={{ ...inputStyle, height: "auto", padding: 10 }} />
      </Field>
      <Field label="T-shirt size" htmlFor="reg-tshirt">
        <select id="reg-tshirt" value={tshirt} onChange={(e) => setTshirt(e.target.value)} style={selectStyle}>
          <option value="">-</option>
          {TSHIRT_SIZES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </Field>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        <div style={{ flex: "1 1 180px" }}><Field label="Emergency contact" htmlFor="reg-em-name"><input id="reg-em-name" value={emName} maxLength={120} onChange={(e) => setEmName(e.target.value)} style={inputStyle} /></Field></div>
        <div style={{ flex: "1 1 160px" }}><Field label="Their phone" htmlFor="reg-em-phone"><input id="reg-em-phone" type="tel" value={emPhone} maxLength={40} onChange={(e) => setEmPhone(e.target.value)} style={inputStyle} /></Field></div>
      </div>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

/** One line about your registration, with edit and cancel. */
export function MyRegistrationLine({ conference, registration, onEdit, onChanged }: {
  conference: RegConf; registration: MyRegistration; onEdit: () => void; onChanged: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  async function cancel() {
    if (!(await askConfirm(`Cancel your registration for ${conference.name}?`, { confirmLabel: "Cancel registration" }))) return;
    const { error: err } = await supabase.rpc("cancel_my_registration", { p_conference_id: conference.id });
    if (err) { setError(err.message); return; }
    onChanged();
  }
  if (registration.status === "cancelled") {
    return <span style={{ fontSize: 12 }}>You cancelled your registration.</span>;
  }
  return (
    <span style={{ display: "inline-flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: 12 }}>
      <span>
        Registered as {registration.delegate_role} · <strong>{registrationLabel(registration.status)}</strong>
        {registration.fee_amount != null && <> · {formatMoney(registration.fee_amount, registration.fee_currency)} ({feeLabel(registration.fee_status)})</>}
      </span>
      {conference.status === "registration_open" && <Button variant="ghost" onClick={onEdit}>Edit</Button>}
      <Button variant="ghost" onClick={() => void cancel()}>Cancel</Button>
      <ErrorText>{error}</ErrorText>
    </span>
  );
}

/** The LCP's view: who in the LC registered, and whether their fee is settled. */
export function LcDelegatesPanel({ rows, onChanged }: { rows: LcDelegate[]; onChanged: () => void }) {
  const [error, setError] = useState<string | null>(null);
  async function cover(r: LcDelegate) {
    if (!(await askConfirm(`Cover ${r.name ?? "this delegate"}'s fee for ${r.conference_name} with LC funds?`, { confirmLabel: "Cover fee" }))) return;
    const { error: err } = await supabase.rpc("cover_registration_fee", { p_registration_id: r.registration_id });
    if (err) { setError(err.message); return; }
    onChanged();
  }
  const th: React.CSSProperties = { textAlign: "left", padding: "8px 14px", fontSize: 11, color: "var(--color-secondary)" };
  const td: React.CSSProperties = { padding: "8px 14px" };
  return (
    <Panel tour="conferences-lc-delegates" title="Your LC's delegates">
      <ErrorText>{error}</ErrorText>
      <div style={{ overflowX: "auto" }}>
        <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
          <thead><tr>{["Member", "Conference", "Role", "Fee", "Status", ""].map((h) => <th key={h} style={th}>{h}</th>)}</tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.registration_id} style={{ borderTop: "1px solid var(--color-border)", opacity: r.status === "cancelled" ? 0.6 : 1 }}>
                <td style={td}>{r.name ?? "Someone"}</td>
                <td style={td}>{r.conference_name}</td>
                <td style={td}>{r.delegate_role}</td>
                <td style={{ ...td, whiteSpace: "nowrap" }}>{r.fee_amount == null ? "-" : formatMoney(r.fee_amount, r.fee_currency)} · {feeLabel(r.fee_status)}</td>
                <td style={td}>{registrationLabel(r.status)}</td>
                <td style={{ ...td, textAlign: "right" }}>
                  {r.status !== "cancelled" && r.fee_status === "unpaid" && <Button variant="secondary" onClick={() => void cover(r)}>Cover with LC funds</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
