// (19 Dec 2026) On a periodic participant's page: when they are available (dates and ranges, recurring days), the
// institutions and shifts they may work, shifts on or off by date, and the intervals they have been put on.
import Link from "@/components/glink";
import { db } from "@/lib/db";
import { addPeriodicOnOff, addPeriodicRange, addPeriodicRecurring, removePeriodicAvailability, removePeriodicOnOff, savePeriodicLimits } from "@/app/periodic-actions";
import { availText, NTH, WEEKDAYS } from "@/lib/periodic";
import { instOf } from "@/lib/scope";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Badge, Card } from "@/components/ui/misc";
import { fmtDate, fmtRange, shiftTimes } from "@/lib/util";

export async function PeriodicSection({ participantId }: { participantId: string }) {
  const p = await db.participant.findUniqueOrThrow({ where: { id: participantId }, include: {
    periodicAvailability: { orderBy: [{ kind: "asc" }, { startDate: "asc" }, { createdAt: "asc" }] },
    periodicShiftOnOff: { include: { shift: { include: { institution: true } } }, orderBy: { date: "asc" } },
    assignments: { include: { interval: true, role: true }, orderBy: { startDate: "asc" } },
  } });
  const [insts, shifts] = await Promise.all([
    db.institution.findMany({ where: { ...instOf(p.programId), archivedAt: null }, orderBy: { name: "asc" } }),
    db.shift.findMany({ where: { programId: p.programId, archivedAt: null, active: true }, include: { institution: true }, orderBy: [{ institutionId: "asc" }, { startMinute: "asc" }] }),
  ]);
  const ranges = p.periodicAvailability.filter((a) => a.kind === "RANGE"), recurring = p.periodicAvailability.filter((a) => a.kind === "RECURRING");
  const row = "flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm";
  return (
    <section id="periodic" className="mt-6 max-w-4xl space-y-4 text-sm" data-testid="periodic-section">
      <div>
        <h2 className="text-base font-semibold">Periodic participant: availability</h2>
        <p className="mt-1 text-muted">They are scheduled only on these days, under the group&apos;s rules. Each date range keeps its own minimum and maximum number of shifts (when a range crosses into another interval, the two share it). Recurring days have a minimum and maximum in each interval. They are put on every interval these fall in automatically, with the Periodic Participant role. Vacation and days off are added for them as for anyone (Vacation, Requests off).</p>
      </div>

      <Card className="divide-y divide-line" data-testid="periodic-ranges">
        <div className="bg-surface px-3 py-2 font-medium">Dates and date ranges</div>
        {ranges.map((a) => (
          <div key={a.id} className={row}><span>{availText(a)}{a.note ? <span className="text-muted"> · {a.note}</span> : null}</span>
            <form action={removePeriodicAvailability.bind(null, p.id, a.id)}><button className="text-xs text-red-700 hover:underline">Remove</button></form></div>
        ))}
        {!ranges.length && <div className="px-3 py-2 text-muted">None yet.</div>}
        <form action={addPeriodicRange.bind(null, p.id)} className="flex flex-wrap items-end gap-3 px-3 py-3">
          <div><Label htmlFor="pr-a">First day</Label><Input id="pr-a" name="startDate" type="date" required /></div>
          <div><Label htmlFor="pr-b">Last day (blank: one day)</Label><Input id="pr-b" name="endDate" type="date" /></div>
          <div><Label htmlFor="pr-min">Min shifts</Label><Input id="pr-min" name="minShifts" type="number" min={0} required className="w-24" /></div>
          <div><Label htmlFor="pr-max">Max shifts</Label><Input id="pr-max" name="maxShifts" type="number" min={0} required className="w-24" /></div>
          <div className="min-w-40 flex-1"><Label htmlFor="pr-note">Note (optional)</Label><Input id="pr-note" name="note" maxLength={200} /></div>
          <Button size="sm" data-testid="periodic-add-range">Add dates</Button>
        </form>
      </Card>

      <Card className="divide-y divide-line" data-testid="periodic-recurring">
        <div className="bg-surface px-3 py-2 font-medium">Recurring days</div>
        {recurring.map((a) => (
          <div key={a.id} className={row}><span>{availText(a)}{a.note ? <span className="text-muted"> · {a.note}</span> : null}</span>
            <form action={removePeriodicAvailability.bind(null, p.id, a.id)}><button className="text-xs text-red-700 hover:underline">Remove</button></form></div>
        ))}
        {!recurring.length && <div className="px-3 py-2 text-muted">None yet.</div>}
        <form action={addPeriodicRecurring.bind(null, p.id)} className="space-y-2 px-3 py-3">
          <div className="flex flex-wrap gap-3">{WEEKDAYS.map((w, i) => <label key={w} className="inline-flex items-center gap-1"><input type="checkbox" name="weekdays" value={i} />{w}</label>)}</div>
          <div className="flex flex-wrap items-end gap-3">
            <div><Label htmlFor="rc-nth">How often</Label><Select id="rc-nth" name="nth" defaultValue="" className="w-56">{NTH.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}</Select></div>
            <div><Label htmlFor="rc-a">From (optional)</Label><Input id="rc-a" name="startDate" type="date" /></div>
            <div><Label htmlFor="rc-b">Until (optional)</Label><Input id="rc-b" name="endDate" type="date" /></div>
            <div><Label htmlFor="rc-min">Min per interval</Label><Input id="rc-min" name="minShifts" type="number" min={0} required className="w-24" /></div>
            <div><Label htmlFor="rc-max">Max per interval</Label><Input id="rc-max" name="maxShifts" type="number" min={0} required className="w-24" /></div>
            <Button size="sm" data-testid="periodic-add-recurring">Add recurring days</Button>
          </div>
        </form>
      </Card>

      <Card className="p-3" data-testid="periodic-limits">
        <form action={savePeriodicLimits.bind(null, p.id)} className="space-y-2">
          <div className="font-medium">Only at these institutions <span className="font-normal text-muted">(none ticked: any)</span></div>
          <div className="flex flex-wrap gap-3">{insts.map((i) => <label key={i.id} className="inline-flex items-center gap-1"><input type="checkbox" name="institutionIds" value={i.id} defaultChecked={p.periodicInstitutionIds.includes(i.id)} />{i.name}</label>)}</div>
          <div className="pt-1 font-medium">Only these shifts <span className="font-normal text-muted">(none ticked: any the role may work)</span></div>
          <div className="grid gap-1 sm:grid-cols-2">{shifts.map((x) => <label key={x.id} className="inline-flex items-center gap-1"><input type="checkbox" name="shiftIds" value={x.id} defaultChecked={p.periodicShiftIds.includes(x.id)} />{x.institution.shortCode} · {x.name} ({shiftTimes(x.startMinute, x.durationMinutes)})</label>)}</div>
          <Button size="sm" variant="outline" data-testid="periodic-save-limits">Save institutions and shifts</Button>
        </form>
      </Card>

      <Card className="divide-y divide-line" data-testid="periodic-onoff">
        <div className="bg-surface px-3 py-2 font-medium">Shifts on or off on a date</div>
        {p.periodicShiftOnOff.map((x) => (
          <div key={x.id} className={row}><span>{fmtDate(x.date)}: {x.works ? <Badge tone="green">Works</Badge> : <Badge tone="red">Not</Badge>} {x.shift.institution.shortCode} · {x.shift.name}{x.reason ? <span className="text-muted"> · {x.reason}</span> : null}</span>
            <form action={removePeriodicOnOff.bind(null, p.id, x.id)}><button className="text-xs text-red-700 hover:underline">Remove</button></form></div>
        ))}
        {!p.periodicShiftOnOff.length && <div className="px-3 py-2 text-muted">None.</div>}
        <form action={addPeriodicOnOff.bind(null, p.id)} className="flex flex-wrap items-end gap-3 px-3 py-3">
          <div><Label htmlFor="oo-d">Date</Label><Input id="oo-d" name="date" type="date" required /></div>
          <div><Label htmlFor="oo-s">Shift</Label><Select id="oo-s" name="shiftId" required className="w-72">{shifts.map((x) => <option key={x.id} value={x.id}>{x.institution.shortCode} · {x.name} ({shiftTimes(x.startMinute, x.durationMinutes)})</option>)}</Select></div>
          <label className="inline-flex items-center gap-1 pb-2"><input type="checkbox" name="works" defaultChecked />Works it (untick: must not)</label>
          <div className="min-w-40 flex-1"><Label htmlFor="oo-r">Reason (optional)</Label><Input id="oo-r" name="reason" maxLength={200} /></div>
          <Button size="sm" data-testid="periodic-add-onoff">Add</Button>
        </form>
      </Card>

      <Card className="divide-y divide-line" data-testid="periodic-intervals">
        <div className="bg-surface px-3 py-2 font-medium">Intervals they are on</div>
        {p.assignments.map((a) => (
          <div key={a.id} className={row}><span>{a.interval?.name ?? "Assignment"} · {fmtRange(a.startDate, a.endDate)} · {a.role.name}{a.periodic ? <span className="text-muted"> (added automatically)</span> : null}</span>
            {a.intervalId && <Link href={`/assignments/${p.id}?interval=${a.intervalId}`} className="text-xs text-brand hover:underline">Open</Link>}</div>
        ))}
        {!p.assignments.length && <div className="px-3 py-2 text-muted">None yet: they are added once an interval covering their days exists.</div>}
      </Card>
    </section>
  );
}
