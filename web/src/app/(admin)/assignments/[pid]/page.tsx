// One participant: choose an interval, then set up everything about them for it.
import { defaultInterval, todayIn } from "@/lib/interval-window";
import Link from "@/components/glink";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  addAdjustment, addRequiredOff, addShiftOnOff, assignToInterval, deleteAdjustment, deletePersonalAcademic, deleteShiftOnOff, deleteTimeOff,
  removeFromInterval, saveInstitutions, savePreferences, saveRole,
} from "@/app/assignment-actions";
import { roleSites } from "@/lib/role-institutions";
import { InstitutionsForm } from "@/components/institutions-form";
import { ShiftOnOffForm } from "@/components/shift-on-off-form";
import { offWhen } from "@/lib/time-off-words";
import { Flash } from "@/components/entity-pages";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { Badge, Card, Notice, td, th } from "@/components/ui/misc";
import { DOW, cn, eachDay, fmtDate, fmtRange, hhmm, shiftTimes, ymd } from "@/lib/util";
import { adjText, avgShiftHours, netAdjustment, netText } from "@/lib/adjust";
import { instOf } from "@/lib/scope";

type SP = Record<string, string | undefined>;

function Section({ id, title, hint, children }: { id: string; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section id={id} className="scroll-mt-4">
      <h2 className="text-base font-semibold">{title}</h2>
      {hint && <p className="mt-0.5 max-w-3xl text-sm text-muted">{hint}</p>}
      <Card className="mt-2 p-4">{children}</Card>
    </section>
  );
}
const Remove = ({ action, label }: { action: () => Promise<void>; label: string }) => (
  <form action={action} className="inline"><button className="text-xs text-red-700 hover:underline" aria-label={label}>Remove</button></form>
);

export default async function ParticipantAssignment({ params, searchParams }: { params: Promise<{ pid: string }>; searchParams: Promise<SP> }) {
  const s = await requireAdmin();
  const { pid } = await params;
  const sp = await searchParams;
  const p = await db.participant.findFirst({ where: { id: pid, programId: s.programId } });
  if (!p) notFound();
  // archived intervals are left out of the list, unless one is asked for by its link
  const intervals = (await db.interval.findMany({ where: { programId: s.programId }, orderBy: { startDate: "desc" } })).filter((i) => !i.archivedAt || i.id === sp.interval);
  // (24 Dec 2026) none asked for: the first interval not yet published that has not ended (not the newest one)
  const tz = (await db.program.findUnique({ where: { id: s.programId }, select: { timezone: true } }))?.timezone;
  const iv = intervals.find((i) => i.id === sp.interval) ?? defaultInterval([...intervals].reverse(), todayIn(tz));
  const name = `${p.firstName} ${p.lastName}`;
  const a = iv ? await db.assignment.findFirst({ where: { participantId: pid, startDate: { lte: iv.endDate }, endDate: { gte: iv.startDate } }, include: { institutions: true, role: true }, orderBy: { startDate: "asc" } }) : null;
  const head = (
    <div className="mb-4">
      <Link href="/assignments" className="text-sm text-brand hover:underline">← Assignments</Link>
      <h1 className="mt-1 text-xl font-semibold tracking-tight">{name}</h1>
      <p className="mt-0.5 text-sm text-muted">{a ? `${a.role.name} in ${iv!.name}` : "No role (not assigned)"}{p.email ? ` · ${p.email}` : ""} · <Link href={`/participants/${p.id}`} className="text-brand hover:underline">Participant record</Link></p>
    </div>
  );
  if (!iv) return <>{head}<Notice tone="amber">There are no intervals yet. Create one under Intervals first.</Notice></>;

  const pick = (
    <form className="mb-5 flex flex-wrap items-end gap-3" data-testid="interval-picker">
      <label className="text-sm"><span className="mb-1 block font-medium">Interval</span>
        <Select name="interval" defaultValue={iv.id} className="w-full sm:w-72">{intervals.map((i) => <option key={i.id} value={i.id}>{i.name} ({fmtRange(i.startDate, i.endDate)})</option>)}</Select></label>
      <Button variant="outline">Open</Button>
    </form>
  );
  // the roles to choose from (their current one stays in the list even if it has been archived since)
  // (19 Dec 2026) a periodic participant has only the Periodic Participant role; nobody else has it
  const roles = (await db.role.findMany({ where: { programId: s.programId, OR: [{ archivedAt: null }, ...(a ? [{ id: a.roleId }] : [])] }, orderBy: [{ level: "asc" }, { name: "asc" }] }))
    .filter((r) => r.periodic === p.periodic || r.id === a?.roleId);
  // the role they start with: the one from their nearest earlier assignment (else the nearest later one)
  const theirs = !a ? await db.assignment.findMany({ where: { participantId: pid }, select: { roleId: true, startDate: true } }) : [];
  const before = theirs.filter((x) => x.startDate < iv.startDate).sort((x, y) => y.startDate.getTime() - x.startDate.getTime())[0];
  const after = theirs.filter((x) => x.startDate >= iv.startDate).sort((x, y) => x.startDate.getTime() - y.startDate.getTime())[0];
  const suggested = p.periodic ? roles.find((r) => r.periodic)?.id ?? "" : (before ?? after)?.roleId ?? "";
  if (!a) return (
    <>{head}{pick}<Flash sp={sp} />
      <Card className="p-5" data-testid="not-assigned">
        <p className="text-sm">{name} is not assigned to <strong>{iv.name}</strong> ({fmtRange(iv.startDate, iv.endDate)}).</p>
        <p className="mt-1 text-sm text-muted">Choose their role for this interval. Assigning them covers the whole interval, with the role&apos;s number of shifts (or hours), its institutions and its rules; you can adjust it next.</p>
        <form action={assignToInterval.bind(null, pid, iv.id)} className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-sm"><span className="mb-1 block font-medium">Role for {iv.name}</span>
            <Select name="roleId" defaultValue={suggested} required className="w-56" data-testid="assign-role">
              <option value="" disabled>Choose a role</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></label>
          <Button>Assign to {iv.name}</Button>
        </form>
        {!roles.length && <p className="mt-2 text-sm text-amber-800">There are no roles yet. <Link href="/roles/new" className="underline">Add one under Roles</Link>.</p>}
      </Card>
    </>
  );

  const [insts, adjustments, offs, personal, shifts, roleRows, onOff, sites, roleRules] = await Promise.all([
    db.institution.findMany({ where: { ...instOf(s.programId), archivedAt: null }, orderBy: { name: "asc" } }),
    db.shiftAdjustment.findMany({ where: { participantId: pid, intervalId: iv.id }, orderBy: { createdAt: "asc" } }),
    db.timeOff.findMany({ where: { participantId: pid, startDate: { lte: iv.endDate }, endDate: { gte: iv.startDate } }, orderBy: { startDate: "asc" } }),
    db.academicDay.findMany({ where: { participantId: pid, archivedAt: null, OR: [{ startDate: null }, { startDate: { lte: iv.endDate } }], AND: [{ OR: [{ endDate: null }, { endDate: { gte: iv.startDate } }] }] }, include: { occurrences: true }, orderBy: { dayOfWeek: "asc" } }),
    db.shift.findMany({ where: { programId: s.programId, active: true, archivedAt: null }, include: { institution: true, category: true }, orderBy: [{ institutionId: "asc" }, { startMinute: "asc" }] }),
    db.shiftRole.findMany({ where: { roleId: a.roleId } }),
    db.shiftOnOff.findMany({ where: { participantId: pid, intervalId: iv.id }, include: { shift: { include: { institution: true } } }, orderBy: [{ date: "asc" }, { works: "desc" }] }),
    roleSites(a.roleId),
    db.rule.count({ where: { programId: s.programId, scope: "ROLE", archivedAt: null, targets: { some: { roleId: a.roleId } } } }),
  ]);
  const role = a.role;
  const siteIds = new Set(sites.map((x) => x.institutionId)), rolePct = new Map(sites.map((x) => [x.institutionId, x.sharePercent]));
  const instRows = insts.filter((i) => !sites.length || siteIds.has(i.id) || a.institutions.some((x) => x.institutionId === i.id));
  const at = new Map(a.institutions.map((i) => [i.institutionId, i]));
  const inHours = role.contractUnit === "HOURS";
  const unit = inHours ? "hours" : "shifts";
  const baseMin = inHours ? role.defaultMinHours : a.minShifts ?? role.defaultMinShifts, baseMax = inHours ? role.defaultMaxHours : a.maxShifts ?? role.defaultMaxShifts;
  const range = (lo: number | null, hi: number | null) => (lo == null || hi == null ? "not set" : lo === hi ? `${lo}` : `${lo}–${hi}`);
  const eligibleRole = new Map(roleRows.map((r) => [r.shiftId, r.eligible]));
  const eligible = shifts.filter((x) => (eligibleRole.get(x.id) ?? true) && at.has(x.institutionId));
  const clinical = eligible.filter((x) => !x.isBackup && !(a.noNights && x.category.isNight));
  // adjustments (20 Dec 2026): each in shifts or hours; the other unit from the role's is converted at the average length
  // of the shifts they can work on their days in the interval, exactly as the compile step does (lib/adjust.ts)
  const workable = shifts.filter((x) => (eligibleRole.get(x.id) ?? true) && (at.has(x.institutionId) || x.anyInstitution) && !(a.noNights && x.category.isNight));
  const myDays = eachDay(a.startDate > iv.startDate ? a.startDate : iv.startDate, a.endDate < iv.endDate ? a.endDate : iv.endDate);
  const net = netAdjustment(adjustments, role.contractUnit, avgShiftHours(workable, myDays));
  const delta = net.delta;
  const backups = eligible.filter((x) => x.isBackup);
  const required = offs.filter((t) => t.kind === "REQUIRED_OFF");
  const others = offs.filter((t) => t.kind !== "REQUIRED_OFF");
  const partial = a.startDate > iv.startDate || a.endDate < iv.endDate;

  return (
    <>
      {head}{pick}<Flash sp={sp} />
      <Card className="mb-6 p-4" data-testid="assignment-summary">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 text-sm">
            <p><span className="font-medium">{iv.name}:</span> {partial ? `${fmtRange(a.startDate, a.endDate)} (an older assignment covering part of the interval)` : `the whole interval, ${fmtRange(iv.startDate, iv.endDate)}`}</p>
            <p data-testid="shift-count"><span className="font-medium">{inHours ? "Hours" : "Shifts"}:</span> {range(baseMin, baseMax)} {inHours || a.minShifts == null ? `(the ${role.name} default)` : "(set on this assignment before shift counts came from the role)"}
              {adjustments.length > 0 && baseMin != null && baseMax != null && <>, adjusted {netText(net)} = <strong data-testid="adjusted-count">{range(Math.max(0, baseMin + delta), Math.max(0, baseMax + delta))} {unit}</strong></>}</p>
            {baseMin == null && <p className="text-amber-800">The {role.name} role has no default number of {unit}. <Link href={`/roles/${role.id}`} className="underline">Set it under Roles</Link>.</p>}
            <p><span className="font-medium">Can work:</span> {clinical.length} shift type{clinical.length === 1 ? "" : "s"} ({role.name} at {a.institutions.map((i) => insts.find((x) => x.id === i.institutionId)?.shortCode).join(", ")}{a.noNights ? ", no nights" : ""}){backups.length ? `, and ${backups.map((b) => b.name).join(", ")} (on call)` : ""}.</p>
          </div>
          <form action={removeFromInterval.bind(null, pid, iv.id)}><Button variant="outline" size="sm">Remove from {iv.name}</Button></form>
        </div>
        <details className="mt-2 text-sm"><summary className="cursor-pointer text-muted">Which shifts</summary>
          <ul className="mt-1 columns-2 text-xs text-muted md:columns-3">{clinical.map((x) => <li key={x.id}>{x.institution.shortCode} · {x.name} · {shiftTimes(x.startMinute, x.durationMinutes)}</li>)}</ul>
        </details>
      </Card>

      <div className="space-y-6">
        <Section id="role" title="Role" hint="Their role for this interval. It sets their number of shifts or hours, the shifts they can work, their institutions and the role's rules.">
          <form action={saveRole.bind(null, pid, iv.id)} className="flex flex-wrap items-end gap-3" data-testid="role-form">
            <label className="text-sm"><span className="mb-1 block font-medium">Role for {iv.name}</span>
              <Select name="roleId" defaultValue={role.id} className="w-56" data-testid="interval-role">{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></label>
            <Button size="sm" variant="outline">Save role</Button>
          </form>
          <p className="mt-2 text-sm text-muted" data-testid="role-summary">
            {role.name}: {range(baseMin, baseMax)} {unit} per interval · {sites.length === 0 ? "any institution" : sites.length === 1 ? `institution defined by role (${insts.find((i) => i.id === sites[0].institutionId)?.shortCode})` : sites.map((x) => `${insts.find((i) => i.id === x.institutionId)?.shortCode} ${x.sharePercent ?? "?"}%`).join(" / ")} · {roleRules} rule{roleRules === 1 ? "" : "s"} of its own. <Link href={`/roles/${role.id}`} className="text-brand hover:underline">Open the role</Link>
          </p>
        </Section>

        <Section id="institutions" title="Institutions"
          hint={sites.length === 1 ? `Defined by the ${role.name} role. Dates can still limit when they work there.` : sites.length ? `Where they may work in this interval, among ${role.name}'s institutions. The role's shares are filled in; change them here for this person.` : "Where they may work in this interval."}>
          <InstitutionsForm action={saveInstitutions.bind(null, pid, iv.id)} min={ymd(iv.startDate)} max={ymd(iv.endDate)} locked={sites.length === 1}
            rows={instRows.map((i) => ({ id: i.id, name: i.name, code: i.shortCode, on: at.has(i.id), pct: at.get(i.id)?.sharePercent ?? null, from: ymd(at.get(i.id)?.startDate), until: ymd(at.get(i.id)?.endDate), rolePct: sites.length > 1 ? rolePct.get(i.id) ?? null : null }))} />
        </Section>

        <Section id="adjustments" title="Adjustments" hint={`More or fewer shifts or hours for this interval, on top of the role's number. ${role.name} is counted in ${unit}: an adjustment in ${inHours ? "shifts" : "hours"} is converted at the average length of the shifts they can work.`}>
          {adjustments.length > 0 && (
            <table className="mb-3 w-full" data-testid="adjustment-list"><tbody className="divide-y divide-line">
              {adjustments.map((x) => (
                <tr key={x.id}><td className={cn(td, "w-28 font-semibold tabular-nums")}>{adjText(x)}</td><td className={td}>{x.reason || <span className="text-muted">No reason given</span>}</td>
                  <td className={cn(td, "text-right")}><Remove action={deleteAdjustment.bind(null, pid, iv.id, x.id)} label={`Remove adjustment ${adjText(x)}`} /></td></tr>
              ))}
            </tbody></table>
          )}
          <form action={addAdjustment.bind(null, pid, iv.id)} className="flex flex-wrap items-end gap-3">
            <div><Label htmlFor="delta">Amount (+ or −)</Label><Input id="delta" name="delta" type="number" min={-400} max={400} step={1} placeholder={inHours ? "-12" : "-2"} className="w-28" required /></div>
            <div><Label htmlFor="unit">In</Label><Select id="unit" name="unit" defaultValue={role.contractUnit} className="w-28" data-testid="adjustment-unit">
              <option value="SHIFTS">Shifts</option><option value="HOURS">Hours</option></Select></div>
            <div className="min-w-64 flex-1"><Label htmlFor="reason">Reason (optional)</Label><Input id="reason" name="reason" placeholder="Chief duties" /></div>
            <Button size="sm" variant="outline">Add adjustment</Button>
          </form>
        </Section>

        <h2 className="pt-2 text-lg font-semibold tracking-tight">Time off and preferences</h2>

        <Section id="time-off" title="Required time off" hint="When they must not be scheduled: from a start date and time to an end date and time. Always enforced. For last-minute changes.">
          {required.length > 0 && (
            <table className="mb-3 w-full" data-testid="required-off-list"><tbody className="divide-y divide-line">
              {required.map((t) => (
                <tr key={t.id}>
                  <td className={td}>{offWhen(t)}</td>
                  <td className={td}>{t.reason ?? ""}</td>
                  <td className={cn(td, "text-right")}><Remove action={deleteTimeOff.bind(null, pid, iv.id, t.id)} label={`Remove time off ${ymd(t.startDate)}`} /></td>
                </tr>
              ))}
            </tbody></table>
          )}
          <form action={addRequiredOff.bind(null, pid, iv.id)} className="grid items-end gap-3 sm:grid-cols-[auto_auto_auto_auto_1fr_auto]" data-testid="required-off-form">
            <div><Label htmlFor="off-from">Starts</Label><Input id="off-from" name="from" type="date" min={ymd(iv.startDate)} max={ymd(iv.endDate)} required className="w-40" /></div>
            <div><Label htmlFor="off-start">at</Label><Input id="off-start" name="startTime" type="time" defaultValue="00:00" required className="w-36" /></div>
            <div><Label htmlFor="off-until">Ends</Label><Input id="off-until" name="until" type="date" min={ymd(iv.startDate)} className="w-40" /></div>
            <div><Label htmlFor="off-end">at</Label><Input id="off-end" name="endTime" type="time" defaultValue="23:59" required className="w-36" /></div>
            <div><Label htmlFor="off-reason">Reason (optional)</Label><Input id="off-reason" name="reason" /></div>
            <Button size="sm" variant="outline">Add</Button>
          </form>
          <p className="mt-2 text-xs text-muted">Leave &quot;Ends&quot; empty for the same day. Any shift that overlaps the time off, even by a minute, is never given to them.</p>
          {others.length > 0 && (
            <p className="mt-3 text-sm text-muted" data-testid="other-time-off">Also this interval: {others.map((t) => `${t.kind === "VACATION" ? "vacation" : "request off"} ${fmtRange(t.startDate, t.endDate)}${t.status !== "APPROVED" ? ` (${t.status.toLowerCase()})` : ""}`).join("; ")}.{" "}
              <Link href={`/intervals/${iv.id}?tab=requests`} className="text-brand hover:underline">Requests &amp; vacations</Link></p>
          )}

          <div className="mt-5 border-t border-line pt-4" id="shift-on-off">
            <h3 className="text-sm font-semibold">Specific shifts on/off</h3>
            <p className="mb-3 text-xs text-muted">Choose a day, then the shifts they must work or cannot work that day. Always enforced. One shift to work per day.</p>
            {onOff.length > 0 && (
              <table className="mb-3 w-full" data-testid="shift-on-off-list"><tbody className="divide-y divide-line">
                {onOff.map((o) => (
                  <tr key={o.id}>
                    <td className={cn(td, "whitespace-nowrap")}>{DOW[(o.date.getUTCDay() + 6) % 7]} {fmtDate(o.date)}</td>
                    <td className={td}>{o.works ? <Badge tone="green">Must work</Badge> : <Badge tone="red">Cannot work</Badge>} {o.shift.name} <span className="text-xs text-muted">{shiftTimes(o.shift.startMinute, o.shift.durationMinutes)}</span></td>
                    <td className={td}>{o.reason ?? ""}</td>
                    <td className={cn(td, "text-right")}><Remove action={deleteShiftOnOff.bind(null, pid, iv.id, o.id)} label={`Remove ${o.works ? "must work" : "cannot work"} ${o.shift.name} on ${ymd(o.date)}`} /></td>
                  </tr>
                ))}
              </tbody></table>
            )}
            <ShiftOnOffForm action={addShiftOnOff.bind(null, pid, iv.id)} min={ymd(iv.startDate)} max={ymd(iv.endDate)} multiSite={new Set(clinical.map((x) => x.institutionId)).size > 1}
              shifts={clinical.map((x) => ({ id: x.id, name: x.name, times: shiftTimes(x.startMinute, x.durationMinutes), site: x.institution.shortCode, days: x.daysOfWeek }))} />
          </div>
        </Section>

        <Section id="preferences" title="No nights, and notes">
          <form action={savePreferences.bind(null, pid, iv.id)} className="space-y-3">
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" name="noNights" defaultChecked={a.noNights} className="mt-0.5 size-4" />
              <span><span className="font-medium">No nights</span> <span className="text-muted">— cannot be given any night shift this interval (for example for medical or religious reasons). Always enforced.</span></span></label>
            <div><Label htmlFor="notes">Notes</Label>
              <Textarea id="notes" name="notes" rows={3} defaultValue={a.notes ?? ""} placeholder="Why these settings: for your records. Shown with the compiled rules and given to the AI when it explains a schedule." /></div>
            <Button size="sm" variant="outline">Save</Button>
          </form>
        </Section>

        {personal.length > 0 && (
          <Section id="academic" title="Earlier personal academic days" hint="Set up before 12 Dec 2026. They still apply; new protected time goes under Required time off. Remove one when it is no longer needed.">
            <table className="w-full" data-testid="personal-academic-list">
              <thead className="border-b border-line"><tr>{["Name", "When", "Dates", "If a shift overlaps", ""].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">
                {personal.map((x) => (
                  <tr key={x.id}>
                    <td className={td}>{x.name}</td><td className={td}>{DOW[x.dayOfWeek]} {shiftTimes(x.startMinute, x.durationMinutes)}</td>
                    <td className={td}>{x.startDate && x.endDate ? fmtRange(x.startDate, x.endDate) : "Ongoing"}
                      {x.occurrences.some((o) => o.cancelled) && <div className="text-xs text-muted">Not on {x.occurrences.filter((o) => o.cancelled).map((o) => fmtDate(o.date)).join(", ")}</div>}</td>
                    <td className={td}>{x.overlapPolicy === "BLOCKED" ? <Badge tone="blue">Cannot work it</Badge> : <Badge>Can work it</Badge>}</td>
                    <td className={cn(td, "text-right")}><Remove action={deletePersonalAcademic.bind(null, pid, iv.id, x.id)} label={`Remove ${x.name}`} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Section>
        )}
      </div>
      <p className="mt-6 text-xs text-muted"><Link href={`/intervals/${iv.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Go to {iv.name}</Link></p>
    </>
  );
}
