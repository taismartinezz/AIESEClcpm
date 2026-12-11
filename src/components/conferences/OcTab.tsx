"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { authedPost } from "@/lib/api-client";
import { Button, ErrorText, Field, Modal, Panel, inputStyle } from "@/components/lc/ui";
import { APPLICATION_STATUSES, applicationLabel, type ApplicationStatus } from "@/lib/conferences";
import { formatDay } from "@/lib/dates";
import type { ConferenceState, OcRole } from "./useConference";

interface Application {
  id: string; user_id: string; applicant_name: string | null; lc_name: string | null;
  oc_role_id: string; oc_role: string; second_role_id: string | null; second_role: string | null;
  motivation: string | null; experience: string | null; availability: string | null; answers: Record<string, unknown>;
  status: ApplicationStatus; reviewer_notes: string | null; decided_at: string | null; created_at: string;
}

const PIPELINE: ApplicationStatus[] = ["applied", "shortlisted", "interview", "accepted", "rejected"];

/** OC roles with their seats, and (for admins) the applications pipeline. */
export default function OcTab({ state, onChanged }: { state: ConferenceState; onChanged: () => void }) {
  const c = state.conference!;
  const { admin } = state.access;
  const [apps, setApps] = useState<Application[]>([]);
  const [appsVersion, setAppsVersion] = useState(0);
  const [open, setOpen] = useState<Application | null>(null);
  const [editingRole, setEditingRole] = useState<OcRole | "new" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!admin) return;
    let cancelled = false;
    supabase.rpc("conference_applications", { p_conference_id: c.id }).then(({ data, error: err }) => {
      if (cancelled) return;
      if (err) { setError(err.message); return; }
      setApps((Array.isArray(data) ? data : []) as Application[]);
    });
    return () => { cancelled = true; };
  }, [admin, c.id, appsVersion]);

  const filled = (roleId: string) => state.people.filter((p) => p.oc_role_id === roleId).length;

  async function toggleApplications() {
    setError(null);
    const status = c.status === "oc_open" ? "planning" : "oc_open";
    const { error: err } = await supabase.from("conferences").update({ status }).eq("id", c.id);
    if (err) { setError(err.message); return; }
    onChanged();
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <Panel tour="conference-oc-roles" title="OC roles" action={admin ? (
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <Button variant="secondary" onClick={() => setEditingRole("new")}>Add role</Button>
          <Button onClick={() => void toggleApplications()}>{c.status === "oc_open" ? "Close OC applications" : "Open OC applications"}</Button>
        </div>
      ) : undefined}>
        <ul style={{ listStyle: "none", margin: 0, padding: 12, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 8 }}>
          {state.roles.map((r) => {
            const n = filled(r.id);
            const holders = state.people.filter((p) => p.oc_role_id === r.id).map((p) => p.name ?? "Someone");
            return (
              <li key={r.id} style={{ border: "1px solid var(--color-border)", borderRadius: 8, padding: "10px 12px", fontSize: 13 }}>
                <div style={{ display: "flex", alignItems: "baseline", gap: 6 }}>
                  <strong style={{ flex: 1 }}>{r.title}</strong>
                  <span style={{ fontSize: 12, fontVariantNumeric: "tabular-nums", color: n >= r.seats ? "var(--color-success)" : "var(--color-secondary)" }}>{n} / {r.seats}</span>
                </div>
                {r.description && <p style={{ fontSize: 12, color: "var(--color-secondary)", margin: "4px 0 0" }}>{r.description}</p>}
                {holders.length > 0 && <p style={{ fontSize: 12, margin: "6px 0 0" }}>{holders.join(", ")}</p>}
                {admin && <button type="button" onClick={() => setEditingRole(r)} style={{ marginTop: 6, fontSize: 12, color: "var(--color-navy)", background: "none", border: "none", padding: 0, cursor: "pointer" }}>Edit</button>}
              </li>
            );
          })}
        </ul>
        <ErrorText>{error}</ErrorText>
      </Panel>

      {admin && (
        <Panel tour="conference-applications" title={`Applications (${apps.filter((a) => a.status !== "withdrawn").length})`}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8, padding: 12 }}>
            {PIPELINE.map((status) => {
              const list = apps.filter((a) => a.status === status);
              return (
                <section key={status} aria-label={applicationLabel(status)} style={{ backgroundColor: "var(--color-canvas)", borderRadius: 8, padding: 8, minHeight: 80 }}>
                  <h3 style={{ fontSize: 12, fontWeight: 700, color: "var(--color-secondary)", margin: "0 0 6px" }}>{applicationLabel(status)} ({list.length})</h3>
                  {list.map((a) => (
                    <button key={a.id} type="button" onClick={() => setOpen(a)}
                      style={{ display: "block", width: "100%", textAlign: "left", marginBottom: 6, padding: "8px 10px", borderRadius: 7, border: "1px solid var(--color-border)", backgroundColor: "var(--color-surface)", cursor: "pointer", fontFamily: "inherit" }}>
                      <span style={{ display: "block", fontSize: 13, fontWeight: 600 }}>{a.applicant_name ?? "Someone"}</span>
                      <span style={{ display: "block", fontSize: 11, color: "var(--color-secondary)" }}>{a.oc_role}{a.lc_name ? ` · ${a.lc_name}` : ""}</span>
                    </button>
                  ))}
                </section>
              );
            })}
          </div>
        </Panel>
      )}

      {open && <ApplicationPanel app={open} onClose={() => setOpen(null)} onDecided={() => { setOpen(null); setAppsVersion((v) => v + 1); onChanged(); }} />}
      {editingRole && <RoleEditor conferenceId={c.id} role={editingRole === "new" ? null : editingRole} onClose={() => setEditingRole(null)} onSaved={() => { setEditingRole(null); onChanged(); }} />}
    </div>
  );
}

function ApplicationPanel({ app, onClose, onDecided }: { app: Application; onClose: () => void; onDecided: () => void }) {
  const [notes, setNotes] = useState(app.reviewer_notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function decide(status: ApplicationStatus) {
    setBusy(true);
    setError(null);
    const { error: err } = await supabase.rpc("decide_oc_application", { p_application_id: app.id, p_status: status, p_notes: notes.trim() || null });
    if (err) { setBusy(false); setError(err.message); return; }
    // Email them too, when the server can (best effort: the in-app notification is already there).
    if (status !== app.status && status !== "applied") {
      await authedPost("/api/conferences/application-email", { applicationId: app.id }).catch(() => null);
    }
    setBusy(false);
    onDecided();
  }

  const block = (label: string, text: string | null) => text ? (
    <div style={{ marginBottom: 12 }}>
      <h3 style={{ fontSize: 12, fontWeight: 700, color: "var(--color-secondary)", margin: "0 0 4px" }}>{label}</h3>
      <p style={{ fontSize: 13, margin: 0, whiteSpace: "pre-wrap" }}>{text}</p>
    </div>
  ) : null;
  const answers = Object.entries(app.answers ?? {});

  return (
    <Modal title={app.applicant_name ?? "Application"} onClose={onClose} width={560} footer={
      <>
        {APPLICATION_STATUSES.filter((s) => s.id !== "withdrawn" && s.id !== app.status).map((s) => (
          <Button key={s.id} variant={s.id === "accepted" ? "primary" : s.id === "rejected" ? "danger" : "secondary"} disabled={busy || app.status === "withdrawn"} onClick={() => void decide(s.id)}>
            {s.id === "accepted" ? "Accept" : s.id === "rejected" ? "Reject" : s.id === "shortlisted" ? "Shortlist" : s.id === "interview" ? "Interview" : "Back to applied"}
          </Button>
        ))}
      </>
    }>
      <p style={{ fontSize: 13, color: "var(--color-secondary)", margin: "0 0 12px" }}>
        {app.oc_role}{app.second_role ? ` (second choice: ${app.second_role})` : ""}{app.lc_name ? ` · ${app.lc_name}` : ""} · applied {formatDay(app.created_at)} · {applicationLabel(app.status)}
      </p>
      {block("Motivation", app.motivation)}
      {block("Relevant experience", app.experience)}
      {block("Availability", app.availability)}
      {answers.map(([q, a]) => block(q, String(a)))}
      <Field label="Reviewer notes (never shown to the applicant)" htmlFor="app-notes">
        <textarea id="app-notes" value={notes} maxLength={4000} onChange={(e) => setNotes(e.target.value)} rows={3} style={{ ...inputStyle, height: "auto", padding: 10 }} />
      </Field>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}

function RoleEditor({ conferenceId, role, onClose, onSaved }: { conferenceId: string; role: OcRole | null; onClose: () => void; onSaved: () => void }) {
  const [title, setTitle] = useState(role?.title ?? "");
  const [description, setDescription] = useState(role?.description ?? "");
  const [seats, setSeats] = useState(String(role?.seats ?? 1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    const row = { title: title.trim(), description: description.trim() || null, seats: Number(seats) || 0 };
    const { error: err } = role
      ? await supabase.from("conference_oc_roles").update(row).eq("id", role.id)
      : await supabase.from("conference_oc_roles").insert({ ...row, conference_id: conferenceId, sort_order: 100 });
    setBusy(false);
    if (err) { setError(err.message); return; }
    onSaved();
  }

  async function remove() {
    if (!role) return;
    setBusy(true);
    const { error: err } = await supabase.from("conference_oc_roles").delete().eq("id", role.id);
    setBusy(false);
    if (err) { setError(err.message); return; }
    onSaved();
  }

  return (
    <Modal title={role ? `Edit ${role.title}` : "Add an OC role"} onClose={onClose} footer={
      <>
        {role && !role.key && <Button variant="danger" onClick={() => void remove()} disabled={busy}>Delete</Button>}
        <Button variant="secondary" onClick={onClose}>Cancel</Button>
        <Button onClick={() => void save()} disabled={busy || !title.trim()}>Save</Button>
      </>
    }>
      <Field label="Title" htmlFor="role-title"><input id="role-title" value={title} maxLength={80} onChange={(e) => setTitle(e.target.value)} style={inputStyle} /></Field>
      <Field label="Seats" htmlFor="role-seats"><input id="role-seats" type="number" min={0} max={100} value={seats} onChange={(e) => setSeats(e.target.value)} style={inputStyle} /></Field>
      <Field label="What they do" htmlFor="role-desc"><textarea id="role-desc" value={description} maxLength={1000} rows={3} onChange={(e) => setDescription(e.target.value)} style={{ ...inputStyle, height: "auto", padding: 10 }} /></Field>
      <ErrorText>{error}</ErrorText>
    </Modal>
  );
}
