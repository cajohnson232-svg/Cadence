"use client";
import { useState, useTransition } from "react";
import { useGroupRouter } from "@/components/glink";
import { applySwap, cancelSwap, declineSwap } from "@/app/swap-actions";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/misc";

/** Make or decline a swap request (administrators), or withdraw it (the person who asked). */
export function SwapRequestActions({ id, canMake, mode, findHref, breaksHard = 0, approved = false }: {
  id: string; canMake: boolean; mode: "admin" | "mine"; findHref?: string; breaksHard?: number; approved?: boolean;
}) {
  const router = useGroupRouter();
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (f: () => Promise<{ error?: string; ok?: boolean; made?: boolean; waiting?: string[] } | undefined>, done: string) => start(async () => {
    const r = await f();
    const text = r && r.made === false && r.waiting?.length ? `Approved. It is made on the schedule as soon as ${r.waiting.join(", ")} accept${r.waiting.length > 1 ? "" : "s"}.` : done;
    if (r?.error) setMsg(r.error); else { setMsg(null); router.push(`${mode === "admin" ? "/swaps" : "/me/swaps"}?notice=${encodeURIComponent(text)}`); router.refresh(); }
  });
  if (mode === "mine") return (
    <span className="inline-flex items-center gap-2">
      <button className="text-sm text-brand underline" disabled={pending} onClick={() => run(() => cancelSwap(id), "Request withdrawn.")}>Withdraw</button>
      {msg && <span className="text-xs text-red-700">{msg}</span>}
    </span>
  );
  return (
    <div className="mt-2 space-y-2">
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional; shown to the people in it)" aria-label="Decision note" maxLength={1000}
        className="w-full max-w-lg rounded-md border border-line px-2 py-1 text-sm" />
      <div className="flex flex-wrap items-center gap-2">
        {canMake && !approved && <Button size="sm" disabled={pending} data-testid="approve-swap" onClick={() => run(() => applySwap({ requestId: id, note, anyway: breaksHard > 0 }), "Approved, and everyone has accepted: the swap is on the published schedule.")}>
          {breaksHard ? `Approve anyway (breaks ${breaksHard} hard rule${breaksHard === 1 ? "" : "s"})` : "Approve"}</Button>}
        {canMake && approved && <span className="text-sm text-muted">Approved; waiting for the others to accept.</span>}
        {findHref && <a href={findHref} className="text-sm text-brand underline">{canMake ? "Find other options" : "Find options"}</a>}
        <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => declineSwap(id, note), "Request declined.")}>Decline</Button>
      </div>
      {msg && <Notice tone="red">{msg}</Notice>}
    </div>
  );
}
