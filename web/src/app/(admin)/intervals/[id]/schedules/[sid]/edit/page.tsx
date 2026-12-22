// Edit a finished schedule by hand (drag and drop), with every hard rule checked after each move.
import { peopleWithRoles } from "@/lib/roles";
import { contractOf } from "@/lib/contract";
import Link from "@/components/glink";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { checkRows, editInputs, editorRows, editorSlotsFor, type CheckResult } from "@/lib/schedule-edit";
import { categoryColors, shortCodes } from "@/lib/schedule-view";
import { checkEdit, explainEdit, saveEdit, saveLiveEdit } from "@/app/schedule-edit-actions";
import { ScheduleEditor } from "@/components/schedule-editor";
import { Notice } from "@/components/ui/misc";
import { DOW, addDays, dayDiff, dow } from "@/lib/util";
import { instOf } from "@/lib/scope";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export default async function EditSchedule({ params, searchParams }: { params: Promise<{ id: string; sid: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireAdmin();
  const { id, sid } = await params;
  const sp = await searchParams;
  const sch = await db.schedule.findFirst({ where: { id: sid, intervalId: id, interval: { programId: s.programId } }, include: { interval: true } });
  if (!sch) notFound();
  const review = `/intervals/${id}/schedules/${sid}`;
  if (sch.runStatus !== "DONE" || !sch.inputSnapshot) return <Notice tone="amber">Only a finished schedule can be edited. <Link href={review} className="underline">Back</Link></Notice>;
  // a published schedule is edited in place (14 Dec 2026); anything else is saved as a new draft
  const live = sch.status === "PUBLISHED" && sp.live === "1";
  const iv = sch.interval;
  const [{ rows }, cats, everyone, insts] = await Promise.all([
    editorRows(sid), db.shiftCategory.findMany({ where: { programId: s.programId } }),
    peopleWithRoles(s.programId, iv.startDate, iv.endDate), db.institution.findMany({ where: { ...instOf(s.programId) } }),
  ]);
  const { config: snap } = await editInputs(sch, rows);       // the current setup when it still fits, else the inputs it was made from
  let check: CheckResult & { report?: Any };
  try { check = await checkRows(snap, rows, true); } catch (e) {
    return <Notice tone="red">The rule check could not run on this server: {(e as Error).message}. <Link href={review} className="underline">Back</Link></Notice>;
  }
  const n = dayDiff(iv.startDate, iv.endDate) + 1;
  const academic = new Map<number, string[]>();
  for (const a of (snap.academic_time ?? []) as Any[]) if (a.day >= 0 && a.day < n && !(a.pgy?.length === 1 && a.pgy[0] === -1)) academic.set(a.day, [...(academic.get(a.day) ?? []), `${a.name} ${a.start}`]);
  const days = Array.from({ length: n }, (_, i) => { const d = addDays(iv.startDate, i); return { label: DOW[dow(d)], date: `${d.getUTCMonth() + 1}/${d.getUTCDate()}`, weekend: dow(d) >= 5, academic: academic.get(i)?.join(", ") ?? null }; });
  const snapPeople = new Map<string, Any>((snap.residents ?? []).map((r: Any) => [r.id, r]));
  const byId = new Map(everyone.map((p) => [p.id, p]));
  const ids = [...new Set<string>([...snapPeople.keys(), ...rows.flatMap((r) => (r.participantId ? [r.participantId] : []))])].filter((p) => byId.has(p))
    .sort((a, b) => byId.get(a)!.role.level - byId.get(b)!.role.level || byId.get(a)!.lastName.localeCompare(byId.get(b)!.lastName) || byId.get(a)!.firstName.localeCompare(byId.get(b)!.firstName));
  const people = ids.map((pid) => {
    const p = byId.get(pid)!, sn = snapPeople.get(pid);
    return { id: pid, name: `${p.lastName}, ${p.firstName}`, short: p.lastName, role: p.role.name, min: contractOf(sn)?.min ?? null, max: contractOf(sn)?.max ?? null, hours: !!contractOf(sn)?.hours,
      vacation: sn?.vacation ?? [], off: sn?.mandatory_off ?? [], req: Object.keys(sn?.requests_off ?? {}).map(Number) };
  });
  const color = categoryColors(cats);
  const colors = Object.fromEntries(cats.map((c) => [c.id, { color: color.get(c.id) ?? "#64748b", night: c.isNight }]));
  const slots = await editorSlotsFor(sch, rows, check);
  delete check.report;
  const codes = Object.fromEntries(shortCodes([...rows.map((r) => r.name), ...slots.map((x) => x.name)]));
  return (
    <>
      <div className="mb-3">
        <Link href={review} className="text-sm text-brand hover:underline">← {iv.name} · {sch.label ?? "Schedule"}</Link>
        <h1 className="mt-1 text-xl font-semibold tracking-tight">{live ? `Edit the published ${iv.name} schedule` : `Edit ${sch.label ?? "schedule"} by hand`}</h1>
        {live && <p className="mt-1 text-sm text-amber-800" data-testid="live-banner">This is the published schedule. Saving changes it for everyone at once.</p>}
        {sch.status === "PUBLISHED" && !live && <p className="mt-1 text-sm text-muted">Saving makes a new draft. To change the published schedule itself, <Link href={`/intervals/${id}/schedules/${sid}/edit?live=1`} className="text-brand underline" data-testid="edit-live-link">edit it in place</Link>.</p>}
      </div>
      <ScheduleEditor sid={sid} label={sch.label ?? "this schedule"} reviewHref={review} days={days} people={people} initialRows={rows} initialCheck={check} slots={slots}
        colors={colors} codes={codes} sites={Object.fromEntries(insts.map((i) => [i.id, i.shortCode]))} check={checkEdit} explain={explainEdit} save={live ? saveLiveEdit : saveEdit}
        live={live} historyHref={`/intervals/${id}/schedules/${sid}/history`}
        uncounted={(await db.shift.findMany({ where: { programId: iv.programId, countsTowardTotal: false }, select: { id: true } })).map((x) => x.id)} />
    </>
  );
}
