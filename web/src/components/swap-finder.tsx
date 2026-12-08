"use client";
// Swap suggestions for one shift or backup day on a published schedule: a resident chooses one and sends it to the group administrators
// (or asks them to find cover); an administrator makes one on the published schedule.
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { applySwap, findSwaps, sendSwap } from "@/app/swap-actions";
import { KIND_TEXT, transferText } from "@/lib/swap-words";
import { Button } from "@/components/ui/button";
import { Badge, Card, Notice } from "@/components/ui/misc";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export function SwapFinder({ rowId, mode, names, you, done }: { rowId: string; mode: "resident" | "admin"; names: Record<string, string>; you?: string; done: string }) {
  const router = useRouter();
  const [res, setRes] = useState<Any>(null);
  const [pick, setPick] = useState<number | null>(null);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const search = () => { setRes(null); setPick(null); setMsg(null); start(async () => setRes(await findSwaps(rowId))); };
  useEffect(search, [rowId]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = (text: string) => router.push(`${done}${done.includes("?") ? "&" : "?"}notice=${encodeURIComponent(text)}`);
  const send = (choice: Any) => start(async () => {
    const r = await sendSwap(rowId, choice, note);
    if (r?.error) setMsg(r.error); else finish(choice ? "Sent to your administrators. You will see here when it is made or declined." : "Sent: your administrators will look for cover.");
  });
  const make = (choice: Any) => start(async () => {
    const r = await applySwap({ rowId, choice, note });
    if (r?.error) setMsg(r.error); else finish("Swap made on the published schedule. Everyone's page and calendar show it now.");
  });

  if (!res) return <Card className="p-4 text-sm text-muted" data-testid="swap-searching">Looking for swaps that keep every rule… (a few seconds)</Card>;
  if (res.error) return <Notice tone="red">{res.error}</Notice>;
  const S = res.suggestions as Any[];
  const owner = res.target.resident as string;
  return (
    <div className="space-y-4" data-testid="swap-finder">
      <p className="text-sm text-muted">
        {mode === "resident" ? "Your" : `${names[owner]}'s`} <b>{res.target.name}{res.target.kind === "backup" ? " (backup)" : ""}</b> on <b>{res.target.label}</b>.
        {" "}{S.length ? `${S.length} way${S.length === 1 ? "" : "s"} to be off it, best first.` : ""} Every one keeps every hard rule for the people in it
        (role, rest, hours, days in a row, vacation and academic time, personal and two-person rules{res.target.kind === "backup" ? ", backup rules" : ""}).
        {!res.current && " Checked against the inputs this schedule was built from: the current ones no longer fit it."}
        {!res.complete && " The search stopped at its time limit, so there may be more."}
      </p>
      {msg && <Notice tone="red">{msg}</Notice>}
      {!S.length && <Notice tone="amber">No swap keeps every rule for this one. {mode === "resident" ? "You can still ask your administrators to find cover." : ""}</Notice>}
      <div className="space-y-2">
        {S.map((sg, i) => (
          <Card key={i} className={`p-3 ${pick === i ? "ring-2 ring-brand" : ""}`} data-testid="swap-suggestion">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone="blue">{KIND_TEXT[sg.kind] ?? sg.kind}</Badge>
              <span className="text-xs text-muted" title={Object.entries(sg.factors).map(([k, v]) => `${k} ${v}`).join(", ")}>score {Math.round(sg.score)}/100</span>
              {sg.tags.map((t: string) => <Badge key={t} tone={/below|asked off/.test(t) ? "amber" : "gray"}>{t}</Badge>)}
            </div>
            <ul className="mt-2 list-disc pl-5 text-sm">
              {sg.transfers.map((t: Any, j: number) => <li key={j}>{transferText(t, names, mode === "resident" ? you : undefined)}</li>)}
              {sg.kind === "give away" && <li className="text-muted">Nothing is given back.</li>}
            </ul>
            <div className="mt-2">
              {mode === "resident"
                ? <Button size="sm" variant={pick === i ? "default" : "outline"} onClick={() => setPick(i)}>{pick === i ? "Chosen" : "Choose this one"}</Button>
                : pick === i
                  ? <span className="flex items-center gap-2 text-sm"><Button size="sm" disabled={pending} onClick={() => make(sg)}>Make this swap now</Button>
                      <button className="text-muted underline" onClick={() => setPick(null)}>Cancel</button>
                      <span className="text-xs text-muted">It changes the published schedule; every rule is checked again first.</span></span>
                  : <Button size="sm" variant="outline" onClick={() => setPick(i)}>Make this swap…</Button>}
            </div>
          </Card>
        ))}
      </div>
      <Card className="space-y-2 p-3">
        <label className="block text-sm"><span className="mb-1 block font-medium">Note {mode === "resident" ? "for your administrators" : "(kept with the swap)"} (optional)</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} className="w-full rounded-md border border-line px-2 py-1 text-sm" aria-label="Note" />
        </label>
        {mode === "resident" && (
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={pending || pick === null} onClick={() => send(S[pick!])}>Send the chosen swap to your administrators</Button>
            <Button variant="outline" disabled={pending} onClick={() => send(null)}>Ask your administrators to find cover instead</Button>
            <span className="text-xs text-muted">Nothing changes until an administrator makes it. Check with the people in it first.</span>
          </div>
        )}
        <button className="text-sm text-brand underline" disabled={pending} onClick={search}>Search again</button>
      </Card>
    </div>
  );
}
