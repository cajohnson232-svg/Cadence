"use client";
// A participant chooses the shifts (or whole days) they want off on their published schedule, then sees the swap options.
import { useState, useTransition } from "react";
import { useGroupRouter } from "@/components/glink";
import { answerSwap } from "@/app/swap-actions";
import { SwapGrid } from "@/components/swap-grid";
import { SwapFinder } from "@/components/swap-finder";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/misc";
import type { PShift } from "@/lib/swap-preview";

export function SwapPlanner({ start, mine, fromDay, lastDay, names, you, pick }: {
  start: string; mine: PShift[]; fromDay: number; lastDay: number; names: Record<string, string>; you: string; pick?: string;
}) {
  const [sel, setSel] = useState<string[]>(pick && mine.some((s) => s.key === pick) ? [pick] : []);
  const [searching, setSearching] = useState<string[] | null>(pick && mine.some((s) => s.key === pick) ? [pick] : null);
  const toggle = (k: string) => setSel((x) => (x.includes(k) ? x.filter((y) => y !== k) : x.length >= 4 ? x : [...x, k]));
  const toggleDay = (d: number) => {
    const keys = mine.filter((s) => s.day === d && s.key).map((s) => s.key!);
    setSel((x) => (keys.every((k) => x.includes(k)) ? x.filter((k) => !keys.includes(k)) : [...new Set([...x, ...keys])].slice(0, 4)));
  };
  if (searching) return <SwapFinder rowIds={searching} mode="resident" names={names} you={you} done="/me/swaps" onReset={() => setSearching(null)} />;
  const chosen = mine.filter((s) => s.key && sel.includes(s.key)).sort((a, b) => a.start - b.start);
  return (
    <div className="space-y-3" data-testid="swap-planner">
      <p className="text-sm text-muted">Tap the shifts you want off, or tap a day to choose everything you work that day (up to 4 at once). Then look for swaps: with several, every option takes you off all of them together and is checked as a whole, so no rule breaks once every part is made.</p>
      <SwapGrid start={start} people={[{ id: you, name: "You" }]} rows={{ [you]: mine }} range={[fromDay, lastDay]} testid="planner-grid"
        select={{ selected: sel, toggle, toggleDay, fromDay }} />
      <div className="flex flex-wrap items-center gap-3">
        <Button disabled={!chosen.length} onClick={() => setSearching(chosen.map((s) => s.key!))} data-testid="find-swaps">
          {chosen.length ? `Find swaps for ${chosen.length} shift${chosen.length === 1 ? "" : "s"}` : "Choose a shift first"}
        </Button>
        {chosen.length > 0 && <span className="text-sm text-muted">{chosen.map((s) => s.name).join(", ")}</span>}
        {chosen.length > 0 && <button className="text-sm text-brand underline" onClick={() => setSel([])}>Clear</button>}
      </div>
    </div>
  );
}

/** Accept or decline a swap someone else sent that involves you. */
export function SwapAnswer({ id }: { id: string }) {
  const router = useGroupRouter();
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const go = (accept: boolean) => start(async () => {
    const r = await answerSwap(id, accept, note);
    if (r?.error && !r.ok) { setMsg(r.error); return; }
    const text = !accept ? "You declined the swap. Nothing changed."
      : r.error ? r.error
      : r.made ? "You accepted, and everyone has now: the swap is on the published schedule."
      : `You accepted. It is made as soon as ${r.waiting?.join(", ") || "everyone else"} accept${(r.waiting?.length ?? 0) > 1 ? "" : "s"}.`;
    router.push(`/me/swaps?notice=${encodeURIComponent(text)}`); router.refresh();
  });
  return (
    <div className="mt-3 space-y-2" data-testid="swap-answer">
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" aria-label="Note" maxLength={1000}
        className="w-full max-w-lg rounded-md border border-line px-2 py-1 text-sm" />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={pending} onClick={() => go(true)} data-testid="accept-swap">Accept</Button>
        <Button size="sm" variant="outline" disabled={pending} onClick={() => go(false)} data-testid="decline-swap">Decline</Button>
      </div>
      {msg && <Notice tone="red">{msg}</Notice>}
    </div>
  );
}
