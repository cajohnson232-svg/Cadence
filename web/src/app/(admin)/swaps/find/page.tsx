// Find a swap for the shifts ticked on the Swaps page (one person's, sent as ?r=…&r=…).
import { FindSwapPage } from "@/components/find-swap-page";

export default async function FindSwaps({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const r = sp.r;
  return <FindSwapPage rowIds={(Array.isArray(r) ? r : r ? [r] : []).map(String)} />;
}
