// Find a swap for one shift, or for several of one person's shifts (their ids joined with commas: a request for several).
import { FindSwapPage } from "@/components/find-swap-page";

export default async function FindSwap({ params, searchParams }: { params: Promise<{ rowId: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { rowId } = await params;
  const sp = await searchParams;
  return <FindSwapPage rowIds={decodeURIComponent(rowId).split(",")} requestId={sp.request} />;
}
