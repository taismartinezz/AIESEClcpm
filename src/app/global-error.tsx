"use client";

import { useEffect } from "react";

// Last-resort fallback when the root layout itself fails. It replaces the whole
// document, so it carries its own <html>, <body> and inline styles.
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, -apple-system, sans-serif", background: "#F6F8FC", color: "#2D2D2D" }}>
        <title>Something went wrong</title>
        <main role="alert" style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
          <div style={{ maxWidth: 420, textAlign: "center" }}>
            <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>Something went wrong</h1>
            <p style={{ fontSize: 14, color: "#6B6B6B", margin: "0 0 20px" }}>The app hit an error. Your data is safe.</p>
            <button onClick={() => retry()} style={{ background: "#037EF3", color: "#fff", border: "none", borderRadius: 8, padding: "10px 18px", fontSize: 14, fontWeight: 600, cursor: "pointer" }}>
              Try again
            </button>
            {" "}
            {/* A full page load on purpose: the app shell itself failed, so start fresh. */}
            {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
            <a href="/" style={{ fontSize: 14, color: "#0263C4", marginLeft: 8 }}>Go to dashboard</a>
          </div>
        </main>
      </body>
    </html>
  );
}
