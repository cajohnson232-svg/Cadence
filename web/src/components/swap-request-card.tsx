// One swap request as everyone in it (and the administrators) see it: what moves, who has accepted, the rules it breaks,
// and each person's shifts before and after on a calendar grid.
import { db } from "@/lib/db";
import { editorRows, type EditRow } from "@/lib/schedule-edit";
import { checkTransfers, type Transfer } from "@/lib/swaps";
import { peopleIn, previewRows, type PShift } from "@/lib/swap-preview";
import { KIND_TEXT, transferText } from "@/lib/swap-words";
import { SwapGrid } from "@/components/swap-grid";
import { BreachList } from "@/components/swap-finder";
import { Badge, Card, type Tone } from "@/components/ui/misc";
import { fmtDate } from "@/lib/util";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
export const SWAP_TONE: Record<string, Tone> = { REQUESTED: "amber", APPLIED: "green", DECLINED: "red", CANCELLED: "gray" };
export const SWAP_WORD: Record<string, string> = { REQUESTED: "Waiting", APPLIED: "Made", DECLINED: "Declined", CANCELLED: "Withdrawn" };
const DECISION: Record<string, [string, Tone]> = { PENDING: ["Not answered yet", "amber"], ACCEPTED: ["Accepted", "green"], DECLINED: ["Declined", "red"] };

export type SwapReq = Awaited<ReturnType<typeof loadSwapRequests>>[number];

/** Requests with their people, what they break (checked now while waiting, as stored once settled) and grid rows. */
export async function loadSwapRequests(where: Any, opts: { take?: number; checkNow?: boolean } = {}) {
  const reqs = await db.swapRequest.findMany({ where, include: { parties: true, schedule: { include: { interval: true } }, createdBy: true, decidedBy: true },
    orderBy: { createdAt: "desc" }, take: opts.take ?? 40 });
  const rowsBy = new Map<string, Promise<{ rows: EditRow[]; start: Date }>>();
  const rowsOf = (sid: string) => { if (!rowsBy.has(sid)) rowsBy.set(sid, editorRows(sid)); return rowsBy.get(sid)!; };
  return Promise.all(reqs.map(async (r) => {
    const transfers = ((r.chosen as Any)?.transfers ?? []) as Transfer[];
    const targets = ((r.targets as Any[] | null) ?? [r.target]) as Any[];
    let preview: Record<string, PShift[]> = {}, start = r.schedule.interval.startDate;
    let breaches = (r.breaches as { hard: string[]; soft: string[] } | null) ?? null, checkedNow = false;
    try {
      const er = await rowsOf(r.scheduleId);
      start = er.start;
      const days = [...targets.map((t) => t.day as number), ...transfers.map((t) => t.item.day)];
      preview = previewRows(er.rows, peopleIn(transfers, r.participantId).concat(transfers.length ? [] : [r.participantId]), days);
      // once made, the grid shows the schedule as it was before (the shifts given up are back with their owners)
      if (r.status === "APPLIED") for (const t of transfers) {
        const taker = t.to ? preview[t.to] : null, giver = preview[t.from];
        const i = taker?.findIndex((x) => x.day === t.item.day && x.name === t.item.name) ?? -1;
        if (taker && i >= 0 && giver) giver.push(taker.splice(i, 1)[0]);
        else if (!t.to && giver) giver.push({ day: t.item.day, name: t.item.name, start: t.item.start, end: t.item.end, backup: t.item.kind === "backup" });
      }
    } catch { /* the schedule's rows could not be read: no grid */ }
    if (opts.checkNow && r.status === "REQUESTED" && transfers.length) {
      try { const c = await checkTransfers(r.scheduleId, transfers); breaches = { hard: c.breaches, soft: c.soft }; checkedNow = true; } catch { /* the stored ones */ }
    }
    return { ...r, transfers, targets, preview, start: start.toISOString(), breaches, checkedNow };
  }));
}

export function SwapRequestCard({ r, names, you, admin = false, children }: {
  r: SwapReq; names: Record<string, string>; you?: string; admin?: boolean; children?: React.ReactNode;
}) {
  const c = r.chosen as Any;
  const who = peopleIn(r.transfers, r.participantId);
  const shown = who.length ? who : [r.participantId];
  const name = (id: string) => (id === you ? "You" : names[id] ?? "?");
  return (
    <Card className="p-4" data-testid="swap-request" data-status={r.status}>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={SWAP_TONE[r.status]}>{SWAP_WORD[r.status]}</Badge>
        <b>{name(r.participantId)}</b> {r.participantId === you ? "want" : "wants"} to be off{" "}
        {r.targets.map((t: Any, i: number) => <span key={i}>{i ? ", " : ""}<b>{t.name}{t.kind === "backup" ? " (backup)" : ""}</b> on <b>{t.label}</b></span>)}
        <span className="text-muted">({r.schedule.interval.name}; sent {fmtDate(r.createdAt)}{r.createdBy && r.createdById && admin ? ` by ${r.createdBy.name}` : ""})</span>
      </div>
      {r.note && <p className="mt-1 text-sm">&ldquo;{r.note}&rdquo;</p>}
      {c ? (
        <div className="mt-2 text-sm">
          <Badge tone="blue">{c.kind === "combined" ? "Package" : KIND_TEXT[c.kind] ?? c.kind}</Badge> {(c.tags ?? []).map((x: string) => <Badge key={x} tone="gray" className="ml-1">{x}</Badge>)}
          <ul className="mt-1 list-disc pl-5">{r.transfers.map((t, i) => <li key={i}>{transferText(t, names, you)}</li>)}</ul>
        </div>
      ) : <p className="mt-2 text-sm text-muted">No swap chosen: {r.participantId === you ? "you asked" : "they ask"} the administrators to find cover.</p>}

      {(r.parties.length > 0 || c) && (
        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm" data-testid="swap-approvals">
          {r.parties.map((p) => (
            <span key={p.id} data-testid="swap-party" data-decision={p.decision} title={p.note ?? undefined}>
              {name(p.participantId)}: <Badge tone={DECISION[p.decision][1]}>{DECISION[p.decision][0]}</Badge>
              {p.note && /No Cadence sign-in/.test(p.note) && <span className="ml-1 text-xs text-muted">(no sign-in)</span>}
            </span>
          ))}
          <span data-testid="swap-admin">Administrator: <Badge tone={r.approvedAt ? "green" : r.status === "DECLINED" && r.decidedById ? "red" : "amber"}>
            {r.approvedAt ? "Approved" : r.status === "DECLINED" && r.decidedById ? "Declined" : "Not approved yet"}</Badge></span>
        </div>
      )}
      {r.decisionNote && r.status !== "REQUESTED" && <p className="mt-1 text-xs text-muted">{r.decisionNote}</p>}

      {c && r.breaches && (admin || r.status === "REQUESTED") && (
        <div className="mt-2">
          <BreachList hard={r.breaches.hard} soft={r.breaches.soft} open={admin} />
          {admin && r.status === "REQUESTED" && <p className="mt-1 text-xs text-muted">{r.checkedNow ? "Checked on the schedule as it is now." : "As checked when it was sent."} Every rule is checked again when it is made.</p>}
        </div>
      )}

      {c && Object.keys(r.preview).length > 0 && (
        <details className="mt-3" open={!admin && r.status === "REQUESTED"}>
          <summary className="cursor-pointer text-sm text-brand">{r.status === "APPLIED" ? "On a calendar" : "How it changes the schedule"}</summary>
          <div className="mt-2">
            <SwapGrid start={r.start} rows={r.preview} transfers={r.transfers} people={shown.map((id) => ({ id, name: name(id) }))} testid="request-grid" />
          </div>
        </details>
      )}
      {children}
    </Card>
  );
}
