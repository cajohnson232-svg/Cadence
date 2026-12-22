// The old address for finding a swap for one shift: now the Shift swaps tab, with that shift chosen.
import { redirect } from "@/lib/nav";

export default async function MySwap({ params }: { params: Promise<{ rowId: string }> }) {
  const { rowId } = await params;
  redirect(`/me/swaps?pick=${encodeURIComponent(rowId)}`);
}
