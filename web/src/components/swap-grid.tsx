"use client";
// Shifts on a calendar grid, one block of weeks per person: for choosing the shifts or days to be off (select), and for
// showing a swap before and after (transfers): what each person gives up is struck through in red, what they take is in
// green.
import { afterSwap, type PShift, type PreviewCell } from "@/lib/swap-preview";
import type { WordTransfer } from "@/lib/swap-words";
import { cn } from "@/lib/util";

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const hhmm = (m: number) => { const x = ((m % 1440) + 1440) % 1440; return `${String(Math.floor(x / 60)).padStart(2, "0")}${x % 60 ? ":" + String(x % 60).padStart(2, "0") : ""}`; };

export type GridSelect = { selected: string[]; toggle: (key: string) => void; toggleDay: (day: number) => void; fromDay: number };

export function SwapGrid({ start, people, rows, transfers, range, select, testid }: {
  start: string; people: { id: string; name: string }[]; rows: Record<string, PShift[]>;
  transfers?: WordTransfer[]; range?: [number, number]; select?: GridSelect; testid?: string;
}) {
  const t0 = new Date(start.slice(0, 10) + "T00:00:00Z").getTime();
  const date = (d: number) => new Date(t0 + d * 86400000);
  const all = people.flatMap((p) => rows[p.id] ?? []).map((s) => s.day).concat(((transfers ?? []) as { item: { day?: number } }[]).map((t) => t.item.day ?? 0));
  const lo = range?.[0] ?? (all.length ? Math.min(...all) : 0), hi = range?.[1] ?? (all.length ? Math.max(...all) : 6);
  const wd = (d: number) => (date(d).getUTCDay() + 6) % 7;               // Monday = 0
  const first = lo - wd(lo), last = hi + (6 - wd(hi));
  const weeks: number[][] = [];
  for (let w = first; w <= last; w += 7) weeks.push([0, 1, 2, 3, 4, 5, 6].map((i) => w + i));
  return (
    <div className="space-y-4" data-testid={testid ?? "swap-grid"}>
      {people.map((p) => {
        const cells: PreviewCell[] = transfers ? afterSwap(rows[p.id] ?? [], transfers as never, p.id) : (rows[p.id] ?? []).map((s) => ({ ...s, change: "kept" as const }));
        return (
          <div key={p.id} data-testid="grid-person" data-person={p.id}>
            {people.length > 1 || transfers ? <div className="mb-1 text-sm font-medium">{p.name}</div> : null}
            <div className="grid grid-cols-7 gap-px overflow-hidden rounded-md border border-line bg-line text-[11px] sm:text-xs">
              {DOW.map((d) => <div key={d} className="bg-surface px-1 py-1 text-center font-medium text-muted">{d}</div>)}
              {weeks.flat().map((d) => {
                const inside = d >= lo && d <= hi, mine = cells.filter((c) => c.day === d);
                const canPick = !!select && inside && d >= select.fromDay && mine.length > 0;
                return (
                  <div key={d} data-day={d}
                    onClick={canPick ? () => select!.toggleDay(d) : undefined}
                    className={cn("min-h-[3.5rem] bg-white p-1 align-top", !inside && "bg-slate-50 text-slate-400", canPick && "cursor-pointer hover:bg-brand-soft/40")}>
                    <div className="mb-0.5 tabular-nums text-muted">{date(d).getUTCDate() === 1 || d === first ? date(d).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : date(d).getUTCDate()}</div>
                    {inside && mine.map((c, i) => {
                      const on = !!(select && c.key && select.selected.includes(c.key));
                      return (
                        <button type="button" key={(c.key ?? "") + i} disabled={!select || !c.key || d < (select?.fromDay ?? 0)} data-testid="grid-shift" data-key={c.key} data-change={c.change} aria-pressed={select ? on : undefined}
                          onClick={(e) => { e.stopPropagation(); if (select && c.key) select.toggle(c.key); }}
                          className={cn("mb-0.5 block w-full break-words rounded px-1 py-0.5 text-left leading-tight disabled:cursor-default sm:truncate",
                            c.change === "gone" && "bg-red-50 text-red-700 line-through", c.change === "new" && "bg-green-100 font-medium text-green-800 ring-1 ring-green-500",
                            c.change === "kept" && (on ? "bg-brand text-white" : c.backup ? "bg-violet-50 text-violet-800" : "bg-slate-100 text-slate-800"))}
                          title={`${c.name}${c.backup ? " (backup)" : ""} ${hhmm(c.start)}–${hhmm(c.end)}${c.change === "gone" ? ": given up" : c.change === "new" ? ": taken on" : ""}`}>
                          {c.change === "new" ? "+ " : ""}{c.name}{c.backup ? " (bk)" : ""} <span className="hidden opacity-70 sm:inline">{hhmm(c.start)}–{hhmm(c.end)}</span>
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {transfers && <p className="text-xs text-muted"><span className="rounded bg-red-50 px-1 text-red-700 line-through">struck through</span> = given up, <span className="rounded bg-green-100 px-1 text-green-800">+ green</span> = taken on.</p>}
    </div>
  );
}
