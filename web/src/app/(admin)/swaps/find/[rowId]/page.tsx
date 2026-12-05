// A chief or administrator looks for swaps for anyone's published shift or backup day, and makes one.
import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { PageHeader } from "@/components/ui/misc";
import { SwapFinder } from "@/components/swap-finder";

export default async function FindSwap({ params }: { params: Promise<{ rowId: string }> }) {
  const s = await requireAdmin();
  const { rowId } = await params;
  const names = Object.fromEntries((await db.participant.findMany({ where: { programId: s.programId } })).map((p) => [p.id, `${p.lastName}, ${p.firstName}`]));
  return (
    <div className="max-w-4xl">
      <Link href="/swaps" className="text-sm text-brand hover:underline">← Swaps</Link>
      <PageHeader title="Find a swap" description="Ways to take this person off this shift that keep every hard rule, best first. Making one changes the published schedule at once (after every rule is checked again); the people's pages and calendar links show it." />
      <SwapFinder rowId={rowId} mode="admin" names={names} done="/swaps" />
    </div>
  );
}
