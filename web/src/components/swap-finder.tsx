"use client";
// Swap suggestions for one or more shifts on a published schedule, best first: fewest broken hard rules, then the fewest
// soft goals made worse, then the score. Each lists the rules it breaks and can be shown on a calendar grid.
// A participant chooses one and sends it to the others in it and the group administrators (or asks for cover); an
// administrator makes one on the published schedule (one that breaks a hard rule only with "Make anyway").
import { useEffect, useState, useTransition } from "react";
import { useGroupRouter } from "@/components/glink";
import { applySwap, findSwaps, sendSwap } from "@/app/swap-actions";
import { KIND_TEXT, transferText } from "@/lib/swap-words";
import { peopleIn } from "@/lib/swap-preview";
import { SwapGrid } from "@/components/swap-grid";
import { Button } from "@/components/ui/button";
import { Badge, Card, Notice } from "@/components/ui/misc";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export function BreachList({ hard, soft, names, open = false }: { hard: string[]; soft: string[]; names?: Record<string, string>; open?: boolean }) {
  void names;
  if (!hard.length && !soft.length) return <p className="text-sm text-green-800" data-testid="no-breaches">Breaks no hard rule and makes no soft goal worse for anyone in it.</p>;
  return (
    <details className="text-sm" open={open} data-testid="breach-list">
      <summary className="cursor-pointer">
        {hard.length > 0 && <span className="font-medium text-red-700">Breaks {hard.length} hard rule{hard.length === 1 ? "" : "s"}</span>}
        {hard.length > 0 && soft.length > 0 && " · "}
        {soft.length > 0 && <span className="text-amber-800">makes {soft.length} soft goal{soft.length === 1 ? "" : "s"} worse</span>}
      </summary>
      {hard.length > 0 && <ul className="mt-1 list-disc pl-5 text-red-700" data-testid="hard-breaches">{hard.map((b, i) => <li key={i}>{b}</li>)}</ul>}
      {soft.length > 0 && <ul className="mt-1 list-disc pl-5 text-amber-800" data-testid="soft-breaches">{soft.map((b, i) => <li key={i}>{b}</li>)}</ul>}
    </details>
  );
}

function Suggestion({ sg, rank, names, you, mode, res, picked, onPick, pending, onMake }: {
  sg: Any; rank: number; names: Record<string, string>; you?: string; mode: "resident" | "admin"; res: Any; picked: boolean; onPick: () => void; pending: boolean; onMake: (anyway: boolean) => void;
}) {
  const [show, setShow] = useState(false);
  const who = peopleIn(sg.transfers, res.target.resident);
  const hard: string[] = sg.hard ?? [], soft: string[] = sg.soft ?? [];
  return (
    <Card className={`p-3 ${picked ? "ring-2 ring-brand" : ""}`} data-testid="swap-suggestion" data-hard={hard.length} data-soft={soft.length}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold tabular-nums">#{rank}</span>
        <Badge tone="blue">{sg.kind === "combined" ? "Package" : KIND_TEXT[sg.kind] ?? sg.kind}</Badge>
        {hard.length ? <Badge tone="red">{hard.length} hard rule{hard.length === 1 ? "" : "s"} broken</Badge>
          : soft.length ? <Badge tone="amber">{soft.length} soft goal{soft.length === 1 ? "" : "s"} worse</Badge> : <Badge tone="green">No rules broken</Badge>}
        <span className="text-xs text-muted" title={Object.entries(sg.factors ?? {}).map(([k, v]) => `${k} ${v}`).join(", ")}>score {Math.round(sg.score)}/100</span>
        {sg.tags.map((t: string) => <Badge key={t} tone={/below|asked off/.test(t) ? "amber" : "gray"}>{t}</Badge>)}
      </div>
      <ul className="mt-2 list-disc pl-5 text-sm">
        {sg.transfers.map((t: Any, j: number) => <li key={j}>{transferText(t, names, mode === "resident" ? you : undefined)}</li>)}
        {sg.kind === "give away" && <li className="text-muted">Nothing is given back.</li>}
      </ul>
      <div className="mt-2"><BreachList hard={hard} soft={soft} /></div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {mode === "resident"
          ? <Button size="sm" variant={picked ? "default" : "outline"} onClick={onPick}>{picked ? "Chosen" : "Choose this one"}</Button>
          : picked
            ? <span className="flex flex-wrap items-center gap-2 text-sm">
                <Button size="sm" disabled={pending} onClick={() => onMake(hard.length > 0)}>{hard.length ? "Make anyway" : "Make this swap now"}</Button>
                <button className="text-muted underline" onClick={onPick}>Cancel</button>
                <span className="text-xs text-muted">It changes the published schedule now{hard.length ? ", breaking the hard rules listed" : ""}.</span></span>
            : <Button size="sm" variant="outline" onClick={onPick}>Make this swap…</Button>}
        <button type="button" className="text-sm text-brand underline" onClick={() => setShow(!show)} data-testid="show-preview">{show ? "Hide the calendar" : "Show on a calendar"}</button>
      </div>
      {show && (
        <div className="mt-3">
          <SwapGrid start={res.start} rows={res.preview ?? {}} transfers={sg.transfers} testid="suggestion-grid"
            people={who.map((id) => ({ id, name: id === you && mode === "resident" ? "You" : names[id] ?? "?" }))} />
        </div>
      )}
    </Card>
  );
}

export function SwapFinder({ rowIds, mode, names, you, done, onReset, requestId }: {
  rowIds: string[]; mode: "resident" | "admin"; names: Record<string, string>; you?: string; done: string; onReset?: () => void; requestId?: string;
}) {
  const router = useGroupRouter();
  const [res, setRes] = useState<Any>(null);
  // (19 Dec 2026) what they need to be off for each shift: no lateral swaps back into it
  const [offs, setOffs] = useState<{ scope: "shift" | "types" | "day"; categoryIds: string[] }[]>(() => rowIds.map(() => ({ scope: "shift", categoryIds: [] })));
  const [offsChanged, setOffsChanged] = useState(false);
  const [pick, setPick] = useState<{ list: "all" | number; i: number } | null>(null);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const key = rowIds.join(",");
  const search = () => { setRes(null); setPick(null); setMsg(null); setOffsChanged(false); start(async () => setRes(await findSwaps(rowIds, offs))); };
  useEffect(search, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = (text: string) => { router.push(`${done}${done.includes("?") ? "&" : "?"}notice=${encodeURIComponent(text)}`); router.refresh(); };
  const send = (ids: string[], choice: Any) => start(async () => {
    const r = await sendSwap(ids, choice, note);
    if (r?.error) setMsg(r.error);
    else finish(!choice ? "Sent: your administrators will look for cover."
      : `Sent to ${r.waitingOn?.length ? `${r.waitingOn.join(", ")} and ` : ""}your administrators. It is made on the schedule as soon as ${r.waitingOn?.length ? "everyone accepts" : "an administrator approves"}.`);
  });
  const make = (ids: string[], choice: Any, anyway: boolean) => start(async () => {
    const r = await applySwap(requestId ? { requestId, choice, note, anyway } : { rowIds: ids, choice, note, anyway });
    if (r?.error) setMsg(r.error); else finish("Swap made on the published schedule. Everyone's page and calendar show it now.");
  });

  if (!res) return <Card className="p-4 text-sm text-muted" data-testid="swap-searching">Looking for swaps… (a few seconds{rowIds.length > 1 ? "; longer for several shifts" : ""})</Card>;
  if (res.error) return <Notice tone="red">{res.error}</Notice>;
  const S = res.suggestions as Any[];
  const T = res.targets as Any[];
  const owner = res.target.resident as string;
  const multi = T.length > 1;
  const chosenList = pick ? (pick.list === "all" ? S : res.perTarget[pick.list].suggestions) : null;
  const chosen = pick && chosenList ? chosenList[pick.i] : null;
  const chosenIds = pick && pick.list !== "all" ? [rowIds[pick.list]] : rowIds;
  const list = (items: Any[], which: "all" | number, ids: string[]) => items.map((sg, i) => (
    <Suggestion key={i} sg={sg} rank={i + 1} names={names} you={you} mode={mode} res={res} pending={pending}
      picked={!!pick && pick.list === which && pick.i === i} onPick={() => setPick(pick && pick.list === which && pick.i === i ? null : { list: which, i })}
      onMake={(anyway) => make(ids, sg, anyway)} />
  ));
  const clean = S.filter((x) => !x.hard?.length).length;
  const cats = (res.categories ?? []) as { id: string; name: string }[];
  const setOff = (i: number, o: Partial<{ scope: "shift" | "types" | "day"; categoryIds: string[] }>) => {
    setOffs((xs) => xs.map((x, j) => (j === i ? { ...x, ...o } : x))); setOffsChanged(true);
  };
  return (
    <div className="space-y-4" data-testid="swap-finder">
      <Card className="space-y-2 p-3" data-testid="off-scope">
        <div className="text-sm font-medium">{mode === "resident" ? "What do you need to be off?" : "What do they need to be off?"} <span className="font-normal text-muted">Suggestions never give a shift back inside it.</span></div>
        {T.map((t, i) => (
          <div key={i} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm" data-testid="off-target">
            <span className="min-w-40 font-medium">{t.name} on {t.label}</span>
            <label className="inline-flex items-center gap-1"><input type="radio" name={`off-${i}`} checked={offs[i]?.scope === "shift"} onChange={() => setOff(i, { scope: "shift" })} data-testid="off-shift" />Just this shift&apos;s time</label>
            <label className="inline-flex items-center gap-1"><input type="radio" name={`off-${i}`} checked={offs[i]?.scope === "types"} onChange={() => setOff(i, { scope: "types" })} data-testid="off-types" />These shift types that day too</label>
            <label className="inline-flex items-center gap-1"><input type="radio" name={`off-${i}`} checked={offs[i]?.scope === "day"} onChange={() => setOff(i, { scope: "day" })} data-testid="off-day" />The whole day</label>
            {offs[i]?.scope === "types" && (
              <span className="flex flex-wrap gap-2" data-testid="off-cats">
                {cats.map((c) => (
                  <label key={c.id} className="inline-flex items-center gap-1 text-[13px]">
                    <input type="checkbox" checked={offs[i].categoryIds.includes(c.id)} aria-label={`Off ${c.name} shifts that day`}
                      onChange={() => setOff(i, { categoryIds: offs[i].categoryIds.includes(c.id) ? offs[i].categoryIds.filter((x) => x !== c.id) : [...offs[i].categoryIds, c.id] })} />{c.name}
                  </label>
                ))}
              </span>
            )}
          </div>
        ))}
        {offsChanged && <Button size="sm" disabled={pending} onClick={search} data-testid="off-search">Search with these</Button>}
        {res.postedCount > 0 && <p className="text-xs text-muted" data-testid="posted-note">{res.postedCount} shift{res.postedCount === 1 ? " is" : "s are"} posted to the group by people willing to trade: swaps that take one are listed first.</p>}
      </Card>
      <p className="text-sm text-muted">
        {mode === "resident" ? "Your" : `${names[owner]}'s`} {T.map((t, i) => <span key={i}>{i ? ", " : ""}<b>{t.name}{t.kind === "backup" ? " (backup)" : ""}</b> on <b>{t.label}</b></span>)}.
        {" "}{S.length ? `${S.length} option${S.length === 1 ? "" : "s"}${multi ? " covering all of them together (each a package checked as a whole, with every part made)" : ""}, best first: ${clean} break${clean === 1 ? "s" : ""} no hard rule.` : ""}
        {" "}Options are ordered by the hard rules they break, then the soft goals they make worse for the people in them, then how good a match they are.
        {!res.current && " Checked against the inputs this schedule was built from: the current ones no longer fit it."}
        {!res.complete && " The search stopped at its time limit, so there may be more."}
      </p>
      {msg && <Notice tone="red">{msg}</Notice>}
      {!S.length && <Notice tone="amber">{multi ? "No package covers all of these shifts at once. Each one's own options are below, checked on their own: sent one at a time, a later one may no longer fit once an earlier one is made." : "No swap was found for this one."} {mode === "resident" ? "You can still ask your administrators to find cover." : ""}</Notice>}
      {multi && S.length > 0 && !clean && <Notice tone="amber">Every package covering all of these breaks a hard rule. Each one&apos;s own options are further down, checked on their own.</Notice>}
      <div className="space-y-2">{list(S, "all", rowIds)}</div>
      {multi && !clean && (res.perTarget as Any[]).some((p) => p.suggestions.length) && (res.perTarget as Any[]).map((p, k) => (
        <div key={k} className="space-y-2" data-testid="per-target">
          <h3 className="text-sm font-semibold">{p.target.name} on {p.target.label}</h3>
          {p.suggestions.length ? list(p.suggestions, k, [rowIds[k]]) : <p className="text-sm text-muted">No options for this one.</p>}
        </div>
      ))}
      <Card className="space-y-2 p-3">
        <label className="block text-sm"><span className="mb-1 block font-medium">Note {mode === "resident" ? "for the people in it and your administrators" : "(kept with the swap)"} (optional)</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={1000} className="w-full rounded-md border border-line px-2 py-1 text-sm" aria-label="Note" />
        </label>
        {mode === "resident" && (
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={pending || !chosen} onClick={() => send(chosenIds, chosen)} data-testid="send-swap">Send the chosen swap</Button>
            <Button variant="outline" disabled={pending} onClick={() => send(rowIds, null)}>Ask your administrators to find cover instead</Button>
            <span className="text-xs text-muted">It goes to everyone in it and your administrators; it is made on the schedule once they have all accepted.</span>
          </div>
        )}
        <div className="flex gap-4">
          <button className="text-sm text-brand underline" disabled={pending} onClick={search}>Search again</button>
          {onReset && <button className="text-sm text-brand underline" onClick={onReset}>Choose different shifts</button>}
        </div>
      </Card>
    </div>
  );
}
