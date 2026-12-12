"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import PageHeader from "@/components/ui/PageHeader";
import { NeedsDatabase } from "@/components/ui/TeachingEmpty";
import { useProject } from "@/context/ProjectContext";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { Button, ErrorText, Field, Modal, Panel, inputStyle, selectStyle } from "@/components/lc/ui";
import { applicationLabel, kindLabel, statusLabel, type ConferenceKind } from "@/lib/conferences";
import { formatDay } from "@/lib/dates";
import { askConfirm } from "@/components/ui/confirm";
import { LcDelegatesPanel, MyRegistrationLine, RegisterForm, conferenceFee, type LcDelegate, type MyRegistration, type RegConf } from "@/components/conferences/LcRegistration";

interface Conf extends RegConf { kind: ConferenceKind; edition_year: number; starts_on: string | null; ends_on: string | null; venue: string | null }
interface Role { id: string; conference_id: string; title: string; description: string | null; seats: number }
interface MyApp { id: string; conference_id: string; conference_name: string; oc_role: string; second_role: string | null; status: string; created_at: string }
interface LcApplicant { application_id: string; conference_name: string; member_name: string | null; oc_role: string; status: string }

/**
 * Conferences in your LC: your MC's conferences, OC calls you can apply to,
 * your applications, the conferences you're on the OC of, registration, and
 * (for the LCP) which of the LC's members applied or registered.
 */
export default function ConferencesPage() {
  const { projectId, userId, role } = useProject();
  const [confs, setConfs] = useState<Conf[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [mine, setMine] = useState<MyApp[]>([]);
  const [onOc, setOnOc] = useState<string[]>([]);
  const [lcApplicants, setLcApplicants] = useState<LcApplicant[]>([]);
  const [applying, setApplying] = useState<Conf | null>(null);
  const [registrations, setRegistrations] = useState<MyRegistration[]>([]);
  const [lcDelegates, setLcDelegates] = useState<LcDelegate[]>([]);
  const [registering, setRegistering] = useState<Conf | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const reload = () => setVersion((v) => v + 1);

  useEffect(() => {
    if (!isSupabaseConfigured || !userId) return;
    let cancelled = false;
    (async () => {
      const [c, r, m, members, applicants, regs, delegates] = await Promise.all([
        supabase.from("conferences").select("id, kind, name, edition_year, starts_on, ends_on, venue, status, fee_amount, fee_currency, service_charge_pct, payment_deadline").order("starts_on", { ascending: true }),
        supabase.from("conference_oc_roles").select("id, conference_id, title, description, seats").order("sort_order"),
        supabase.rpc("my_oc_applications"),
        supabase.from("conference_members").select("conference_id").eq("user_id", userId),
        role === "president" && projectId ? supabase.rpc("lc_oc_applicants", { p_project_id: projectId }) : Promise.resolve({ data: [], error: null }),
        supabase.from("conference_registrations").select("*").eq("user_id", userId),
        role === "president" && projectId ? supabase.rpc("lc_conference_delegates", { p_project_id: projectId }) : Promise.resolve({ data: [], error: null }),
      ]);
      if (cancelled) return;
      // Before migration 20261211002: nothing to show, and no error.
      if (c.error) { setError(c.error.code === "42P01" || c.error.code === "PGRST205" ? null : c.error.message); return; }
      setConfs(((c.data ?? []) as Conf[]).filter((x) => x.status !== "draft"));
      setRoles((r.data ?? []) as Role[]);
      setMine((Array.isArray(m.data) ? m.data : []) as MyApp[]);
      setOnOc(((members.data ?? []) as { conference_id: string }[]).map((x) => x.conference_id));
      setLcApplicants((Array.isArray(applicants.data) ? applicants.data : []) as LcApplicant[]);
      setRegistrations((regs.data ?? []) as MyRegistration[]);
      setLcDelegates((Array.isArray(delegates.data) ? delegates.data : []) as LcDelegate[]);
    })();
    return () => { cancelled = true; };
  }, [userId, projectId, role, version]);

  async function withdraw(app: MyApp) {
    if (!(await askConfirm(`Withdraw your application for ${app.oc_role} at ${app.conference_name}?`, { confirmLabel: "Withdraw" }))) return;
    const { error: err } = await supabase.rpc("withdraw_oc_application", { p_application_id: app.id });
    if (err) { setError(err.message); return; }
    reload();
  }

  const activeApp = (confId: string) => mine.find((a) => a.conference_id === confId && a.status !== "withdrawn");
  const myOcConfs = confs.filter((c) => onOc.includes(c.id));
  const myRegistration = (confId: string) => registrations.find((x) => x.conference_id === confId) ?? null;
  // The Summer LCP Conference is for LC presidents only.
  const canRegister = (c: Conf) => c.status === "registration_open" && !!projectId && (c.kind !== "summer_lcp" || role === "president");

  return (
    <div className="flex flex-col h-full">
      <PageHeader title="Conferences" subtitle="FallCo, WNCo, SpringCo and the Summer LCP Conference: apply for the OC, register, and follow your applications." />
      <div className="flex-1 overflow-auto">
        <div style={{ padding: "20px clamp(16px, 3vw, 28px)", maxWidth: 1100, width: "100%", display: "flex", flexDirection: "column", gap: 16 }}>
        {!isSupabaseConfigured ? (
          <NeedsDatabase what="Conferences">Your MC&apos;s conferences, OC applications and registration.</NeedsDatabase>
        ) : (
          <>
            <ErrorText>{error}</ErrorText>
            {myOcConfs.length > 0 && (
              <Panel tour="conferences-oc" title="Your OC">
                <ul style={{ listStyle: "none", margin: 0, padding: "10px 14px", display: "flex", flexDirection: "column", gap: 6 }}>
                  {myOcConfs.map((c) => (
                    <li key={c.id}><Link href={`/conferences/${c.id}`} style={{ fontSize: 14, fontWeight: 600, color: "var(--color-navy)" }}>Open {c.name}</Link></li>
                  ))}
                </ul>
              </Panel>
            )}

            <Panel tour="conferences-list" title="Your MC's conferences">
              <div style={{ padding: "10px 14px" }}>
                {confs.length === 0 ? (
                  <p style={{ fontSize: 13, color: "var(--color-secondary)", margin: 0 }}>
                    Nothing announced yet. When your MC opens OC applications or registration for a conference, it shows here.
                  </p>
                ) : (
                  <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
                    {confs.map((c) => {
                      const app = activeApp(c.id);
                      return (
                        <li key={c.id} style={{ border: "1px solid var(--color-border)", borderRadius: 8, padding: "10px 12px" }}>
                          <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10 }}>
                            <strong style={{ fontSize: 14, flex: "1 1 160px" }}>{c.name}</strong>
                            <span style={{ fontSize: 12, color: "var(--color-secondary)" }}>
                              {kindLabel(c.kind)}{c.starts_on ? ` · ${formatDay(c.starts_on)}` : ""}{c.venue ? ` · ${c.venue}` : ""}
                            </span>
                            <span style={{ fontSize: 11, fontWeight: 600, padding: "2px 8px", borderRadius: 999, backgroundColor: "var(--color-navy-dim)", color: "var(--color-navy)" }}>{statusLabel(c.status)}</span>
                          </div>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginTop: 8, alignItems: "center" }}>
                            {c.status === "oc_open" && !app && !onOc.includes(c.id) && <Button onClick={() => setApplying(c)}>Apply for the OC</Button>}
                            {app && <span style={{ fontSize: 12 }}>Your OC application: <strong>{applicationLabel(app.status)}</strong></span>}
                            {(() => {
                              const reg = myRegistration(c.id);
                              if (reg && reg.status !== "cancelled") return <MyRegistrationLine conference={c} registration={reg} onEdit={() => setRegistering(c)} onChanged={reload} />;
                              if (canRegister(c)) return <Button onClick={() => setRegistering(c)}>{reg ? "Register again" : "Register"}{conferenceFee(c) ? ` · ${conferenceFee(c)}` : ""}</Button>;
                              if (c.status === "registration_open" && c.kind === "summer_lcp") return <span style={{ fontSize: 12, color: "var(--color-secondary)" }}>Registration is for LC presidents.</span>;
                              return null;
                            })()}
                            <Link href={`/conferences/${c.id}`} style={{ fontSize: 13, color: "var(--color-navy)" }}>Details</Link>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </Panel>

            {mine.length > 0 && (
              <Panel tour="conferences-applications" title="Your applications">
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead><tr>{["Conference", "Role", "Status", ""].map((h) => <th key={h} style={{ textAlign: "left", padding: "8px 14px", fontSize: 11, color: "var(--color-secondary)" }}>{h}</th>)}</tr></thead>
                  <tbody>
                    {mine.map((a) => (
                      <tr key={a.id} style={{ borderTop: "1px solid var(--color-border)" }}>
                        <td style={{ padding: "8px 14px" }}>{a.conference_name}</td>
                        <td style={{ padding: "8px 14px" }}>{a.oc_role}{a.second_role ? ` (then ${a.second_role})` : ""}</td>
                        <td style={{ padding: "8px 14px" }}>{applicationLabel(a.status)}</td>
                        <td style={{ padding: "8px 14px", textAlign: "right" }}>
                          {["applied", "shortlisted", "interview"].includes(a.status) && <Button variant="ghost" onClick={() => void withdraw(a)}>Withdraw</Button>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
            )}

            {role === "president" && lcDelegates.length > 0 && <LcDelegatesPanel rows={lcDelegates} onChanged={reload} />}

            {role === "president" && lcApplicants.length > 0 && (
              <Panel title="Your LC's OC applicants">
                <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
                  <thead><tr>{["Member", "Conference", "Role", "Status"].map((h) => <th key={h} style={{ textAlign: "left", padding: "8px 14px", fontSize: 11, color: "var(--color-secondary)" }}>{h}</th>)}</tr></thead>
                  <tbody>
                    {lcApplicants.map((a) => (
                      <tr key={a.application_id} style={{ borderTop: "1px solid var(--color-border)" }}>
                        <td style={{ padding: "8px 14px" }}>{a.member_name ?? "Someone"}</td>
                        <td style={{ padding: "8px 14px" }}>{a.conference_name}</td>
                        <td style={{ padding: "8px 14px" }}>{a.oc_role}</td>
                        <td style={{ padding: "8px 14px" }}>{applicationLabel(a.status)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Panel>
            )}
          </>
        )}
        </div>
      </div>
      {registering && projectId && (
        <RegisterForm conference={registering} projectId={projectId} existing={myRegistration(registering.id)} isPresident={role === "president"}
          onClose={() => setRegistering(null)} onDone={() => { setRegistering(null); reload(); }} />
      )}
      {applying && (
        <ApplyForm conference={applying} roles={roles.filter((r) => r.conference_id === applying.id)} projectId={projectId}
          onClose={() => setApplying(null)} onDone={() => { setApplying(null); reload(); }} />
      )}
    </div>
  );
}

function ApplyForm({ conference, roles, projectId, onClose, onDone }: { conference: Conf; roles: Role[]; projectId: string | null; onClose: () => void; onDone: () => void }) {
  const [first, setFirst] = useState(roles[0]?.id ?? "");
  const [second, setSecond] = useState("");
  const [motivation, setMotivation] = useState("");
  const [experience, setExperience] = useState("");
  const [availability, setAvailability] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.rpc("apply_to_oc", {
      p_conference_id: conference.id, p_oc_role_id: first, p_second_role_id: second || null, p_project_id: projectId,
      p_motivation: motivation, p_experience: experience, p_availability: availability, p_answers: {},
    });
    setBusy(false);
    if (err) { setError(err.message); return; }
    onDone();
  }

  const area = { ...inputStyle, height: "auto", padding: 10 } as const;
  const description = roles.find((r) => r.id === first)?.description;
  return (
    <Modal title={`Apply for the ${conference.name} OC`} onClose={onClose} width={540} footer={
      <>
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={() => void submit()} disabled={busy || !first || !motivation.trim()}>{busy ? "Sending…" : "Send application"}</Button>
      </>
    }>
      <Field label="Role you want" htmlFor="apply-role" hint={description ?? undefined}>
        <select id="apply-role" value={first} onChange={(e) => { setFirst(e.target.value); if (second === e.target.value) setSecond(""); }} style={selectStyle}>
          {roles.map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
        </select>
      </Field>
      <Field label="Second choice (optional)" htmlFor="apply-second">
        <select id="apply-second" value={second} onChange={(e) => setSecond(e.target.value)} style={selectStyle}>
          <option value="">None</option>
          {roles.filter((r) => r.id !== first).map((r) => <option key={r.id} value={r.id}>{r.title}</option>)}
        </select>
      </Field>
      <Field label="Why you want this role" htmlFor="apply-motivation">
        <textarea id="apply-motivation" rows={4} maxLength={4000} value={motivation} onChange={(e) => setMotivation(e.target.value)} style={area} />
      </Field>
      <Field label="Relevant experience" htmlFor="apply-experience">
        <textarea id="apply-experience" rows={3} maxLength={4000} value={experience} onChange={(e) => setExperience(e.target.value)} style={area} />
      </Field>
      <Field label="Availability" htmlFor="apply-availability" hint="Weekly hours, and any dates you can't make.">
        <input id="apply-availability" maxLength={1000} value={availability} onChange={(e) => setAvailability(e.target.value)} style={inputStyle} />
      </Field>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}
