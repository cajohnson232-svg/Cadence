// A group administrator looks for swaps for anyone's published shift or backup day, and makes one (for a request
// waiting on the Swaps page when opened from it: making one then settles that request).
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/ui/misc";
import { SwapFinder } from "@/components/swap-finder";

export default async function FindSwap({ params, searchParams }: { params: Promise<{ rowId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireAdmin();
  const { rowId } = await params;
  const sp = await searchParams;
  const req = sp.request ? await db.swapRequest.findFirst({ where: { id: sp.request, programId: s.programId, status: "REQUESTED" }, select: { id: true } }) : null;
  const names = Object.fromEntries((await db.participant.findMany({ where: { programId: s.programId } })).map((p) => [p.id, `${p.lastName}, ${p.firstName}`]));
  return (
    <div className="max-w-4xl">
      <Link href="/swaps" className="text-sm text-brand hover:underline">← Swaps</Link>
      <PageHeader title="Find a swap" description="Ways to take this person off this shift, best first: fewest hard rules broken, then fewest soft goals made worse. Each lists the rules it breaks. Making one changes the published schedule at once; the people's pages and calendar links show it." />
      <SwapFinder rowIds={[rowId]} mode="admin" names={names} done="/swaps" requestId={req?.id} />
    </div>
  );
}
