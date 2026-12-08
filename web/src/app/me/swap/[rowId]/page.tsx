// A resident looks for swaps for one of their published shifts or backup days.
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { SwapFinder } from "@/components/swap-finder";

export default async function MySwap({ params }: { params: Promise<{ rowId: string }> }) {
  const s = await requireSession();
  const { rowId } = await params;
  const row = await db.scheduledShift.findUnique({ where: { id: rowId }, include: { schedule: { include: { interval: true } } } });
  if (!row || row.schedule.interval.programId !== s.programId || (s.access === "RESIDENT" && row.participantId !== s.participantId)) redirect("/me");
  const names = Object.fromEntries((await db.participant.findMany({ where: { programId: s.programId } })).map((p) => [p.id, `${p.lastName}, ${p.firstName}`]));
  return (
    <div className="mx-auto max-w-3xl px-5 py-6">
      <Link href="/me" className="text-sm text-brand hover:underline">← Your page</Link>
      <h1 className="mt-2 text-xl font-semibold tracking-tight">Find a swap</h1>
      <p className="mb-4 mt-1 text-sm text-muted">Ways to be off this shift that keep every scheduling rule. Choose one and send it to your administrators; they make it on the
        schedule (talk to the people in it first). Or ask your administrators to find cover.</p>
      <SwapFinder rowId={rowId} mode="resident" names={names} you={row.participantId ?? undefined} done="/me" />
    </div>
  );
}
