// Swaps on published schedules: requests waiting for an administrator, finding a swap for anyone, and what was decided.
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/components/entity-pages";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Badge, Card, Notice, PageHeader, td, th, type Tone } from "@/components/ui/misc";
import { SwapRequestActions } from "@/components/swap-request-actions";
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
    db.swapRequest.findMany({ where: { programId: s.programId, status: "REQUESTED" }, include: { schedule: { include: { interval: true } }, createdBy: true }, orderBy: { createdAt: "asc" } }),
    db.swapRequest.findMany({ where: { programId: s.programId, status: { not: "REQUESTED" } }, include: { decidedBy: true }, orderBy: { decidedAt: "desc" }, take: 30 }),
  ]);
  const names = new Map(people.map((p) => [p.id, `${p.lastName}, ${p.firstName}`]));
  const allNames = new Map((await db.participant.findMany({ where: { programId: s.programId } })).map((p) => [p.id, `${p.lastName}, ${p.firstName}`]));
  const rowOf = async (r: (typeof waiting)[number]) => {
    const t = r.target as Any;
    const row = await db.scheduledShift.findFirst({ where: { scheduleId: r.scheduleId, participantId: r.participantId, dutyDate: addDays(r.schedule.interval.startDate, t.day), name: t.name } });
    return row?.id;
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
      <PageHeader title="Swaps" description="Swaps on published schedules. Residents find swaps for their own shifts and send the one they want here; you make it on the published schedule (every hard rule is checked again at that moment) or decline it. You can also find a swap for anyone." />
      <Flash sp={sp} />

      <h2 className="mb-2 text-base font-semibold">Waiting ({waiting.length})</h2>
      {!waiting.length && <p className="mb-6 text-sm text-muted">No swap requests are waiting.</p>}
      <div className="mb-8 space-y-3" data-testid="swaps-waiting-list">
        {waiting.map((r, i) => {
          const t = r.target as Any, c = r.chosen as Any;
          return (
            <Card key={r.id} className="p-4" data-testid="swap-request">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <b>{allNames.get(r.participantId)}</b> needs to be off <b>{t.name}{t.kind === "backup" ? " (backup)" : ""}</b> on <b>{t.label}</b>
                <span className="text-muted">({r.schedule.interval.name}; sent {fmtDate(r.createdAt)}{r.createdBy && r.createdById ? ` by ${r.createdBy.name}` : ""})</span>
              </div>
              {r.note && <p className="mt-1 text-sm">&ldquo;{r.note}&rdquo;</p>}
              {c ? (
                <div className="mt-2 text-sm">
                  <Badge tone="blue">{KIND_TEXT[c.kind] ?? c.kind}</Badge> {(c.tags ?? []).map((x: string) => <Badge key={x} tone="gray" className="ml-1">{x}</Badge>)}
                  <ul className="mt-1 list-disc pl-5">{words(c)}</ul>
                </div>
              ) : <p className="mt-2 text-sm text-muted">No swap chosen: they ask you to find cover.</p>}
              <SwapRequestActions id={r.id} canMake={!!c} mode="admin" findHref={rows[i] ? `/swaps/find/${rows[i]}` : undefined} />
            </Card>
          );
        })}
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
        <Card className="mb-8 overflow-x-auto">
          <table className="rtable w-full" data-testid="their-shifts">
            <thead className="border-b border-line bg-surface"><tr>{["Date", "Shift", "Time", "Where", ""].map((x) => <th key={x} className={th}>{x}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {theirs.map((x) => (
                <tr key={x.id}>
                  <td className={td}>{fmtDate(x.dutyDate)}</td>
                  <td className={td}>{x.name}{x.backup && <span className="ml-1 text-xs text-muted">(backup)</span>}</td>
                  <td className={td}>{shiftTimes(x.startsAt.getUTCHours() * 60 + x.startsAt.getUTCMinutes(), Math.round((x.endsAt.getTime() - x.startsAt.getTime()) / 60000))}</td>
                  <td className={td}>{x.institution.name}</td>
                  <td className={td}><Link href={`/swaps/find/${x.id}`} className="text-brand hover:underline">Find swaps</Link></td>
                </tr>
              ))}
              {!theirs.length && <tr><td colSpan={5} className="px-3 py-4 text-sm text-muted">No published shifts coming up for {names.get(who)}.</td></tr>}
            </tbody>
          </table>
        </Card>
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
