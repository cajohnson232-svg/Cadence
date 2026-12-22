// Swaps on published schedules: requests waiting for an administrator, finding a swap for anyone, and what was decided.
import Link from "@/components/glink";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/components/entity-pages";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Badge, Card, Notice, PageHeader, td, th, type Tone } from "@/components/ui/misc";
import { SwapRequestActions } from "@/components/swap-request-actions";
import { loadSwapRequests, SwapRequestCard } from "@/components/swap-request-card";
import { KIND_TEXT, transferText, type WordTransfer } from "@/lib/swap-words";
import { addDays, fmtDate, shiftTimes } from "@/lib/util";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const tone: Record<string, Tone> = { REQUESTED: "amber", APPLIED: "green", DECLINED: "red", CANCELLED: "gray" };
const word: Record<string, string> = { REQUESTED: "Waiting", APPLIED: "Made", DECLINED: "Declined", CANCELLED: "Withdrawn" };

export default async function Swaps({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireAdmin();
  const sp = await searchParams;
  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  const [people, waiting, recent] = await Promise.all([
    db.participant.findMany({ where: { programId: s.programId, archivedAt: null }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }] }),
    loadSwapRequests({ programId: s.programId, status: "REQUESTED" }, { checkNow: true, take: 25 }),
    db.swapRequest.findMany({ where: { programId: s.programId, status: { not: "REQUESTED" } }, include: { decidedBy: true }, orderBy: { decidedAt: "desc" }, take: 30 }),
  ]);
  const names = new Map(people.map((p) => [p.id, `${p.lastName}, ${p.firstName}`]));
  const allNames = new Map((await db.participant.findMany({ where: { programId: s.programId } })).map((p) => [p.id, `${p.lastName}, ${p.firstName}`]));
  const nameRec = Object.fromEntries(allNames);
  // the published rows a waiting request is about (several for a request to be off several at once), joined for the finder's link
  const rowOf = async (r: (typeof waiting)[number]) => {
    const ids: string[] = [];
    for (const t of ((r.targets as Any[] | null) ?? [r.target]) as Any[]) {
      const row = await db.scheduledShift.findFirst({ where: { scheduleId: r.scheduleId, participantId: r.participantId, dutyDate: addDays(r.schedule.interval.startDate, t.day), name: t.name } });
      if (!row) return undefined;
      ids.push(row.id);
    }
    return ids.join(",");
  };
  const rows = await Promise.all(waiting.map(rowOf));
  const who = sp.participant && names.has(sp.participant) ? sp.participant : "";
  const theirs = who ? await db.scheduledShift.findMany({
    where: { participantId: who, schedule: { status: "PUBLISHED", interval: { programId: s.programId } }, endsAt: { gte: today } },
    include: { institution: true }, orderBy: { startsAt: "asc" }, take: 60,
  }) : [];
  const words = (c: Any, you?: string) => ((c?.transfers ?? []) as WordTransfer[]).map((t, i) => <li key={i}>{transferText(t, allNames, you)}</li>);

  return (
    <div className="max-w-5xl">
      <PageHeader title="Swaps" description="Swaps on published schedules. Participants send swaps from their Shift swaps tab; each goes to everyone in it and to you, and is made on the published schedule the moment you and all of them have accepted. Every hard rule and soft goal a swap breaks is listed; you can approve it anyway. You can also find and make a swap for anyone." />
      <Flash sp={sp} />

      <h2 className="mb-2 text-base font-semibold">Waiting ({waiting.length})</h2>
      {!waiting.length && <p className="mb-6 text-sm text-muted">No swap requests are waiting.</p>}
      <div className="mb-8 space-y-3" data-testid="swaps-waiting-list">
        {waiting.map((r, i) => (
          <SwapRequestCard key={r.id} r={r} names={nameRec} admin>
            <SwapRequestActions id={r.id} canMake={!!r.chosen} mode="admin" breaksHard={r.breaches?.hard.length ?? 0} approved={!!r.approvedAt}
              findHref={rows[i] ? `/swaps/find/${rows[i]}?request=${r.id}` : undefined} />
          </SwapRequestCard>
        ))}
      </div>

      <h2 className="mb-2 text-base font-semibold">Find a swap for someone</h2>
      <form className="mb-3 flex flex-wrap items-end gap-2" method="get">
        <label className="text-sm max-sm:w-full"><span className="mb-1 block font-medium">Participant</span>
          <Select name="participant" defaultValue={who} className="w-full sm:w-72">
            <option value="">Choose…</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.lastName}, {p.firstName}</option>)}
          </Select>
        </label>
        <Button size="sm" variant="outline">Show their shifts</Button>
      </form>
      {who && (
        <form method="get" action="/swaps/find" className="mb-8 space-y-2">
        <p className="text-sm text-muted">Find swaps for one shift, or tick up to 4 and find packages that take {names.get(who)} off all of them at once, each checked as a whole.</p>
        <Card className="overflow-x-auto">
          <table className="rtable w-full" data-testid="their-shifts">
            <thead className="border-b border-line bg-surface"><tr>{["", "Date", "Shift", "Time", "Where", ""].map((x, i) => <th key={i} className={th}>{x}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {theirs.map((x) => (
                <tr key={x.id}>
                  <td className={td}><input type="checkbox" name="r" value={x.id} aria-label={`Choose ${x.name} on ${fmtDate(x.dutyDate)}`} data-testid="pick-shift" /></td>
                  <td className={td}>{fmtDate(x.dutyDate)}</td>
                  <td className={td}>{x.name}{x.backup && <span className="ml-1 text-xs text-muted">(backup)</span>}</td>
                  <td className={td}>{shiftTimes(x.startsAt.getUTCHours() * 60 + x.startsAt.getUTCMinutes(), Math.round((x.endsAt.getTime() - x.startsAt.getTime()) / 60000))}</td>
                  <td className={td}>{x.institution.name}</td>
                  <td className={td}><Link href={`/swaps/find/${x.id}`} className="text-brand hover:underline">Find swaps</Link></td>
                </tr>
              ))}
              {!theirs.length && <tr><td colSpan={6} className="px-3 py-4 text-sm text-muted">No published shifts coming up for {names.get(who)}.</td></tr>}
            </tbody>
          </table>
        </Card>
        {theirs.length > 0 && <Button size="sm" data-testid="find-several">Find swaps for the ticked shifts</Button>}
        </form>
      )}

      <h2 className="mb-2 text-base font-semibold">Decided</h2>
      {!recent.length ? <p className="text-sm text-muted">None yet.</p> : (
        <Card className="overflow-x-auto">
          <table className="rtable w-full">
            <thead className="border-b border-line bg-surface"><tr>{["When", "For", "Swap", "Outcome"].map((x) => <th key={x} className={th}>{x}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {recent.map((r) => {
                const t = r.target as Any;
                return (
                  <tr key={r.id} data-testid="swap-decided">
                    <td className={td}>{r.decidedAt ? fmtDate(r.decidedAt) : ""}</td>
                    <td className={td}>{allNames.get(r.participantId)}: {t.name} {t.label}</td>
                    <td className={td}><ul className="list-disc pl-4 text-sm">{r.chosen ? words(r.chosen) : <li>find cover</li>}</ul></td>
                    <td className={td}><Badge tone={tone[r.status]}>{word[r.status]}</Badge>{r.decidedBy && <span className="ml-1 text-xs text-muted">by {r.decidedBy.name}</span>}
                      {r.decisionNote && <div className="text-xs text-muted">{r.decisionNote}</div>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
      {!people.length && <Notice tone="amber">No participants yet.</Notice>}
    </div>
  );
}
