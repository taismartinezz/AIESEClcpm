"use client";

import { useEffect, useState } from "react";
import { Puzzle } from "lucide-react";
import { supabase, isSupabaseConfigured } from "@/lib/supabase";
import { Button, ErrorText, selectStyle } from "@/components/lc/ui";
import { asPuzzle, puzzleProgress, type LcPuzzle } from "@/lib/lcPuzzle";

/**
 * The LC filling in like a puzzle: who has joined, department by department,
 * against the positions EXPA lists. The LCP also sees who EXPA says hasn't
 * joined yet and accepts the people waiting (no position on EXPA). A VP sees
 * who's missing in the departments they lead. Hidden before migration
 * 20261211001 runs.
 */
export default function LcPuzzleCard({ projectId }: { projectId: string | null }) {
  const [puzzle, setPuzzle] = useState<LcPuzzle | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [choice, setChoice] = useState<Record<string, { role: string; department: string }>>({});

  // Bumped after accepting or declining, to load the puzzle again.
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!projectId || !isSupabaseConfigured) return;
    let cancelled = false;
    supabase.rpc("lc_puzzle", { p_project_id: projectId }).then(({ data, error: err }) => {
      if (!cancelled) setPuzzle(!err ? asPuzzle(data) : null);
    });
    return () => { cancelled = true; };
  }, [projectId, version]);

  if (!puzzle) return null;
  const { placed, total, pct } = puzzleProgress(puzzle);

  async function decide(requestId: string, accept: boolean) {
    setBusy(requestId);
    setError("");
    const pick = choice[requestId] ?? { role: "member", department: "" };
    const { error: err } = accept
      ? await supabase.rpc("accept_join_request", { p_request: requestId, p_role: pick.role, p_department: pick.department || null })
      : await supabase.rpc("decline_join_request", { p_request: requestId });
    setBusy(null);
    if (err) { setError(err.message); return; }
    setVersion((v) => v + 1);
  }

  const missingNames = (list: { name: string | null; role: string }[] | null) =>
    (list ?? []).map((m) => `${m.name ?? "Someone"}${m.role === "vp" ? " (VP)" : m.role === "president" ? " (LCP)" : ""}`).join(", ");

  return (
    <section aria-label="Your LC, piece by piece" style={{ backgroundColor: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 10, overflow: "hidden", boxShadow: "0 1px 3px rgba(0,0,0,0.05)" }}>
      <header style={{ display: "flex", alignItems: "center", gap: 8, padding: "12px 14px 10px", borderBottom: "1px solid var(--color-border)" }}>
        <Puzzle size={15} color="var(--color-navy)" aria-hidden="true" />
        <h2 style={{ flex: 1, fontSize: 13, fontWeight: 700, color: "var(--color-navy)", margin: 0 }}>Your LC, piece by piece</h2>
        <span style={{ fontSize: 12, color: "var(--color-secondary)" }}>
          {total != null ? `${placed} of ${total} on EXPA joined` : `${placed} joined`}
        </span>
      </header>

      <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 12 }}>
        {pct != null && (
          <div role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Members joined"
            style={{ height: 6, borderRadius: 3, backgroundColor: "var(--color-navy-dim)", overflow: "hidden" }}>
            <div style={{ width: `${pct}%`, height: "100%", backgroundColor: "var(--color-brand)" }} />
          </div>
        )}

        <div style={{ fontSize: 13, color: "var(--color-body)" }}>
          <strong>LCP:</strong>{" "}
          {puzzle.president ?? <span style={{ color: "var(--color-secondary)" }}>not here yet{puzzle.president_expected ? ` (${puzzle.president_expected} on EXPA)` : ""}</span>}
        </div>

        {puzzle.departments.length > 0 && (
          <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 8 }}>
            {puzzle.departments.map((d) => (
              <li key={d.id} style={{ border: "1px solid var(--color-border)", borderLeft: `4px solid ${d.color}`, borderRadius: 8, padding: "8px 10px", fontSize: 12 }}>
                <div style={{ fontWeight: 600, color: "var(--color-body)", marginBottom: 4 }}>{d.name}</div>
                <div style={{ color: "var(--color-secondary)" }}>
                  VP: {d.vp ?? <em>empty seat</em>}
                </div>
                <div style={{ color: "var(--color-secondary)" }}>
                  {d.expected != null ? `${d.joined} of ${d.expected} joined` : `${d.joined} joined`}
                </div>
                {d.missing && d.missing.length > 0 && (
                  <div style={{ marginTop: 4, color: "var(--color-warning)" }}>Not here yet: {missingNames(d.missing)}</div>
                )}
              </li>
            ))}
          </ul>
        )}

        {puzzle.missing_elsewhere && puzzle.missing_elsewhere.length > 0 && (
          <p style={{ fontSize: 12, color: "var(--color-warning)", margin: 0 }}>
            On EXPA, not here yet: {missingNames(puzzle.missing_elsewhere)}
          </p>
        )}
        {puzzle.without_department > 0 && puzzle.can_manage && (
          <p style={{ fontSize: 12, color: "var(--color-secondary)", margin: 0 }}>
            {puzzle.without_department} {puzzle.without_department === 1 ? "member has" : "members have"} no department yet. Give them one in Members.
          </p>
        )}

        {puzzle.requests && puzzle.requests.length > 0 && (
          <div style={{ borderTop: "1px solid var(--color-border)", paddingTop: 12 }}>
            <h3 style={{ fontSize: 12, fontWeight: 700, color: "var(--color-body)", margin: "0 0 4px" }}>Waiting for you</h3>
            <p style={{ fontSize: 12, color: "var(--color-secondary)", margin: "0 0 8px" }}>
              They signed in with EXPA, but EXPA shows no position for them in this LC.
            </p>
            <ul style={{ listStyle: "none", margin: 0, padding: 0, display: "flex", flexDirection: "column", gap: 8 }}>
              {puzzle.requests.map((r) => {
                const pick = choice[r.id] ?? { role: "member", department: "" };
                const set = (patch: Partial<typeof pick>) => setChoice((c) => ({ ...c, [r.id]: { ...pick, ...patch } }));
                return (
                  <li key={r.id} style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, fontSize: 13 }}>
                    <span style={{ flex: "1 1 140px", fontWeight: 500 }}>{r.name ?? "Someone"}</span>
                    <select aria-label={`Role for ${r.name ?? "this person"}`} value={pick.role} onChange={(e) => set({ role: e.target.value })} style={{ ...selectStyle, width: "auto", height: 32 }}>
                      <option value="member">Member</option>
                      <option value="vp">VP</option>
                      <option value="president">LCP</option>
                    </select>
                    <select aria-label={`Department for ${r.name ?? "this person"}`} value={pick.department} onChange={(e) => set({ department: e.target.value })} style={{ ...selectStyle, width: "auto", height: 32 }}>
                      <option value="">No department</option>
                      {puzzle.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                    </select>
                    <Button onClick={() => void decide(r.id, true)} disabled={busy === r.id}>Let in</Button>
                    <Button variant="ghost" onClick={() => void decide(r.id, false)} disabled={busy === r.id}>Decline</Button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {error && <ErrorText>{error}</ErrorText>}
      </div>
    </section>
  );
}
