"use client";
// Shown when even the site's frame failed (the root layout). It has to bring its own page: plain, with no app styles.
export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = (error as { digest?: string } | null)?.digest;
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: 560, margin: "64px auto", padding: "0 24px", color: "#1f2933" }}>
        <h1 style={{ fontSize: 20 }}>Cadence could not load</h1>
        <p style={{ fontSize: 14, color: "#52606d" }}>
          Try again in a moment. If it keeps happening, note the time{digest ? ` and this reference: ${digest}` : ""} and report it.
        </p>
        <button onClick={() => retry()} style={{ padding: "8px 14px", borderRadius: 6, border: "1px solid #cbd2d9", background: "#fff", cursor: "pointer" }}>Try again</button>
      </body>
    </html>
  );
}
