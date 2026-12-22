// The resident's own page (a first version): what the schedule will be built from for them,
// their requests off, and their calendar feed.
import { currentRoleIds, roleOnDate } from "@/lib/roles";
import Link from "@/components/glink";
import { requireSession, siteOrigin } from "@/lib/auth";
import { db } from "@/lib/db";
import { academicSessions, attends, requestDays, sessionLabel } from "@/lib/domain";
import { resetCalendarLink, submitMyRequest, withdrawMyRequest } from "@/app/actions";
import { postShift, unpostShift } from "@/app/posted-actions";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Badge, Card, Notice, td, th, type Tone } from "@/components/ui/misc";
import { addDays, fmtDate, fmtRange, overlaps, shiftTimes, ymd } from "@/lib/util";
import { ResidentShell } from "@/components/resident-shell";

const tone: Record<string, Tone> = { APPROVED: "green", PENDING: "amber", DENIED: "red" };
const title = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");

export default async function Me({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireSession();
  const sp = await searchParams;
  const origin = await siteOrigin();
  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  const me = s.participantId ? await db.participant.findUnique({ where: { id: s.participantId }, include: { program: true } }) : null;
  const shell = (body: React.ReactNode) => <ResidentShell s={s} sp={sp}>{body}</ResidentShell>;
  if (!me) return shell(<Notice tone="amber">This sign-in is not linked to a participant, so there is no personal schedule to show.</Notice>);

  const [assignments, timeOff, intervals, upcoming] = await Promise.all([
    db.assignment.findMany({ where: { participantId: me.id, endDate: { gte: addDays(today, -31) } }, include: { role: true, institutions: { include: { institution: true } }, shifts: { include: { shift: true } } }, orderBy: { startDate: "asc" } }),
    db.timeOff.findMany({ where: { participantId: me.id, endDate: { gte: addDays(today, -31) } }, include: { interval: true }, orderBy: { startDate: "asc" } }),
    db.interval.findMany({ where: { programId: me.programId, endDate: { gte: today } }, orderBy: { startDate: "asc" } }),
    db.scheduledShift.findMany({ where: { participantId: me.id, schedule: { status: "PUBLISHED" }, endsAt: { gte: today } }, include: { institution: true }, orderBy: { startsAt: "asc" }, take: 40 }),
  ]);
  // swaps (all on the Shift swaps tab): how many wait on this person's answer, and how many of theirs are waiting
  const [waitingOnMe, myOpen] = await Promise.all([
    db.swapParty.count({ where: { participantId: me.id, decision: "PENDING", swapRequest: { status: "REQUESTED" } } }),
    db.swapRequest.count({ where: { participantId: me.id, status: "REQUESTED" } }),
  ]);
  // their role is set per interval: the one covering today (or the nearest assignment)
  const myRole = assignments.find((a) => a.roleId === currentRoleIds(assignments).get(me.id))?.role;
  const mineIv = intervals.filter((i) => assignments.some((a) => overlaps(a.startDate, a.endDate, i.startDate, i.endDate)));
  const open = mineIv.filter((i) => i.requestsOpen && i.status === "DRAFT" && (!i.requestDeadline || new Date() <= i.requestDeadline));
  const sessions = mineIv.length ? (await academicSessions(me.programId, mineIv[0].startDate, mineIv[mineIv.length - 1].endDate)).filter((x) => attends(x, me, roleOnDate(assignments, me.id, x.date)) && x.date >= today).slice(0, 8) : [];
  return shell(
    <>
      <h1 className="text-xl font-semibold tracking-tight">{me.firstName} {me.lastName}{myRole && <span className="text-base font-normal text-muted"> · {myRole.name}</span>}</h1>
      <p className="mt-1 text-sm text-muted">What your schedule is built from. You can submit requests off here; everything else is set by your group administrators.</p>

      <section className="mt-6">
        <h2 className="text-base font-semibold">Requests off</h2>
        {mineIv.map((iv) => {
          // requests off by their dates; first / last day presets by interval
          const mine = timeOff.filter((t) => t.kind !== "VACATION" && t.kind !== "REQUIRED_OFF"
            && (t.kind === "REQUEST_OFF" ? overlaps(t.startDate, t.endDate, iv.startDate, iv.endDate) : t.intervalId === iv.id));
          const isOpen = open.some((o) => o.id === iv.id);
          return (
            <Card key={iv.id} className="mt-2 overflow-hidden" data-testid={`requests-${iv.name}`}>
              <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface px-3 py-2 text-sm">
                <span className="font-medium">{iv.name}</span><span className="text-muted">{fmtRange(iv.startDate, iv.endDate)}</span>
                {isOpen ? <Badge tone="green">Open{iv.requestDeadline ? ` until ${fmtDate(iv.requestDeadline)}` : ""}</Badge> : <Badge>{iv.status !== "DRAFT" ? title(iv.status) : !iv.requestsOpen ? "Closed" : "Deadline passed"}</Badge>}
              </div>
              <table className="w-full">
                <tbody className="divide-y divide-line">
                  {mine.map((t) => (
                    <tr key={t.id}>
                      <td className={td}>{t.kind === "REQUEST_OFF" ? fmtRange(t.startDate, t.endDate) : `${title(t.kind)} (${fmtDate(t.startDate)})`}{requestDays(t) > 1 ? ` · ${requestDays(t)} days` : ""}</td>
                      <td className={td}>{t.mandatory ? <Badge tone="red">Mandatory</Badge> : <Badge tone={t.priority === "HIGH" ? "amber" : "gray"}>{title(t.priority ?? "")}</Badge>}</td>
                      <td className={td}><Badge tone={tone[t.status]}>{title(t.status)}</Badge></td>
                      <td className={td}>{t.reason}</td>
                      <td className={td}>{t.kind === "REQUEST_OFF" && iv.status === "DRAFT" && t.createdById === s.userId && <form action={withdrawMyRequest.bind(null, t.id)}><button className="text-xs text-red-700 hover:underline">Withdraw</button></form>}</td>
                    </tr>
                  ))}
                  {!mine.length && <tr><td className="px-3 py-3 text-sm text-muted">No requests for this interval.</td></tr>}
                </tbody>
              </table>
            </Card>
          );
        })}
        {!mineIv.length && <p className="mt-2 text-sm text-muted">You have no assignment in a current or upcoming interval.</p>}
        {open.length > 0 && (
          <Card className="mt-3 p-4">
            <form action={submitMyRequest} className="flex flex-wrap items-end gap-3">
              <div><Label htmlFor="startDate">First day</Label><Input id="startDate" name="startDate" type="date" min={ymd(open[0].startDate)} max={ymd(open[open.length - 1].endDate)} required /></div>
              <div><Label htmlFor="endDate">Last day (optional)</Label><Input id="endDate" name="endDate" type="date" min={ymd(open[0].startDate)} max={ymd(open[open.length - 1].endDate)} /></div>
              <div><Label htmlFor="priority">Priority</Label><Select id="priority" name="priority" defaultValue="MEDIUM" className="w-auto"><option value="HIGH">High</option><option value="MEDIUM">Medium</option><option value="LOW">Low</option></Select></div>
              <div className="min-w-48 flex-1"><Label htmlFor="reason">Reason (optional)</Label><Input id="reason" name="reason" /></div>
              <Button>Submit request</Button>
            </form>
            <p className="mt-2 text-xs text-muted">Pick days in an interval that is taking requests ({open.map((i) => i.name).join(", ")}). {me.program.requestsRequireApproval ? "Requests count once an administrator approves them." : "Requests count as soon as you submit them."}</p>
          </Card>
        )}
      </section>

      <div className="mt-6 grid gap-6 md:grid-cols-2">
        <section>
          <h2 className="text-base font-semibold">Assignments</h2>
          <Card className="mt-2 divide-y divide-line">
            {assignments.map((a) => (
              <div key={a.id} className="px-3 py-2 text-sm">
                <div className="font-medium">{fmtRange(a.startDate, a.endDate)}</div>
                <div className="text-muted">{a.role.name} · {(() => { const h = a.role.contractUnit === "HOURS"; const lo = h ? a.role.defaultMinHours : a.minShifts ?? a.role.defaultMinShifts, hi = h ? a.role.defaultMaxHours : a.maxShifts ?? a.role.defaultMaxShifts; return `${lo === hi ? lo : `${lo}–${hi}`} ${h ? "hours" : "shifts"}`; })()} · {a.institutions.map((i) => i.institution.name).join(", ")}{a.noNights ? " · no nights" : ""}</div>
              </div>
            ))}
            {!assignments.length && <div className="px-3 py-3 text-sm text-muted">None.</div>}
          </Card>
        </section>
        <section>
          <h2 className="text-base font-semibold">Vacation</h2>
          <Card className="mt-2 divide-y divide-line">
            {timeOff.filter((t) => t.kind === "VACATION").map((t) => (
              <div key={t.id} className="flex items-center gap-2 px-3 py-2 text-sm"><span>{fmtRange(t.startDate, t.endDate)}</span><Badge tone={tone[t.status]}>{title(t.status)}</Badge><span className="text-muted">{t.reason}</span></div>
            ))}
            {!timeOff.some((t) => t.kind === "VACATION") && <div className="px-3 py-3 text-sm text-muted">None on record.</div>}
          </Card>
          <h2 className="mt-5 text-base font-semibold">Academic time</h2>
          <Card className="mt-2 divide-y divide-line">
            {sessions.map((x, i) => <div key={i} className="px-3 py-2 text-sm">{sessionLabel(x)}</div>)}
            {!sessions.length && <div className="px-3 py-3 text-sm text-muted">Nothing coming up.</div>}
          </Card>
        </section>
      </div>

      <section className="mt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-base font-semibold">Published shifts</h2>
          <span className="flex flex-wrap gap-3 text-sm">
            {me.program.allowPostedShifts && <Link href="/me/calendar?posted=1" className="text-brand hover:underline" data-testid="see-posted">Shifts others have posted</Link>}
            <Link href={`/me/calendar?hl=${me.id}`} className="text-brand hover:underline" data-testid="see-calendar">See everyone's shifts on the calendar</Link>
          </span>
        </div>
        <Card className="mt-2 overflow-x-auto">
          <table className="rtable w-full">
            <thead className="border-b border-line bg-surface"><tr>{["Date", "Shift", "Time", "Where", ""].map((x) => <th key={x} className={th}>{x}</th>)}</tr></thead>
            <tbody className="divide-y divide-line">
              {upcoming.map((x) => (
                <tr key={x.id}><td className={td}>{fmtDate(new Date(ymd(x.startsAt) + "T00:00:00Z"))}</td><td className={td}>{x.name}{x.backup && <span className="ml-1 text-xs text-muted">(backup, on call)</span>}</td>
                  <td className={td}>{shiftTimes(x.startsAt.getUTCHours() * 60 + x.startsAt.getUTCMinutes(), Math.round((x.endsAt.getTime() - x.startsAt.getTime()) / 60000))}</td><td className={td}>{x.institution.name}</td>
                  <td className={td}>{x.dutyDate >= today && <span className="flex flex-wrap items-center gap-3">
                    <Link href={`/me/swaps?pick=${x.id}`} className="text-sm text-brand hover:underline" data-testid="find-swap">Find a swap</Link>
                    {me.program.allowPostedShifts && (x.postedAt
                      ? <form action={unpostShift.bind(null, x.id)} className="flex items-center gap-1 text-sm"><Badge tone="amber">Posted *</Badge><button className="text-brand hover:underline" data-testid="unpost-shift">Take down</button></form>
                      : <form action={postShift.bind(null, x.id)} className="text-sm"><button className="text-brand hover:underline" data-testid="post-shift" title="Tell the group you would trade this shift. It stays yours until a swap is made.">Post to the group</button></form>)}
                  </span>}</td></tr>
              ))}
              {!upcoming.length && <tr><td colSpan={5} className="px-3 py-4 text-sm text-muted">No published shifts coming up yet.</td></tr>}
            </tbody>
          </table>
        </Card>
        {(waitingOnMe > 0 || myOpen > 0) && (
          <div className="mt-4 rounded-md bg-sky-50 px-3 py-2 text-sm" data-testid="my-swaps">
            {waitingOnMe > 0 && <>{waitingOnMe} swap{waitingOnMe === 1 ? " is" : "s are"} waiting for your answer. </>}
            {myOpen > 0 && <>{myOpen} of your swap requests {myOpen === 1 ? "is" : "are"} waiting. </>}
            <Link href="/me/swaps" className="font-medium text-brand underline">Open Shift swaps</Link>
          </div>
        )}
        <p className="mt-2 text-sm text-muted">Add your schedule to Google, Apple or Outlook calendar by subscribing to this private link:{" "}
          <code className="break-all rounded bg-white px-1 py-0.5 text-xs" data-testid="feed-url">{origin}/api/calendar/{me.calendarToken}</code></p>
        <form action={resetCalendarLink} className="mt-1 text-xs text-muted">
          Shared it by mistake? <button className="text-brand hover:underline" data-testid="reset-feed">Make a new link</button> (the old one stops working; subscribe again with the new one).
        </form>
      </section>
    </>,
  );
}
