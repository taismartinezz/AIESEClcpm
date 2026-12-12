import Link from "next/link";

export default function NotFound() {
  return (
    <main style={{ minHeight: "100%", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <div style={{ maxWidth: 420, width: "100%", textAlign: "center", background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 12, padding: "28px 24px" }}>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: "var(--color-body)", margin: "0 0 8px" }}>Page not found</h1>
        <p style={{ fontSize: 14, color: "var(--color-secondary)", margin: "0 0 20px", lineHeight: 1.5 }}>
          This link is old or mistyped, or the page was removed.
        </p>
        <Link href="/" style={{ fontSize: 14, fontWeight: 600, color: "var(--color-navy)" }}>Go to dashboard</Link>
      </div>
    </main>
  );
}
