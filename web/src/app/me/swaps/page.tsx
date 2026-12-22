// A participant's Shift swaps tab: swaps others have asked of them (accept or decline, with a calendar of what changes),
// the swaps they have sent, and choosing shifts or days to be off to find swaps for them.
import Link from "@/components/glink";
import { requireSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { ResidentShell } from "@/components/resident-shell";
import { SwapAnswer, SwapPlanner } from "@/components/swap-planner";
import { loadSwapRequests, SwapRequestCard } from "@/components/swap-request-card";
import { SwapRequestActions } from "@/components/swap-request-actions";
import { Notice } from "@/components/ui/misc";
import { addDays, fmtRange } from "@/lib/util";

export default async function MySwaps({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireSession();
  const sp = await searchParams;
  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  const shell = (body: React.ReactNode) => <ResidentShell s={s} sp={sp}>{body}</ResidentShell>;
  const me = s.participantId ? await db.participant.findUnique({ where: { id: s.participantId } }) : null;
  if (!me) return shell(<Notice tone="amber">This sign-in is not linked to a participant, so there are no shifts to swap.</Notice>);

  const names = Object.fromEntries((await db.participant.findMany({ where: { programId: s.programId } })).map((p) => [p.id, `${p.firstName} ${p.lastName}`]));
  const since = addDays(today, -45);
  const [asked, sent] = await Promise.all([
    loadSwapRequests({ programId: s.programId, parties: { some: { participantId: me.id } }, OR: [{ status: "REQUESTED" }, { decidedAt: { gte: since } }] }, { take: 30 }),
    loadSwapRequests({ programId: s.programId, participantId: me.id, OR: [{ status: "REQUESTED" }, { createdAt: { gte: since } }] }, { take: 30 }),
  ]);
  const myTurn = asked.filter((r) => r.status === "REQUESTED" && r.parties.some((p) => p.participantId === me.id && p.decision === "PENDING"));
  const restAsked = asked.filter((r) => !myTurn.includes(r));

  // the published schedules this person has shifts coming up on
  const schedules = await db.schedule.findMany({ where: { status: "PUBLISHED", interval: { programId: s.programId, endDate: { gte: today } }, shifts: { some: { participantId: me.id, endsAt: { gte: today } } } },
    include: { interval: true }, orderBy: { interval: { startDate: "asc" } } });
  const pickRow = sp.pick ? await db.scheduledShift.findFirst({ where: { id: sp.pick, participantId: me.id } }) : null;
  const sch = schedules.find((x) => x.id === (pickRow?.scheduleId ?? sp.schedule)) ?? schedules[0];
  let planner: React.ReactNode = <p className="text-sm text-muted">You have no shifts coming up on a published schedule.</p>;
  if (sch) {
    const start = sch.interval.startDate;
    const n = Math.round((sch.interval.endDate.getTime() - start.getTime()) / 86400000);
    const rows = await db.scheduledShift.findMany({ where: { scheduleId: sch.id, participantId: me.id }, orderBy: { startsAt: "asc" } });
    const min = (d: Date) => Math.round((d.getTime() - start.getTime()) / 60000);
    const mine = rows.map((r) => ({ key: r.id, day: Math.round((r.dutyDate.getTime() - start.getTime()) / 86400000), name: r.name, start: min(r.startsAt), end: min(r.endsAt), backup: r.backup }));
    const fromDay = Math.max(0, Math.round((today.getTime() - start.getTime()) / 86400000));
    planner = <SwapPlanner key={sch.id + (pickRow?.id ?? "")} start={start.toISOString()} mine={mine} fromDay={fromDay} lastDay={n} names={names} you={me.id} pick={pickRow?.id} />;
  }

  return shell(
    <>
      <h1 className="text-xl font-semibold tracking-tight">Shift swaps</h1>
      <p className="mt-1 text-sm text-muted">A swap is made on the published schedule as soon as everyone in it and a group administrator have accepted it.</p>

      <section className="mt-6" data-testid="swaps-for-you">
        <h2 className="text-base font-semibold">Asked of you ({myTurn.length})</h2>
        {!myTurn.length && <p className="mt-1 text-sm text-muted">Nobody is waiting on you.</p>}
        <div className="mt-2 space-y-3">
          {myTurn.map((r) => <SwapRequestCard key={r.id} r={r} names={names} you={me.id}><SwapAnswer id={r.id} /></SwapRequestCard>)}
        </div>
      </section>

      <section className="mt-8" data-testid="swap-planner-section">
        <h2 className="text-base font-semibold">Ask for a swap</h2>
        {schedules.length > 1 && (
          <div className="mt-1 flex flex-wrap gap-3 text-sm">
            {schedules.map((x) => x.id === sch?.id
              ? <span key={x.id} className="font-medium">{x.interval.name} ({fmtRange(x.interval.startDate, x.interval.endDate)})</span>
              : <Link key={x.id} href={`/me/swaps?schedule=${x.id}`} className="text-brand hover:underline">{x.interval.name}</Link>)}
          </div>
        )}
        <div className="mt-2">{planner}</div>
      </section>

      <section className="mt-8" data-testid="swaps-sent">
        <h2 className="text-base font-semibold">Your requests</h2>
        {!sent.length && <p className="mt-1 text-sm text-muted">None in the last 45 days.</p>}
        <div className="mt-2 space-y-3">
          {sent.map((r) => (
            <SwapRequestCard key={r.id} r={r} names={names} you={me.id}>
              {r.status === "REQUESTED" && <div className="mt-2"><SwapRequestActions id={r.id} canMake={false} mode="mine" /></div>}
            </SwapRequestCard>
          ))}
        </div>
      </section>

      {restAsked.length > 0 && (
        <section className="mt-8">
          <h2 className="text-base font-semibold">Other swaps that involve you</h2>
          <div className="mt-2 space-y-3">{restAsked.map((r) => <SwapRequestCard key={r.id} r={r} names={names} you={me.id} />)}</div>
        </section>
      )}
    </>,
  );
}
