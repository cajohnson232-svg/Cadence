"use client";
// Shown in place of a page that failed on the server (a database hiccup, a bug). The person keeps the menu and can try
// again; the reference matches the server's log line for the error, so it can be looked up.
import Link from "@/components/glink";
import { useEffect } from "react";

export default function PageError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = (error as { digest?: string } | null)?.digest;
  useEffect(() => { console.error(error); }, [error]);
  return (
    <div className="mx-auto max-w-xl px-6 py-16" data-testid="page-error">
      <h1 className="text-xl font-semibold tracking-tight">Something went wrong on this page</h1>
      <p className="mt-2 text-sm text-muted">
        Nothing you entered was lost unless the page said it was saved. Try again; if it keeps happening, note the time
        {digest ? <> and this reference: <code className="rounded bg-surface px-1">{digest}</code></> : null} and report it.
      </p>
      <div className="mt-4 flex gap-3">
        <button onClick={() => retry()} className="rounded-md bg-brand px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-dark">Try again</button>
        <Link href="/" className="rounded-md border border-line px-3.5 py-2 text-sm">Go to the start page</Link>
      </div>
    </div>
  );
}
