// The interval hub: everything that feeds one scheduling period, on one page.
import { peopleWithRoles } from "@/lib/roles";
import Link from "@/components/glink";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { adjText } from "@/lib/adjust";
import { compileInterval, type Compiled } from "@/lib/compile";
import { otherGroupShifts, type OtherGroups } from "@/lib/cross-group";
import { offWhen } from "@/lib/time-off-words";
import { contractOf, contractText } from "@/lib/contract";
import { cancelSchedule, stopScheduleEarly, discardSchedule, generateSchedule, setIntervalArchived, setIntervalStatus, setRequestsOpen, unpublishSchedule } from "@/app/actions";
import { BUDGETS, runProgress, settleInterval } from "@/lib/engine";
import { fmtDuration, fmtWhen, shiftsToFill, standing } from "@/lib/schedule-view";
import { RunProgress } from "@/components/run-progress";
import { addPriorShift, clearPriorShifts, deletePriorShift, pastePriorShifts, uploadPriorShifts } from "@/app/prior-actions";
import { uploadScheduleFor } from "@/app/schedule-edit-actions";
import { Select } from "@/components/ui/input";
import { Flash } from "@/components/entity-pages";
import { RequestStatusButtons } from "@/components/request-buttons";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge, Card, Notice, td, th, type Tone } from "@/components/ui/misc";
import { DOW, addDays, cn, dow, fmtDate, fmtRange, fmtShort, hhmm, overlaps, shiftTimes, toMinutes, ymd } from "@/lib/util";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const TABS = [["coverage", "Coverage"], ["requests", "Requests & vacations"], ["adjustments", "Adjustments"], ["rules", "Compiled rules"], ["schedule", "Schedule"]] as const;
const statusTone: Record<string, Tone> = { DRAFT: "gray", LOCKED: "amber", PUBLISHED: "green", APPROVED: "green", PENDING: "amber", DENIED: "red" };
const engineTone: Record<string, Tone> = { enforced: "green", "stored only": "gray", "needs review": "amber" };
const title = (s: string) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase().replace(/_/g, " ");
const person = (p: { firstName: string; lastName: string }) => `${p.lastName}, ${p.firstName}`;

export default async function IntervalHub({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireAdmin();
  const { id } = await params;
  const sp = await searchParams;
  if (!(await db.interval.findFirst({ where: { id, programId: s.programId } }))) notFound();
  await settleInterval(id);                       // if an engine run has finished since the last visit, bring its result in
  const c = await compileInterval(id);
  const active = await db.schedule.findFirst({ where: { intervalId: id, runStatus: { in: ["QUEUED", "RUNNING"] } } });
  const iv = c.interval;
  const tab = TABS.some(([k]) => k === sp.tab) ? sp.tab! : "coverage";
  const n = c.config.n_days;
  const days = Array.from({ length: n }, (_, i) => addDays(iv.startDate, i));
  const here = `/intervals/${id}`;
  const enforced = c.compiledRules.filter((r) => r.engine === "enforced").length;

  return (
    <>
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <Link href="/intervals" className="text-sm text-brand hover:underline">← All intervals</Link>
          <h1 className="mt-1 flex items-center gap-2 text-xl font-semibold tracking-tight">
            {iv.name} <Badge tone={statusTone[iv.status]}>{title(iv.status)}</Badge>
            {iv.requestsOpen ? <Badge tone="green">Requests open</Badge> : <Badge>Requests closed</Badge>}
          </h1>
          <p className="mt-1 text-sm text-muted">
            {fmtRange(iv.startDate, iv.endDate)} · {n} days · {c.config.residents.length} participants
            {iv.requestDeadline ? ` · request deadline ${fmtDate(iv.requestDeadline)} ${iv.requestDeadline.toISOString().slice(11, 16)}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form action={setRequestsOpen.bind(null, id, !iv.requestsOpen)}><Button variant="outline" size="sm">{iv.requestsOpen ? "Close requests" : "Open requests"}</Button></form>
          {iv.status === "DRAFT" && <form action={setIntervalStatus.bind(null, id, "LOCKED")}><Button variant="outline" size="sm">Lock inputs</Button></form>}
          {iv.status === "LOCKED" && <form action={setIntervalStatus.bind(null, id, "DRAFT")}><Button variant="outline" size="sm">Unlock</Button></form>}
          {iv.status === "PUBLISHED" && <form action={unpublishSchedule.bind(null, id, here)}><Button variant="outline" size="sm">Unpublish</Button></form>}
          <Link href={`${here}/edit`} className={buttonVariants({ variant: "outline", size: "sm" })}>Edit details</Link>
          <form action={setIntervalArchived.bind(null, id, !iv.archivedAt)}><Button variant="ghost" size="sm" data-testid="archive-interval">{iv.archivedAt ? "Restore to the list" : "Archive"}</Button></form>
          {active
            ? <Link href={`${here}?tab=schedule`} className={buttonVariants({ variant: "outline", size: "sm" })}>Generating…</Link>
            : <Link href={`${here}?tab=schedule#generate`} className={buttonVariants({ size: "sm" })}>Generate schedule</Link>}
        </div>
      </div>
      <Flash sp={sp} />
      {iv.archivedAt && <Notice tone="amber">This interval is archived: it is left off the Intervals list and the interval pickers. Its published schedule stays on the calendar and everywhere else.</Notice>}
      {iv.status === "LOCKED" && <Notice tone="amber">This interval is locked. Its inputs are meant to stay as they are; unlock it to make changes.</Notice>}
      {iv.status === "PUBLISHED" && <Notice tone="amber">This interval is published. Changing its inputs does not change the published schedule: generate again and publish the new one.</Notice>}
      <div role="tablist" className="-mx-4 mb-4 flex gap-1 overflow-x-auto border-b border-line px-4 [scrollbar-width:none] md:mx-0 md:px-0">
        {TABS.map(([k, label]) => (
          <Link key={k} role="tab" aria-selected={tab === k} href={`${here}?tab=${k}`}
            className={cn("-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-2 text-sm", tab === k ? "border-brand font-medium text-brand-dark" : "border-transparent text-muted hover:text-ink")}>
            {label}{k === "rules" ? ` (${c.compiledRules.length})` : ""}
          </Link>
        ))}
      </div>
      {tab === "coverage" && <Coverage c={c} days={days} />}
      {tab === "requests" && <Requests c={c} id={id} programId={s.programId} />}
      {tab === "adjustments" && <Adjustments c={c} id={id} />}
      {tab === "rules" && <Rules c={c} id={id} engine={sp.engine} enforced={enforced} />}
      {tab === "schedule" && <ScheduleTab c={c} id={id} enforced={enforced} openPrior={sp.open === "prior"} />}
    </>
  );
}

type C = Awaited<ReturnType<typeof compileInterval>>;

// ───────────────────────────── Coverage: shifts x days with headcount ─────────────────────────────
function Coverage({ c, days }: { c: C; days: Date[] }) {
  const all = c.config.shift_templates as Any[];
  const base = all.filter((t) => !t.only_days).sort((a, b) => a.site.localeCompare(b.site) || toMinutes(a.start) - toMinutes(b.start) || a.name.localeCompare(b.name));
  const dated = all.filter((t) => t.only_days);
  const extra = dated.filter((t) => !base.some((b) => b.ref === t.ref));
  const rows = [...base.map((t) => ({ key: t.ref, t })), ...extra.map((t) => ({ key: t.special_ref, t }))];
  const range = (t: Any) => (t.max_headcount > t.headcount ? `${t.headcount}–${t.max_headcount}` : String(t.headcount));
  const time = (t: Any) => { const st = toMinutes(t.start); return `${t.start}–${hhmm(st + t.hours * 60)}`; };
  const cell = (row: { key: string; t: Any }, d: number, wd: number) => {
    const normal = !row.t.only_days && row.t.weekdays.includes(wd) && !row.t.except_days.includes(d) ? row.t : null;
    const special = dated.filter((t) => t.only_days.includes(d) && (row.t.only_days ? t.special_ref === row.key : t.ref === row.key));
    return { normal, special, need: (normal?.headcount ?? 0) + special.reduce((a, t) => a + t.headcount, 0) };
  };
  const sessions = c.sessions.filter((x) => x.date >= c.interval.startDate);
  const total = days.map((_, d) => rows.reduce((a, r) => a + cell(r, d, dow(days[d])).need, 0));
  const present = days.map((_, d) => (c.config.residents as Any[]).filter((r) => !r.vacation.includes(d) && !r.mandatory_off.includes(d)).length);
  const specialDays = new Map<number, string[]>();
  for (const r of c.compiledRules) if (r.origin === "Special staffing day" && r.from) {
    const d = Math.round((new Date(r.from + "T00:00:00Z").getTime() - c.interval.startDate.getTime()) / 86400000);
    specialDays.set(d, [...(specialDays.get(d) ?? []), `${r.appliesTo}: ${r.text}`]);
  }
  const head = "border-b border-line px-1 py-1 text-center text-[11px] font-medium leading-tight";
  let site = "";
  return (
    <>
      <p className="mb-2 text-sm text-muted">
        Required headcount for every shift on every day, with special staffing days and academic time applied. A range
        (1–2) means the first number must be filled and the extra places are used only where they get someone to their
        minimum number of shifts; 0–1 is a shift nobody has to work.
        <span className="ml-2 inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-sm bg-amber-200" /> changed by a special staffing day</span>
        <span className="ml-2 inline-flex items-center gap-1"><span className="inline-block size-2.5 rounded-sm bg-sky-200" /> academic time that day</span>
      </p>
      <Card className="overflow-x-auto">
        <table className="border-collapse text-sm" data-testid="coverage-grid">
          <thead>
            <tr>
              <th className="sticky left-0 z-10 min-w-56 border-b border-line bg-white px-3 py-1 text-left text-xs font-semibold uppercase tracking-wide text-muted">Shift</th>
              {days.map((d, i) => {
                const ses = sessions.filter((x) => ymd(x.date) === ymd(d));
                const sd = specialDays.get(i);
                const tip = [...ses.map((x) => `${x.name} ${hhmm(x.startMinute)}–${hhmm(x.startMinute + x.durationMinutes)} (${x.policy.toLowerCase()})`), ...(sd ?? [])].join("\n");
                return (
                  <th key={i} title={tip || undefined} className={cn(head, "min-w-8", dow(d) >= 5 && "bg-slate-100", ses.length && "bg-sky-100", sd && "bg-amber-100")}>
                    {DOW[dow(d)].slice(0, 2)}<br />{d.getUTCDate()}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.flatMap((r) => {
              const showSite = r.t.site !== site;
              site = r.t.site;
              return [
                ...(showSite ? [<tr key={"site" + r.t.site}><td colSpan={days.length + 1} className="sticky left-0 border-b border-line bg-surface px-3 py-1 text-xs font-semibold text-muted">{r.t.site}</td></tr>] : []),
                <tr key={r.key}>
                  <th scope="row" className="sticky left-0 z-10 border-b border-line bg-white px-3 py-1 text-left font-normal">
                    <span className="font-medium">{r.t.name}</span> <span className="text-xs text-muted">{time(r.t)} · {r.t.category}{r.t.pod ? ` · ${r.t.pod}` : ""}</span>
                  </th>
                  {days.map((d, i) => {
                    const x = cell(r, i, dow(d));
                    const tip = x.special.map((t) => `${t.name} ${time(t)}, needs ${range(t)}`).join("\n");
                    return (
                      <td key={i} title={tip || undefined} className={cn("border-b border-l border-line px-1 py-1 text-center tabular-nums", dow(d) >= 5 && "bg-slate-50", x.special.length && "bg-amber-100 font-medium", !x.need && "text-slate-300")}>
                        {x.special.length ? x.special.map(range).join("+") + (x.normal ? `+${range(x.normal)}` : "") : x.normal ? range(x.normal) : "·"}
                      </td>
                    );
                  })}
                </tr>,
              ];
            })}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row" className="sticky left-0 z-10 bg-white px-3 py-1 text-left text-xs font-semibold">Shifts to fill</th>
              {total.map((t, i) => <td key={i} className="border-l border-line px-1 py-1 text-center text-xs font-semibold tabular-nums">{t}</td>)}
            </tr>
            <tr>
              <th scope="row" className="sticky left-0 z-10 bg-white px-3 py-1 text-left text-xs font-normal text-muted">People not on leave</th>
              {present.map((p, i) => <td key={i} className={cn("border-l border-line px-1 py-1 text-center text-xs tabular-nums", p < total[i] ? "bg-red-100 font-semibold text-red-800" : "text-muted")}>{p}</td>)}
            </tr>
          </tfoot>
        </table>
      </Card>
      <p className="mt-2 text-xs text-muted">
        {total.reduce((a, b) => a + b, 0)} shifts to fill in all. Contracts allow {(c.config.residents as Any[]).filter((r) => r.hours_max == null).reduce((a, r) => a + r.shifts_min, 0)}–{(c.config.residents as Any[]).filter((r) => r.hours_max == null).reduce((a, r) => a + r.shifts_max, 0)} shifts
        {(c.config.residents as Any[]).some((r) => r.hours_max != null) && <>, plus {(c.config.residents as Any[]).filter((r) => r.hours_max != null).reduce((a, r) => a + r.hours_min, 0)}–{(c.config.residents as Any[]).filter((r) => r.hours_max != null).reduce((a, r) => a + r.hours_max, 0)} hours for roles counted in hours</>}.
        A day turns red when it needs more people than are present and not on leave.
      </p>
    </>
  );
}

// ───────────────────────────── Requests & vacations, per participant ─────────────────────────────
async function Requests({ c, id, programId }: { c: C; id: string; programId: string }) {
  const iv = c.interval;
  const [off, people] = await Promise.all([
    // requests off and vacation by their dates (any that touch this interval); presets and required time off by interval
    db.timeOff.findMany({ where: { programId, OR: [{ intervalId: id }, { kind: { in: ["VACATION", "REQUEST_OFF"] }, startDate: { lte: iv.endDate }, endDate: { gte: iv.startDate } }] }, orderBy: { startDate: "asc" } }),
    peopleWithRoles(programId, iv.startDate, iv.endDate).then((ps) => { const ids = new Set((c.config.residents as Any[]).map((r) => r.id));
      return ps.filter((p) => ids.has(p.id)).sort((a, b) => a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName)); }),
  ]);
  const back = `/intervals/${id}?tab=requests`;
  const pending = off.filter((t) => t.status === "PENDING").length;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-3 text-sm">
        <span className="text-muted">Requests off and vacation on any day of this interval.</span>
        {pending > 0 && <Badge tone="amber">{pending} waiting for a decision</Badge>}
        <span className="ml-auto flex gap-2">
          <Link href="/requests/new" className={buttonVariants({ variant: "outline", size: "sm" })}>New request off</Link>
          <Link href="/vacation/new" className={buttonVariants({ variant: "outline", size: "sm" })}>New vacation</Link>
        </span>
      </div>
      <Card className="overflow-x-auto">
        <table className="rtable w-full" data-testid="requests-table">
          <thead className="border-b border-line bg-surface"><tr>{["Participant", "Vacation", "Requests off"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {people.map((p) => {
              const mine = off.filter((t) => t.participantId === p.id);
              const vac = mine.filter((t) => t.kind === "VACATION");
              const req = mine.filter((t) => t.kind !== "VACATION" && t.kind !== "REQUIRED_OFF");
              const must = mine.filter((t) => t.kind === "REQUIRED_OFF");
              return (
                <tr key={p.id}>
                  <td className={td}><span className="font-medium">{person(p)}</span><div className="text-xs text-muted">{p.role.name}</div>
                    {must.length > 0 && <Link href={`/assignments/${p.id}?interval=${id}#time-off`} className="text-xs text-brand hover:underline">Required time off: {must.map((t) => offWhen(t)).join("; ")}</Link>}</td>
                  <td className={td}>
                    {vac.length ? vac.map((t) => (
                      <div key={t.id} className="flex items-center gap-1.5">
                        <Link href={`/vacation/${t.id}`} className="text-brand hover:underline">{fmtRange(t.startDate, t.endDate)}</Link>
                        {t.status !== "APPROVED" && <Badge tone={statusTone[t.status]}>{title(t.status)}</Badge>}
                      </div>
                    )) : <span className="text-muted">—</span>}
                  </td>
                  <td className={td}>
                    {req.length ? req.map((t) => (
                      <div key={t.id} className="mb-1 flex flex-wrap items-center gap-1.5">
                        <Link href={`/requests/${t.id}`} className="text-brand hover:underline">{t.kind === "REQUEST_OFF" ? fmtRange(t.startDate, t.endDate) : `${title(t.kind)} (${fmtShort(t.startDate)})`}</Link>
                        {t.mandatory ? <Badge tone="red">Mandatory</Badge> : <Badge tone={t.priority === "HIGH" ? "amber" : "gray"}>{title(t.priority ?? "")}</Badge>}
                        <Badge tone={statusTone[t.status]}>{title(t.status)}</Badge>
                        <RequestStatusButtons id={t.id} status={t.status} returnTo={back} />
                        {t.reason && <span className="text-xs text-muted">{t.reason}</span>}
                      </div>
                    )) : <span className="text-muted">—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}

// ───────────────────────────── Adjustments and the contracts they produce ─────────────────────────────
async function Adjustments({ c, id }: { c: C; id: string }) {
  const adj = await db.shiftAdjustment.findMany({ where: { intervalId: id }, include: { participant: true }, orderBy: { createdAt: "asc" } });
  const asg = await db.assignment.findMany({ where: { programId: c.interval.programId }, include: { role: true, institutions: { include: { institution: true } } } });
  return (
    <>
      <div className="mb-3 flex items-center gap-3 text-sm">
        <span className="text-muted">Each participant&apos;s number of shifts (or hours, for a role counted in hours) for this interval: their role&apos;s number, plus or minus any adjustments. An adjustment in the other unit is converted at the average length of the shifts they can work.</span>
        <span className="ml-auto text-xs text-muted">Adjustments are made on each participant&apos;s page under Assignments.</span>
      </div>
      <Card className="overflow-x-auto">
        <table className="rtable w-full" data-testid="adjustments-table">
          <thead className="border-b border-line bg-surface"><tr>{["Participant", "Assignment", "Adjustments", "This interval"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {(c.config.residents as Any[]).map((r) => {
              const mine = adj.filter((x) => x.participantId === r.id);
              const a = asg.filter((x) => x.participantId === r.id && overlaps(x.startDate, x.endDate, c.interval.startDate, c.interval.endDate));
              return (
                <tr key={r.id}>
                  <td className={td}><span className="font-medium">{r.name}</span></td>
                  <td className={td}>{a.map((x) => (
                    <div key={x.id}><Link href={`/assignments/${r.id}?interval=${id}`} className="text-brand hover:underline">{fmtRange(x.startDate, x.endDate)}</Link>
                      <span className="text-muted"> · {x.role.contractUnit === "HOURS" ? `${x.role.name} (counted in hours)` : x.minShifts == null ? `${x.role.name} (counted in shifts)` : x.minShifts === x.maxShifts ? `${x.minShifts} shifts` : `${x.minShifts}–${x.maxShifts} shifts`} · {x.institutions.map((i) => i.institution.shortCode).join(", ")}</span></div>
                  ))}</td>
                  <td className={td}>{mine.length ? mine.map((x) => (
                    <div key={x.id}><Link href={`/assignments/${x.participantId}?interval=${id}#adjustments`} className="text-brand hover:underline">{adjText(x)}</Link> <span className="text-muted">{x.reason}</span></div>
                  )) : <span className="text-muted">—</span>}</td>
                  <td className={cn(td, "font-medium tabular-nums")}>{contractText(contractOf(r)!)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Card>
    </>
  );
}

// ───────────────────────────── Compiled rules: the one uniform list the engine sees ─────────────────────────────
function Rules({ c, id, engine, enforced }: { c: C; id: string; engine?: string; enforced: number }) {
  const groups = ["enforced", "stored only", "needs review", "not included"];
  const kind = (r: Compiled) => (r.engine.startsWith("not included") ? "not included" : r.engine);
  const rows = c.compiledRules.filter((r) => !engine || kind(r) === engine);
  return (
    <>
      {c.warnings.length > 0 && (
        <Notice tone="amber">
          <div className="font-medium">Before running the engine</div>
          <ul className="mt-1 list-disc pl-5">{c.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
        </Notice>
      )}
      <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-muted">Read-only. Every rule, contract, vacation, request and academic series that applies to this interval, as one list. {enforced} of {c.compiledRules.length} are enforced by the engine.</span>
        <span className="ml-auto flex flex-wrap items-center gap-1.5">
          <Link href={`/intervals/${id}?tab=rules`} className={cn("rounded px-2 py-0.5 text-xs", !engine ? "bg-brand text-white" : "border border-line bg-white")}>All</Link>
          {groups.map((g) => (
            <Link key={g} href={`/intervals/${id}?tab=rules&engine=${encodeURIComponent(g)}`} className={cn("rounded px-2 py-0.5 text-xs", engine === g ? "bg-brand text-white" : "border border-line bg-white")}>
              {title(g)} ({c.compiledRules.filter((r) => kind(r) === g).length})
            </Link>
          ))}
          <a href={`/intervals/${id}/engine-input`} className={buttonVariants({ variant: "outline", size: "sm" })}>Download engine input</a>
        </span>
      </div>
      <Card className="overflow-x-auto">
        <table className="rtable w-full" data-testid="compiled-rules">
          <thead className="border-b border-line bg-surface"><tr>{["From", "Applies to", "Rule", "Level", "Dates", "Engine"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {rows.map((r, i) => (
              <tr key={r.origin + r.id + i}>
                <td className={cn(td, "whitespace-nowrap")}>{r.origin}{r.source === "AI_ASSISTED" && <Badge tone="blue" className="ml-1">AI-assisted</Badge>}{r.source === "SYSTEM" && <Badge className="ml-1">System</Badge>}</td>
                <td className={td}>{r.appliesTo}</td>
                <td className={td}>{r.text}{r.note && <div className="text-xs text-muted">{r.note}</div>}</td>
                <td className={cn(td, "whitespace-nowrap")}>
                  {r.level === "HARD" ? <Badge tone="red">Hard</Badge> : r.level === "SOFT" ? <Badge tone="blue">Soft</Badge> : "—"}
                  {r.level === "SOFT" && <span className="ml-1 text-xs text-muted">priority {r.priority ?? "—"} · weight {r.weight ?? "—"}</span>}
                </td>
                <td className={cn(td, "whitespace-nowrap text-xs text-muted")}>{r.from || r.to ? `${r.from ?? "…"} to ${r.to ?? "…"}` : "Always"}</td>
                <td className={td}><Badge tone={engineTone[r.engine] ?? "amber"}>{title(r.engine)}</Badge></td>
              </tr>
            ))}
            {!rows.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-sm text-muted">Nothing in this group.</td></tr>}
          </tbody>
        </table>
      </Card>
    </>
  );
}

// ───────────────────────────── Schedule: generate, follow the run, list the results ─────────────────────────────
async function ScheduleTab({ c, id, enforced, openPrior }: { c: C; id: string; enforced: number; openPrior: boolean }) {
  const iv = c.interval, here = `/intervals/${id}`;
  const [program, schedules, openRows] = await Promise.all([
    db.program.findUniqueOrThrow({ where: { id: iv.programId } }),
    db.schedule.findMany({ where: { intervalId: id }, include: { createdBy: true, _count: { select: { shifts: true } } }, orderBy: { createdAt: "desc" } }),
    db.scheduledShift.groupBy({ by: ["scheduleId", "participantId"], where: { schedule: { intervalId: id }, backup: false }, _count: true }),
  ]);
  const open = new Map<string, number>(), clinical = new Map<string, number>();       // backup (on-call) rows are not shifts
  for (const r of openRows) {
    clinical.set(r.scheduleId, (clinical.get(r.scheduleId) ?? 0) + r._count);
    if (!r.participantId) open.set(r.scheduleId, r._count);
  }
  const active = schedules.find((x) => x.runStatus === "RUNNING" || x.runStatus === "QUEUED");
  const need = shiftsToFill(c.config, iv.startDate), people = (c.config.residents as Any[]).length;
  const prevPublished = await db.schedule.findFirst({ where: { status: "PUBLISHED", interval: { programId: iv.programId, endDate: { lt: iv.startDate } } }, select: { id: true } });
  const tz = program.timezone;
  const og = active ? null : await otherGroupShifts(id);
  return (
    <>
      {active ? (
        <Card className="mb-5 p-4" data-testid="run-card">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold">Generating {active.label}</h2>
            <div className="flex flex-wrap gap-2">
              {active.runStatus === "RUNNING" && !runProgress(active).stopping && (
                <form action={stopScheduleEarly.bind(null, active.id)}><Button size="sm" data-testid="stop-early" title="Finish now with the best schedule found so far, saved as a draft">Stop early and keep the best so far</Button></form>
              )}
              <form action={cancelSchedule.bind(null, active.id)}><Button variant="outline" size="sm" title="Stop and save nothing">Cancel run</Button></form>
            </div>
          </div>
          <RunProgress statusUrl={`${here}/schedules/${active.id}/status`} reviewUrl={`${here}/schedules/${active.id}`} initial={runProgress(active)} />
        </Card>
      ) : (
        <Card className="mb-5 p-4" id="generate" data-testid="generate-card">
          <h2 className="text-base font-semibold">Generate a schedule</h2>
          <p className="mt-1 max-w-3xl text-sm text-muted">
            The engine fills {need} shifts over {c.config.n_days} days for {people} participant{people === 1 ? "" : "s"}, using the {enforced} entries marked
            {" "}<Link href={`${here}?tab=rules&engine=enforced`} className="text-brand hover:underline">enforced</Link> under Compiled rules. The result is a draft:
            nothing is shown to participants until you review it and publish.
          </p>
          {c.warnings.length > 0 && (
            <div className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="generate-warnings">
              <p className="font-medium">Before you run</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">{c.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul>
            </div>
          )}
          {!need || !people ? (
            <Notice tone="red">{!people ? "Nobody is assigned to this interval yet. Add assignments first." : "There are no shifts to fill. Add shifts first."}</Notice>
          ) : (
            <form action={generateSchedule.bind(null, id)} className="mt-4 flex flex-wrap items-end gap-3">
              <label className="text-sm">
                <span className="mb-1 block font-medium">Time to spend</span>
                <Select name="budget" defaultValue="standard" className="w-full sm:w-64">
                  {Object.entries(BUDGETS).map(([k, b]) => <option key={k} value={k}>{b.label} ({b.hint})</option>)}
                </Select>
              </label>
              {og && og.external.length > 0 && <OtherGroupsChoice og={og} people={people} />}
              <Button>Generate schedule</Button>
              <p className="basis-full text-xs text-muted">Every hard rule holds whichever you choose. More time improves the lower-priority goals, such as days off kept together and requests off.</p>
              {og && (og.drafts.length > 0 || og.otherZone.length > 0) && (
                <p className="basis-full text-xs text-muted" data-testid="other-groups-notes">
                  {og.drafts.length > 0 && <>{og.drafts.join(", ")} {og.drafts.length === 1 ? "has" : "have"} a draft for these dates with some of these people that is not published yet, so it cannot be accounted for. </>}
                  {og.otherZone.length > 0 && <>{og.otherZone.join(", ")} {og.otherZone.length === 1 ? "is" : "are"} in another time zone, so {og.otherZone.length === 1 ? "its" : "their"} shifts are not looked at.</>}
                </p>
              )}
            </form>
          )}
        </Card>
      )}

      {!prevPublished && <PriorShifts c={c} id={id} open={openPrior} />}

      {schedules.some((x) => x.runStatus === "DONE") && (
        <details className="mb-5 rounded-lg border border-line bg-white px-4 py-3 text-sm" id="upload" data-testid="upload-schedule">
          <summary className="cursor-pointer font-medium text-brand">Upload a schedule edited in Excel</summary>
          <form action={uploadScheduleFor.bind(null, id)} className="mt-2 space-y-2">
            <p className="max-w-3xl text-xs text-muted">
              A schedule downloaded here (Excel or CSV) and changed in Excel. It is compared with the schedule it was downloaded from, every hard rule
              is checked again, and it is saved as a new draft listing every change, ready to review and publish.
            </p>
            <label className="block text-xs">
              <span className="mb-1 block font-medium">Downloaded from</span>
              <Select name="base" defaultValue="" className="w-full sm:w-80">
                <option value="">Work it out from the file</option>
                {schedules.filter((x) => x.runStatus === "DONE").map((x) => <option key={x.id} value={x.id}>{x.label ?? "Schedule"}{x.status === "PUBLISHED" ? " (published)" : ""}</option>)}
              </Select>
            </label>
            <input type="file" name="file" required accept=".xlsx,.xlsm,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" aria-label="Edited schedule file" className="block text-xs" />
            <Button size="sm" variant="outline">Upload and check</Button>
          </form>
        </details>
      )}

      <h2 className="mb-2 text-base font-semibold">Schedules for this interval</h2>
      <Card className="overflow-x-auto">
        <table className="rtable w-full" data-testid="schedules-table">
          <thead className="border-b border-line bg-surface"><tr>{["Schedule", "Made", "Status", "Shifts", "Rule check", ""].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
          <tbody className="divide-y divide-line">
            {schedules.map((x) => {
              const st = standing(x), rep = x.report as Any, done = x.runStatus === "DONE";
              const o = open.get(x.id) ?? 0, v = rep?.validator?.hard_violations?.length;
              return (
                <tr key={x.id}>
                  <td className={td}>
                    {done ? <Link href={`${here}/schedules/${x.id}`} className="font-medium text-brand hover:underline">{x.label ?? "Schedule"}</Link> : <span className="font-medium">{x.label ?? "Schedule"}</span>}
                    <div className="text-xs text-muted">{x.source === "SOLVER" ? "Generated by the engine" : x.source === "IMPORT" ? "Imported" : "Entered by hand"}</div>
                  </td>
                  <td className={td}>{fmtWhen(x.createdAt, tz)}<div className="text-xs text-muted">{x.createdBy?.name ?? ""}{done && rep?.engine?.seconds ? ` · took ${fmtDuration(rep.engine.seconds)}${rep.engine.stopped_early ? " (stopped early)" : ""}` : ""}</div></td>
                  <td className={td}><Badge tone={st.tone}>{st.text}</Badge>{x.error && <div className="mt-1 max-w-md text-xs text-red-700">{x.error}</div>}</td>
                  <td className={td}>{done ? <>{(clinical.get(x.id) ?? 0) - o} of {clinical.get(x.id) ?? 0} filled{o > 0 && <Badge tone="red" className="ml-2">{o} open</Badge>}</> : "–"}</td>
                  <td className={td}>{!done || v === undefined ? "–" : v === 0 ? <span className="text-emerald-700">No hard rule broken</span> : <Badge tone="red">{v} broken</Badge>}</td>
                  <td className={cn(td, "whitespace-nowrap text-right")}>
                    <span className="inline-flex items-center gap-2">
                      {done && <Link href={`${here}/schedules/${x.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>Review</Link>}
                      {x.status !== "PUBLISHED" && x.runStatus !== "RUNNING" && x.runStatus !== "QUEUED" &&
                        <form action={discardSchedule.bind(null, x.id)}><button className="text-xs text-red-700 hover:underline">Discard</button></form>}
                    </span>
                  </td>
                </tr>
              );
            })}
            {!schedules.length && <tr><td colSpan={6} className="px-3 py-6 text-center text-sm text-muted">No schedule yet. Generate one above.</td></tr>}
          </tbody>
        </table>
      </Card>
    </>
  );
}

// ───────────────────────────── How the previous interval ended (when it is not published here) ─────────────────────────────
async function PriorShifts({ c, id, open }: { c: C; id: string; open: boolean }) {
  const iv = c.interval, from = addDays(iv.startDate, -7), to = addDays(iv.startDate, -1);
  const [rows, people, shifts, cats] = await Promise.all([
    db.priorShift.findMany({ where: { intervalId: id }, include: { participant: true }, orderBy: [{ date: "asc" }, { startMinute: "asc" }] }),
    db.participant.findMany({ where: { programId: iv.programId, archivedAt: null }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }] }),
    db.shift.findMany({ where: { programId: iv.programId, archivedAt: null, isBackup: false }, include: { institution: true }, orderBy: [{ institutionId: "asc" }, { startMinute: "asc" }] }),
    db.shiftCategory.findMany({ where: { programId: iv.programId }, orderBy: { sortOrder: "asc" } }),
  ]);
  const sel = "h-9 rounded-md border border-line bg-white px-2 text-sm";
  return (
    <details className="group mb-5 rounded-lg border border-line bg-white p-4" id="prior" data-testid="prior-card" open={open || undefined}>
      <summary className="flex cursor-pointer list-none items-center gap-2 [&::-webkit-details-marker]:hidden">
        <span aria-hidden className="text-muted transition-transform group-open:rotate-90">▸</span>
        <h2 className="text-base font-semibold">How the previous interval ended</h2>
        <span className="text-sm text-muted" data-testid="prior-summary">· {rows.length ? `${rows.length} shift${rows.length === 1 ? "" : "s"} entered for the 7 days before ${fmtShort(iv.startDate)}` : `nothing entered for the 7 days before ${fmtShort(iv.startDate)}`}</span>
      </summary>
      <p className="mt-2 max-w-3xl text-sm text-muted">
        No schedule for the interval before {iv.name} is published here, so the engine does not know who worked what in the 7 days before {fmtShort(iv.startDate)}.
        Enter those shifts so rest after a night and the weekly hours limit carry across the boundary. Anything not entered is treated as a day off.
      </p>
      {rows.length > 0 && (
        <table className="mt-3 w-full" data-testid="prior-list"><tbody className="divide-y divide-line">
          {rows.map((r) => (
            <tr key={r.id}><td className={td}>{r.participant.lastName}, {r.participant.firstName}</td><td className={td}>{fmtDate(r.date)}</td>
              <td className={td}>{r.name}</td><td className={td}>{shiftTimes(r.startMinute, r.durationMinutes)}</td>
              <td className={cn(td, "text-right")}><form action={deletePriorShift.bind(null, id, r.id)}><button className="text-xs text-red-700 hover:underline">Remove</button></form></td></tr>
          ))}
        </tbody></table>
      )}
      <form action={addPriorShift.bind(null, id)} className="mt-3 flex flex-wrap items-end gap-2" data-testid="prior-add">
        <label className="text-sm"><span className="mb-1 block font-medium">Who</span><select name="participantId" required className={sel}><option value="">Choose…</option>{people.map((p) => <option key={p.id} value={p.id}>{p.lastName}, {p.firstName}</option>)}</select></label>
        <label className="text-sm"><span className="mb-1 block font-medium">Date</span><input type="date" name="date" required min={ymd(from)} max={ymd(to)} className={sel} /></label>
        <label className="text-sm"><span className="mb-1 block font-medium">Shift</span><select name="shiftId" className={sel}><option value="">Other (enter below)</option>{shifts.map((x) => <option key={x.id} value={x.id}>{x.institution.shortCode} · {x.name} · {shiftTimes(x.startMinute, x.durationMinutes)}</option>)}</select></label>
        <label className="text-sm"><span className="mb-1 block font-medium">or start</span><input type="time" name="start" className={sel} /></label>
        <label className="text-sm"><span className="mb-1 block font-medium">hours</span><input type="number" name="hours" min={0.5} max={48} step={0.5} className={cn(sel, "w-20")} /></label>
        <label className="text-sm"><span className="mb-1 block font-medium">category</span><select name="categoryId" className={sel}><option value="">–</option>{cats.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
        <Button size="sm" variant="outline">Add</Button>
      </form>
      <details className="mt-3 text-sm" data-testid="prior-upload">
        <summary className="cursor-pointer text-brand">Upload the previous schedule (Excel)</summary>
        <form action={uploadPriorShifts.bind(null, id)} className="mt-2 space-y-2">
          <p className="text-xs text-muted">
            An Excel workbook (.xlsx) or .csv of the previous schedule. The shifts dated {fmtShort(from)} to {fmtShort(to)} are added; other dates are left out.
            It can be laid out as one row per person with a column per date (shift names or codes in the cells), one row per shift with
            who worked it each day, or a list with a name, date and shift on each row. A schedule downloaded from Cadence with
            &ldquo;Download Excel&rdquo; works as it is. Names and shifts must match the ones here; anything that doesn&apos;t is listed afterwards so you can add it by hand.
          </p>
          <input type="file" name="file" required accept=".xlsx,.xlsm,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" aria-label="Previous schedule file" className="block text-xs" />
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="replace" /> Replace the shifts already entered here</label>
          <Button size="sm" variant="outline">Upload and add</Button>
        </form>
      </details>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-brand">Paste from a spreadsheet</summary>
        <form action={pastePriorShifts.bind(null, id)} className="mt-2 space-y-2">
          <p className="text-xs text-muted">One shift per line: name, date (YYYY-MM-DD), shift name. Columns copied from a spreadsheet work too. Example: <code>Adams, {ymd(to)}, Night T</code></p>
          <textarea name="pasted" rows={5} className="w-full rounded-md border border-line p-2 font-mono text-xs" aria-label="Pasted shifts" />
          <Button size="sm" variant="outline">Add these</Button>
        </form>
      </details>
      {rows.length > 0 && <form action={clearPriorShifts.bind(null, id)} className="mt-3"><button className="text-xs text-red-700 hover:underline">Remove all entered shifts</button></form>}
    </details>
  );
}

/** Someone in this interval already has published shifts in another group for these dates: ask whether to account for them. */
function OtherGroupsChoice({ og, people }: { og: OtherGroups; people: number }) {
  const names = og.groups.map((g) => g.name);
  const one = names.length === 1;
  const list = (n: number) => og.people.slice(0, n).map((p) => `${p.name} (${p.groups.map((g) => one ? `${g.shifts} shift${g.shifts === 1 ? "" : "s"}` : `${g.shifts} in ${g.name}`).join(", ")})`).join("; ");
  return (
    <fieldset className="basis-full rounded-md border border-amber-300 bg-amber-50 px-3 py-3 text-sm text-amber-950" data-testid="other-groups">
      <legend className="px-1 font-medium">{og.people.length === 1 ? "Someone here also works" : `${og.people.length} people here also work`} in {names.join(" and ")}</legend>
      <p>
        {og.people.length} of the {people} people in this interval already {og.people.length === 1 ? "has" : "have"} {og.external.length} published
        shift{og.external.length === 1 ? "" : "s"} in {names.join(" and ")} during these dates or the week before: {list(6)}{og.people.length > 6 ? `; and ${og.people.length - 6} more` : ""}.
      </p>
      {og.people.length > 6 && <details className="mt-1"><summary className="cursor-pointer text-xs underline">Everyone</summary><p className="mt-1 text-xs">{list(og.people.length)}</p></details>}
      <p className="mt-2 font-medium">Should this schedule account for those shifts?</p>
      <label className="mt-1 flex items-start gap-2">
        <input type="radio" name="others" value="include" required className="mt-1" data-testid="others-include" />
        <span><b>Yes, account for them.</b> Nobody is put on a day they work there, or too close to those shifts to rest, and those shifts
          count toward days worked in a row, hours in 7 days and a day off in 7. They do not count as shifts in this group.</span>
      </label>
      <label className="mt-1 flex items-start gap-2">
        <input type="radio" name="others" value="ignore" className="mt-1" data-testid="others-ignore" />
        <span><b>No, ignore them.</b> Schedule as if those shifts were not there.</span>
      </label>
    </fieldset>
  );
}
