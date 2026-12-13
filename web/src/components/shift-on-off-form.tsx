"use client";
// Specific shifts on or off for one day (12 Dec 2026): choose a day, then for any shift that runs that day, whether the
// person must work it or cannot. Only the shifts that run on that weekday are listed.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { cn } from "@/lib/util";

export type OnOffShift = { id: string; name: string; times: string; site: string; days: number[] };

export function ShiftOnOffForm({ action, shifts, min, max, multiSite }: { action: (fd: FormData) => void; shifts: OnOffShift[]; min: string; max: string; multiSite: boolean }) {
  const [day, setDay] = useState("");
  const [pick, setPick] = useState<Record<string, "on" | "off" | "">>({});
  const wd = day ? (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7 : -1;
  const here = shifts.filter((x) => x.days.includes(wd));
  const onCount = Object.values(pick).filter((v) => v === "on").length;
  return (
    <form action={action} className="space-y-3" data-testid="shift-on-off-form">
      <div className="flex flex-wrap items-end gap-3">
        <div><Label htmlFor="soo-date">Day</Label><Input id="soo-date" name="date" type="date" min={min} max={max} required value={day} onChange={(e) => { setDay(e.target.value); setPick({}); }} className="w-44" /></div>
        <div className="min-w-56 flex-1"><Label htmlFor="soo-reason">Reason (optional)</Label><Input id="soo-reason" name="reason" /></div>
      </div>
      {day && (here.length ? (
        <div className="overflow-x-auto rounded-md border border-line">
          <table className="w-full text-sm">
            <thead className="bg-surface text-left text-xs text-muted"><tr><th className="px-3 py-1.5 font-medium">Shift</th><th className="px-2 py-1.5 font-medium">No setting</th><th className="px-2 py-1.5 font-medium">Must work</th><th className="px-2 py-1.5 font-medium">Cannot work</th></tr></thead>
            <tbody className="divide-y divide-line">
              {here.map((x) => (
                <tr key={x.id} data-shift={x.name}>
                  <td className="px-3 py-1.5">{x.name} <span className="text-xs text-muted">{x.times}{multiSite ? ` · ${x.site}` : ""}</span></td>
                  {(["", "on", "off"] as const).map((v) => (
                    <td key={v} className="px-2 py-1.5">
                      <input type="radio" name={`pick-${x.id}`} aria-label={`${x.name}: ${v === "on" ? "must work" : v === "off" ? "cannot work" : "no setting"}`} checked={(pick[x.id] ?? "") === v}
                        onChange={() => setPick((p) => ({ ...p, [x.id]: v }))} className={cn("size-4", v === "off" && "accent-red-600")} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="text-sm text-muted">None of the shifts they can work runs on that day.</p>)}
      {Object.entries(pick).filter(([, v]) => v).map(([id, v]) => <input key={id} type="hidden" name={v as string} value={id} />)}
      {onCount > 1 && <p className="text-sm text-red-700">Someone can work only one shift a day: choose one to work.</p>}
      <Button size="sm" variant="outline" disabled={!day || onCount > 1 || !Object.values(pick).some(Boolean)}>Save for this day</Button>
    </form>
  );
}
