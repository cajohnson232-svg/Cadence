// Edit a finished schedule by hand (drag and drop), with every hard rule checked after each move.
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { checkRows, editorRows, editorSlots, type CheckResult } from "@/lib/schedule-edit";
import { categoryColors, shortCodes } from "@/lib/schedule-view";
import { checkEdit, explainEdit, saveEdit } from "@/app/schedule-edit-actions";
import { ScheduleEditor } from "@/components/schedule-editor";
import { Notice } from "@/components/ui/misc";
import { DOW, addDays, dayDiff, dow } from "@/lib/util";
import { instOf } from "@/lib/scope";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export default async function EditSchedule({ params }: { params: Promise<{ id: string; sid: string }> }) {
  const s = await requireAdmin();
  const { id, sid } = await params;
  const sch = await db.schedule.findFirst({ where: { id: sid, intervalId: id, interval: { programId: s.programId } }, include: { interval: true } });
  if (!sch) notFound();
  const review = `/intervals/${id}/schedules/${sid}`;
  if (sch.runStatus !== "DONE" || !sch.inputSnapshot) return <Notice tone="amber">Only a finished schedule can be edited. <Link href={review} className="underline">Back</Link></Notice>;
  const iv = sch.interval, snap = sch.inputSnapshot as Any;
  const [{ rows }, cats, everyone, insts] = await Promise.all([
    editorRows(sid), db.shiftCategory.findMany({ where: { programId: s.programId } }),
    db.participant.findMany({ where: { programId: s.programId }, include: { role: true } }), db.institution.findMany({ where: { ...instOf(s.programId) } }),
  ]);
  let check: CheckResult & { report?: Any };
  try { check = await checkRows(snap, rows, !(sch.report as Any)?.slots?.length); } catch (e) {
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
    return { id: pid, name: `${p.lastName}, ${p.firstName}`, short: p.lastName, role: p.role.name, min: sn?.shifts_min ?? null, max: sn?.shifts_max ?? null,
      vacation: sn?.vacation ?? [], off: sn?.mandatory_off ?? [], req: Object.keys(sn?.requests_off ?? {}).map(Number) };
  });
  const color = categoryColors(cats);
  const colors = Object.fromEntries(cats.map((c) => [c.id, { color: color.get(c.id) ?? "#64748b", night: c.isNight }]));
  const slots = await editorSlots((sch.report as Any)?.slots?.length ? sch.report : check.report, rows);
  delete check.report;
  const codes = Object.fromEntries(shortCodes([...rows.map((r) => r.name), ...slots.map((x) => x.name)]));
  return (
    <>
      <div className="mb-3">
        <Link href={review} className="text-sm text-brand hover:underline">← {iv.name} · {sch.label ?? "Schedule"}</Link>
        <h1 className="mt-1 text-xl font-semibold tracking-tight">Edit {sch.label ?? "schedule"} by hand</h1>
      </div>
      <ScheduleEditor sid={sid} label={sch.label ?? "this schedule"} reviewHref={review} days={days} people={people} initialRows={rows} initialCheck={check} slots={slots}
        colors={colors} codes={codes} sites={Object.fromEntries(insts.map((i) => [i.id, i.shortCode]))} check={checkEdit} explain={explainEdit} save={saveEdit} />
    </>
  );
}
