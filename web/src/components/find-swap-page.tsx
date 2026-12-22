// A group administrator looks for swaps for one or more of someone's published shifts or backup days (several at once:
// packages covering all of them, each checked as a whole), and makes one. Opened from a request waiting on the Swaps
// page, making one settles that request.
import Link from "@/components/glink";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { Notice, PageHeader } from "@/components/ui/misc";
import { SwapFinder } from "@/components/swap-finder";

export const MAX_AT_ONCE = 4;

export async function FindSwapPage({ rowIds, requestId }: { rowIds: string[]; requestId?: string }) {
  const s = await requireAdmin();
  const ids = [...new Set(rowIds.filter(Boolean))];
  const req = requestId ? await db.swapRequest.findFirst({ where: { id: requestId, programId: s.programId, status: "REQUESTED" }, select: { id: true } }) : null;
  const names = Object.fromEntries((await db.participant.findMany({ where: { programId: s.programId } })).map((p) => [p.id, `${p.lastName}, ${p.firstName}`]));
  const several = ids.length > 1;
  return (
    <div className="max-w-4xl">
      <Link href="/swaps" className="text-sm text-brand hover:underline">← Swaps</Link>
      <PageHeader title="Find a swap"
        description={several
          ? "Ways to take this person off all of these at once, best first: fewest hard rules broken, then fewest soft goals made worse. Each option is a package covering every one of them, checked as a whole on the schedule as it would be with every part made. Making one changes the published schedule at once."
          : "Ways to take this person off this shift, best first: fewest hard rules broken, then fewest soft goals made worse. Each lists the rules it breaks. Making one changes the published schedule at once; the people's pages and calendar links show it."} />
      {!ids.length && <Notice tone="amber">Choose at least one shift on the Swaps page first.</Notice>}
      {ids.length > MAX_AT_ONCE && <Notice tone="amber">Up to {MAX_AT_ONCE} at once. Go back and choose fewer.</Notice>}
      {ids.length > 0 && ids.length <= MAX_AT_ONCE && <SwapFinder rowIds={ids} mode="admin" names={names} done="/swaps" requestId={req?.id} />}
    </div>
  );
}
