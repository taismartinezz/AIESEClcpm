// Registration summaries for the conference Registration tab.

export interface Delegate {
  registration_id: string; user_id: string; name: string | null; email: string | null; lc_name: string; delegate_role: string;
  phone: string | null; dietary: string | null; medical_notes: string | null; tshirt_size: string | null;
  emergency_contact_name: string | null; emergency_contact_phone: string | null;
  fee_amount: number | string | null; fee_currency: string | null; fee_status: string; status: string; created_at: string;
}

export interface CateringRow { name: string | null; lc_name: string; delegate_role: string; dietary: string | null }

export const REGISTRATION_STATUSES: { id: string; label: string }[] = [
  { id: "registered", label: "Registered" },
  { id: "confirmed", label: "Confirmed" },
  { id: "waitlist", label: "Waitlist" },
  { id: "cancelled", label: "Cancelled" },
];
export const registrationLabel = (s: string) => REGISTRATION_STATUSES.find((x) => x.id === s)?.label ?? s;

export const TSHIRT_SIZES = ["XS", "S", "M", "L", "XL", "XXL"] as const;

/** Count by a key, largest first, then by name. */
export function countBy<T>(rows: T[], key: (row: T) => string): { key: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const r of rows) counts.set(key(r), (counts.get(key(r)) ?? 0) + 1);
  return [...counts].map(([k, count]) => ({ key: k, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

/**
 * Normalised dietary needs: "None" for blanks and "no"/"none"/"-", otherwise
 * trimmed with the first letter capitalised, so "vegan" and "Vegan " count together.
 */
export function dietaryKey(dietary: string | null): string {
  const t = (dietary ?? "").trim().replace(/\s+/g, " ");
  if (!t || /^(no|none|n\/a|-|nothing)$/i.test(t)) return "None";
  return t[0].toUpperCase() + t.slice(1).toLowerCase();
}

/** Dietary needs with counts; "None" is left out. */
export function dietarySummary(rows: { dietary: string | null }[]): { key: string; count: number }[] {
  return countBy(rows, (r) => dietaryKey(r.dietary)).filter((d) => d.key !== "None");
}

const amount = (v: number | string | null) => (v == null ? 0 : Number(v));

/** Fees of active (not cancelled) delegates: what's settled (paid, covered by the LC, scholarship) and what's still due. */
export function feeTotals(rows: Delegate[]): { paid: number; covered: number; scholarship: number; unpaid: number; unpaidCount: number } {
  const t = { paid: 0, covered: 0, scholarship: 0, unpaid: 0, unpaidCount: 0 };
  for (const r of rows) {
    if (r.status === "cancelled") continue;
    const a = amount(r.fee_amount);
    if (r.fee_status === "paid") t.paid += a;
    else if (r.fee_status === "covered_lc") t.covered += a;
    else if (r.fee_status === "scholarship") t.scholarship += a;
    else { t.unpaid += a; t.unpaidCount += 1; }
  }
  for (const k of ["paid", "covered", "scholarship", "unpaid"] as const) t[k] = Math.round(t[k] * 100) / 100;
  return t;
}

/** "€105.00", or "105.00 XYZ" when the currency isn't known to the browser. */
export function formatMoney(value: number | string | null, currency: string | null): string {
  const n = amount(value);
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency: currency ?? "EUR" }).format(n);
  } catch {
    return `${n.toFixed(2)} ${currency ?? ""}`.trim();
  }
}
