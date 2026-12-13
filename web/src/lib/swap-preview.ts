// A swap on a calendar grid (shared by the server pages and the browser): each person's shifts around the days a swap
// touches, before and after it. Days and minutes count from the interval's first day, as everywhere in the engine.
import type { WordTransfer } from "./swap-words";

export type PShift = { key?: string; day: number; name: string; start: number; end: number; backup: boolean };
export type PreviewCell = PShift & { change: "kept" | "gone" | "new" };
type Row = { key: string; participantId: string | null; day: number; name: string; start: number; end: number; backup: boolean };
type T = WordTransfer & { item: WordTransfer["item"] & { day: number; start?: number; end?: number } };

/** The people a swap involves, and each one's shifts from a few days before the first day it touches to a few after. */
export function previewRows(rows: Row[], people: string[], days: number[], pad = 4): Record<string, PShift[]> {
  if (!days.length) return {};
  const lo = Math.min(...days) - pad, hi = Math.max(...days) + pad;
  const out: Record<string, PShift[]> = {};
  for (const p of people) out[p] = [];
  for (const r of rows) if (r.participantId && out[r.participantId] && r.day >= lo && r.day <= hi)
    out[r.participantId].push({ key: r.key, day: r.day, name: r.name, start: r.start, end: r.end, backup: r.backup });
  return out;
}

const same = (a: { day: number; name: string; backup?: boolean }, b: T["item"]) => a.day === b.day && a.name === b.name && !!a.backup === (b.kind === "backup");

/** One person's shifts after the swap: what they keep, what they give up (gone) and what they take (new). */
export function afterSwap(mine: PShift[], transfers: T[], who: string): PreviewCell[] {
  const out: PreviewCell[] = mine.map((s) => ({ ...s, change: transfers.some((t) => t.from === who && same(s, t.item)) ? "gone" as const : "kept" as const }));
  for (const t of transfers) if (t.to === who)
    out.push({ day: t.item.day, name: t.item.name, start: t.item.start ?? t.item.day * 1440, end: t.item.end ?? t.item.day * 1440, backup: t.item.kind === "backup", change: "new" });
  return out.sort((a, b) => a.start - b.start);
}

export const peopleIn = (transfers: WordTransfer[], first?: string) => {
  const ids = [...new Set(transfers.flatMap((t) => [t.from, t.to]).filter((x): x is string => !!x))];
  return first && ids.includes(first) ? [first, ...ids.filter((x) => x !== first)] : ids;
};
