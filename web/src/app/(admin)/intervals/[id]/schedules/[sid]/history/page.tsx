// The history of a published schedule (14 Dec 2026): for each shift, who has held it, every change, who made it and
// when. Written when the schedule is published, when a swap is made, and when an administrator edits it in place.
import Link from "@/components/glink";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { Badge, Card, PageHeader, td, th } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { fmtRange, parseYmd, ymd } from "@/lib/util";

const HOW: Record<string, string> = { published: "Published", edited: "Edited", swap: "Swap", "place added": "Place added", "place removed": "Place removed" };
const fmtDay = (d: Date) => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
const hm = (d: Date) => d.toISOString().slice(11, 16);

export default async function ShiftHistory({ params, searchParams }: { params: Promise<{ id: string; sid: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireAdmin();
  const { id, sid } = await params;
  const sp = await searchParams;
  const sch = await db.schedule.findFirst({ where: { id: sid, intervalId: id, interval: { programId: s.programId } }, include: { interval: { include: { program: true } } } });
  if (!sch) notFound();
  const tz = sch.interval.program.timezone;
  const when = (d: Date) => d.toLocaleString("en-US", { timeZone: tz, weekday: "short", month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
  const day = sp.day && /^\d{4}-\d{2}-\d{2}$/.test(sp.day) ? parseYmd(sp.day) : null;
  const person = sp.person || "";
  const [changes, people] = await Promise.all([
    db.shiftChange.findMany({ where: { scheduleId: sid, ...(day ? { dutyDate: day } : {}),
      ...(person ? { OR: [{ fromParticipantId: person }, { toParticipantId: person }] } : {}) },
      include: { by: { select: { name: true } } }, orderBy: [{ dutyDate: "asc" }, { startsAt: "asc" }, { name: "asc" }, { at: "asc" }] }),
    db.participant.findMany({ where: { programId: s.programId }, select: { id: true, firstName: true, lastName: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }] }),
  ]);
  const name = new Map(people.map((p) => [p.id, `${p.lastName}, ${p.firstName}`]));
  const who = (pid: string | null) => (pid ? name.get(pid) ?? "someone no longer listed" : "Open");
  // one group per shift (date, name, times); a moved place shows in both
  const groups = new Map<string, typeof changes>();
  for (const c of changes) {
    const k = `${ymd(c.dutyDate)}|${c.name}|${c.startsAt.toISOString()}|${c.backup}`;
    groups.set(k, [...(groups.get(k) ?? []), c]);
  }
  const edits = changes.filter((c) => c.how !== "published").length;
  const back = `/intervals/${id}/schedules/${sid}`;
  return (
    <>
      <PageHeader title={`Shift history: ${sch.interval.name}`} description={`Who has held each shift of the published schedule (${fmtRange(sch.interval.startDate, sch.interval.endDate)}), every change since it was published, who made it and when (${tz} time).`}>
        <Link href={back} className="text-sm text-brand hover:underline">← {sch.label ?? "Schedule"}</Link>
      </PageHeader>
      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" data-testid="history-filters">
        <label className="text-sm"><span className="mb-1 block font-medium">Day</span><Input type="date" name="day" defaultValue={sp.day ?? ""} min={ymd(sch.interval.startDate)} max={ymd(sch.interval.endDate)} /></label>
        <label className="text-sm"><span className="mb-1 block font-medium">Person</span>
          <Select name="person" defaultValue={person} className="w-64"><option value="">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{name.get(p.id)}</option>)}</Select></label>
        <Button size="sm" variant="outline">Show</Button>
        {(day || person) && <Link href={`${back}/history`} className="text-sm text-brand hover:underline">Clear</Link>}
        <span className="ml-auto text-sm text-muted">{edits} change{edits === 1 ? "" : "s"} since publishing{day || person ? " (in this view)" : ""}</span>
      </form>
      {!changes.length && <p className="text-sm text-muted">{sch.status === "PUBLISHED" ? "Nothing recorded for this view." : "History is kept for published schedules."}</p>}
      <div className="space-y-3">
        {[...groups.values()].map((list) => {
          const f = list[0], last = list[list.length - 1];
          const now = last.how === "place removed" ? "Removed" : who(last.toParticipantId);
          return (
            <Card key={f.id} className="overflow-x-auto" data-testid="history-shift">
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-b border-line bg-surface px-3 py-2 text-sm">
                <span className="font-medium">{fmtDay(f.dutyDate)}</span>
                <span>{f.name}{f.backup ? " (backup)" : ""}</span>
                <span className="text-muted tabular-nums">{hm(f.startsAt)}–{hm(f.endsAt)}</span>
                <span className="ml-auto">Now: <b data-testid="history-now">{now}</b></span>
              </div>
              <table className="rtable w-full">
                <thead><tr>{["When", "Change", "From", "To", "By", "Note"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-line">
                  {list.map((c) => (
                    <tr key={c.id} data-testid="history-row" data-how={c.how}>
                      <td className={td + " whitespace-nowrap"}>{when(c.at)}</td>
                      <td className={td}><Badge tone={c.how === "published" ? "gray" : c.how === "swap" ? "blue" : "amber"}>{HOW[c.how] ?? c.how}</Badge></td>
                      <td className={td}>{c.how === "published" || c.how === "place added" ? "—" : who(c.fromParticipantId)}</td>
                      <td className={td}>{c.how === "place removed" ? "—" : who(c.toParticipantId)}</td>
                      <td className={td}>{c.by?.name ?? "—"}</td>
                      <td className={td + " text-xs text-muted"}>{c.note ?? ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          );
        })}
      </div>
    </>
  );
}
