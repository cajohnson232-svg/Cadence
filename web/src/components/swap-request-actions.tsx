"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { applySwap, cancelSwap, declineSwap } from "@/app/swap-actions";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/misc";

/** Make or decline a swap request (administrators), or withdraw it (the person who asked). */
export function SwapRequestActions({ id, canMake, mode, findHref }: { id: string; canMake: boolean; mode: "admin" | "mine"; findHref?: string }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const run = (f: () => Promise<{ error?: string; ok?: boolean } | undefined>, done: string) => start(async () => {
    const r = await f();
    if (r?.error) setMsg(r.error); else { setMsg(null); router.push(`${mode === "admin" ? "/swaps" : "/me"}?notice=${encodeURIComponent(done)}`); router.refresh(); }
  });
  if (mode === "mine") return (
    <span className="inline-flex items-center gap-2">
      <button className="text-sm text-brand underline" disabled={pending} onClick={() => run(() => cancelSwap(id), "Request withdrawn.")}>Withdraw</button>
      {msg && <span className="text-xs text-red-700">{msg}</span>}
    </span>
  );
  return (
    <div className="mt-2 space-y-2">
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional; shown to the resident)" aria-label="Decision note" maxLength={1000}
        className="w-full max-w-lg rounded-md border border-line px-2 py-1 text-sm" />
      <div className="flex flex-wrap items-center gap-2">
        {canMake && <Button size="sm" disabled={pending} onClick={() => run(() => applySwap({ requestId: id, note }), "Swap made on the published schedule.")}>Check the rules and make this swap</Button>}
        {findHref && <a href={findHref} className="text-sm text-brand underline">{canMake ? "Find other options" : "Find options"}</a>}
        <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => declineSwap(id, note), "Request declined.")}>Decline</Button>
      </div>
      {msg && <Notice tone="red">{msg}</Notice>}
    </div>
  );
}
