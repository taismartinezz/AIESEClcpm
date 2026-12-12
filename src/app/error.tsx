"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Button } from "@/components/lc/ui";

// Shown when a page crashes while rendering, instead of a blank screen. It
// never shows the error text itself (it can hold data); only a short reference
// code that matches the server logs.
export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error instanceof Error && "digest" in error ? String((error as Error & { digest?: string }).digest ?? "") : "";

  return (
    <main role="alert" style={{ minHeight: "100%", display: "flex", alignItems: "center", justifyContent: "center", padding: 24, background: "var(--color-surface-2)" }}>
      <div style={{ maxWidth: 420, width: "100%", textAlign: "center", background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 12, padding: "28px 24px" }}>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: "var(--color-body)", margin: "0 0 8px" }}>Something went wrong</h1>
        <p style={{ fontSize: 14, color: "var(--color-secondary)", margin: "0 0 20px", lineHeight: 1.5 }}>
          This page hit an error. Your data is safe. Try again, or go back to the dashboard.
        </p>
        <div style={{ display: "flex", gap: 8, justifyContent: "center", flexWrap: "wrap" }}>
          <Button onClick={() => retry()}>Try again</Button>
          <Link href="/" style={{ fontSize: 14, fontWeight: 600, color: "var(--color-navy)", padding: "8px 14px" }}>Go to dashboard</Link>
        </div>
        {digest && <p style={{ fontSize: 11, color: "var(--color-secondary)", marginTop: 16 }}>Reference: {digest}</p>}
      </div>
    </main>
  );
}
