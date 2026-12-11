// What lc_puzzle() (migration 20261211001) answers, and the progress it shows.

export interface PuzzlePerson { name: string | null; role: "president" | "vp" | "member" }

export interface LcPuzzle {
  joined: number;
  /** People with a position in the LC on EXPA; null before any roster was saved. */
  expected: number | null;
  synced_at: string | null;
  president: string | null;
  president_expected: string | null;
  without_department: number;
  departments: {
    id: string; name: string; color: string; vp: string | null;
    joined: number; expected: number | null;
    /** Who EXPA lists here and hasn't joined: for the LCP, and the department's VP. */
    missing: PuzzlePerson[] | null;
  }[];
  /** On EXPA with no matching department: for the LCP. */
  missing_elsewhere: PuzzlePerson[] | null;
  /** People with no position on EXPA asking to join: for the LCP. */
  requests: { id: string; name: string | null; created_at: string }[] | null;
  can_manage: boolean;
}

/**
 * How much of the LC is in place. Against EXPA's roster when there is one
 * (everyone EXPA lists, minus those still missing), else just who joined.
 */
export function puzzleProgress(p: LcPuzzle): { placed: number; total: number | null; pct: number | null } {
  if (p.expected == null || p.expected === 0) return { placed: p.joined, total: null, pct: null };
  const missing = p.departments.reduce((n, d) => n + (d.missing?.length ?? 0), 0) + (p.missing_elsewhere?.length ?? 0);
  // Missing names are only shown to some; for everyone else, count members (capped at EXPA's total).
  const seesMissing = p.missing_elsewhere != null;
  const placed = seesMissing ? p.expected - missing : Math.min(p.joined, p.expected);
  return { placed, total: p.expected, pct: Math.round((placed / p.expected) * 100) };
}

/** lc_puzzle()'s answer, or null when it isn't one (an older database, an outsider). */
export function asPuzzle(data: unknown): LcPuzzle | null {
  if (!data || typeof data !== "object") return null;
  const p = data as Partial<LcPuzzle>;
  return typeof p.joined === "number" && Array.isArray(p.departments) ? p as LcPuzzle : null;
}
