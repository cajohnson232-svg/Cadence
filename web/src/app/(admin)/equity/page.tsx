// The Equity Dashboard: one person's shifts over their residency, by shift type and by shift at each institution, against
// everyone with the same graduation year; with the raw counts and the date of every shift behind each number.
import Link from "@/components/glink";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { equityPeople, equityReport, equityScopeFor, type EquityScope, type Line, type Stat } from "@/lib/equity";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Card, Notice, PageHeader, td, th } from "@/components/ui/misc";
import { cn } from "@/lib/util";

const pct = (x: number) => `${x.toFixed(1)}%`;
const num = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
const fmt = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const modeText = (s: Stat | null, unit: (x: number) => string) => (!s ? "—" : s.mode.length ? s.mode.slice(0, 3).map(unit).join(", ") + (s.mode.length > 3 ? ", …" : "") : "no mode");
const shifts = (s: Stat | null, pick: (s: Stat) => number) => (s ? `${num(pick(s))} shift${pick(s) === 1 ? "" : "s"}` : "");
const outside = (v: number, s: Stat | null) => !!s && (v < s.lo - 1e-9 || v > s.hi + 1e-9);
const rangeText = (s: Stat | null, unit: (x: number) => string) => (s ? `${unit(s.lo)} – ${unit(s.hi)}` : "");
const modeShifts = (s: Stat | null) => (!s ? "" : s.mode.length ? `${modeText(s, (x) => String(x))} shift${s.mode.length === 1 && s.mode[0] === 1 ? "" : "s"}` : "no mode");

function Bar({ value, mean, lo, hi }: { value: number; mean?: number; lo?: number; hi?: number }) {
  return (
    <div className="relative mt-1 h-1.5 w-24 rounded bg-slate-100" aria-hidden>
      {lo !== undefined && hi !== undefined && <div className="absolute inset-y-0 bg-slate-300/70" style={{ left: `${Math.min(100, lo)}%`, width: `${Math.max(0, Math.min(100, hi) - Math.min(100, lo))}%` }} title="Class mean ± 1 SD" />}
      <div className="absolute inset-y-0 left-0 rounded bg-brand" style={{ width: `${Math.min(100, value)}%` }} />
      {mean !== undefined && <div className="absolute -top-0.5 h-2.5 w-0.5 bg-slate-700" style={{ left: `${Math.min(100, mean)}%` }} title="Class mean" />}
    </div>
  );
}

function LineRows({ list, cohort, testid, sub }: { list: Line[]; cohort: boolean; testid: string; sub?: boolean }) {
  return (
    <>
      {list.map((l) => (
        <tr key={l.key} data-testid={testid} data-label={l.label} className={cn(sub && "text-[13px]")}>
          <td className={cn(td, sub && "pl-6")}>{l.label}</td>
          <td className={cn(td, "tabular-nums")} data-testid="line-count">{l.count}</td>
          <td className={cn(td, "tabular-nums", cohort && outside(l.pct, l.cohortPct) && "bg-amber-50")} data-testid="line-pct" data-outside={cohort && outside(l.pct, l.cohortPct) ? "1" : undefined}>
            {pct(l.pct)}<Bar value={l.pct} mean={cohort ? l.cohortPct?.mean : undefined} lo={cohort ? l.cohortPct?.lo : undefined} hi={cohort ? l.cohortPct?.hi : undefined} />
            {cohort && outside(l.pct, l.cohortPct) && <div className="text-xs text-amber-800">{l.pct < l.cohortPct!.lo ? "below" : "above"} 1 SD</div>}</td>
          {cohort && <>
            <td className={cn(td, "tabular-nums")} data-testid="cohort-mean">{l.cohortPct ? pct(l.cohortPct.mean) : "—"}<div className="text-xs text-muted">{shifts(l.cohortCount, (x) => x.mean)}</div></td>
            <td className={cn(td, "tabular-nums")} data-testid="cohort-median">{l.cohortPct ? pct(l.cohortPct.median) : "—"}<div className="text-xs text-muted">{shifts(l.cohortCount, (x) => x.median)}</div></td>
            <td className={cn(td, "tabular-nums")} data-testid="cohort-mode">{modeText(l.cohortPct, (x) => `${x}%`)}<div className="text-xs text-muted">{modeShifts(l.cohortCount)}</div></td>
            <td className={cn(td, "tabular-nums")} data-testid="cohort-sd">{l.cohortPct ? `±${pct(l.cohortPct.sd)}` : "—"}<div className="text-xs text-muted">{l.cohortCount ? `±${num(l.cohortCount.sd)} shifts` : ""}</div></td>
            <td className={cn(td, "tabular-nums whitespace-nowrap")} data-testid="cohort-range">{rangeText(l.cohortPct, pct) || "—"}<div className="text-xs text-muted">{rangeText(l.cohortCount, (x) => num(x))}{l.cohortCount ? " shifts" : ""}</div></td>
          </>}
          <td className={td}>
            {l.dates.length ? (
              <details data-testid="line-dates"><summary className="cursor-pointer text-sm text-brand">{l.dates.length} date{l.dates.length === 1 ? "" : "s"}</summary>
                <div className="mt-1 flex max-w-xs flex-wrap gap-1">{l.dates.map((d, i) => <span key={i} className="rounded bg-slate-100 px-1.5 py-0.5 text-xs tabular-nums">{fmt(d)}</span>)}</div>
              </details>
            ) : <span className="text-xs text-muted">none</span>}
          </td>
        </tr>
      ))}
    </>
  );
}

export default async function Equity({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireAdmin();
  const sp = await searchParams;
  // who can be looked at: this group; a system administrator (or Cadence support) can widen it to their system's groups
  const { scope, wide, canWiden } = await equityScopeFor(s, sp.scope);
  const people = await equityPeople(scope);
  const who = people.find((p) => p.key === (sp.person ?? "").toLowerCase());
  const future = sp.upto === "all";
  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  const rep = who ? await equityReport(scope, who.key, future ? null : today) : null;
  const self = who ? await db.participant.findFirst({ where: { programId: s.programId, email: { equals: who.key, mode: "insensitive" } }, select: { id: true } }) : null;
  const cohort = !!rep?.me.graduationYear && rep.cohortSize > 0;
  const heads = ["Shifts", "% of their shifts", ...(cohort ? [`Class of ${rep!.me.graduationYear}: mean`, "median", "mode", "1 SD", "Mean ± 1 SD"] : []), "Dates"];

  return (
    <div className="max-w-6xl">
      <PageHeader title="Equity Dashboard" description="One person's shifts over their whole residency, by shift type and by shift at each institution, next to everyone with the same graduation year. Counted from published schedules; backup days are on call and are left out." />
      <p className="-mt-2 mb-4 text-sm" data-testid="equity-table-link">
        <Link href={`/equity/table${wide ? "?scope=system" : ""}`} className="font-medium text-brand underline">Spreadsheet view</Link>
        <span className="text-muted">: everyone at once, by graduation year, for dates you choose, with a download for Excel.</span>
      </p>
      <form method="get" className="mb-5 flex flex-wrap items-end gap-3" data-testid="equity-form">
        <label className="text-sm max-sm:w-full"><span className="mb-1 block font-medium">Participant</span>
          <Select name="person" defaultValue={who?.key ?? ""} className="w-full sm:w-80" data-testid="equity-person">
            <option value="">Choose…</option>
            {people.map((p) => <option key={p.key} value={p.key}>{p.name}{p.graduationYear ? ` (class of ${p.graduationYear})` : ""}{wide && p.groups.length ? ` · ${p.groups.join(", ")}` : ""}</option>)}
          </Select>
        </label>
        {canWiden && (
          <label className="text-sm"><span className="mb-1 block font-medium">Look across</span>
            <Select name="scope" defaultValue={wide ? "system" : "group"} data-testid="equity-scope">
              <option value="group">This group ({s.programName})</option>
              <option value="system">The whole system ({s.systemName})</option>
            </Select>
          </label>
        )}
        <label className="text-sm"><span className="mb-1 block font-medium">Shifts counted</span>
          <Select name="upto" defaultValue={future ? "all" : "today"} data-testid="equity-upto">
            <option value="today">Worked, through today</option>
            <option value="all">Including published shifts still to come</option>
          </Select>
        </label>
        <Button size="sm">Show</Button>
      </form>

      {!who && <p className="text-sm text-muted">Choose a participant to see their numbers.</p>}
      {rep && cohort && <p className="mb-3 text-sm text-muted" data-testid="sd-note">1 SD is the class&apos;s standard deviation: about two thirds of a class usually falls within one standard deviation of the mean. The grey band on each bar is the class mean ± 1 SD, and a share outside it is shaded.</p>}
      {rep && (
        <div className="space-y-8" data-testid="equity-report">
          <Card className="flex flex-wrap items-baseline gap-x-8 gap-y-2 p-4">
            <div><div className="text-lg font-semibold">{rep.me.name}</div><div className="text-sm text-muted">{rep.me.groups.join(", ")}</div></div>
            <div><div className="text-2xl font-semibold tabular-nums" data-testid="equity-total">{rep.mine.length}</div><div className="text-xs text-muted">shifts ({num(rep.hours)} hours)</div></div>
            {rep.mine.length > 0 && <div className="text-sm text-muted">{fmt(rep.mine[0].date)} to {fmt(rep.mine[rep.mine.length - 1].date)}</div>}
            {cohort && <div className="text-sm"><b>{rep.cohortSize}</b> of {rep.cohortPeople} people in the class of {rep.me.graduationYear} have shifts in {scope.label}
              {rep.totals && <span className="text-muted"> (shifts each: mean {num(rep.totals.mean)}, median {num(rep.totals.median)}, SD {num(rep.totals.sd)})</span>}</div>}
          </Card>
          {!rep.me.graduationYear && (
            <Notice tone="amber">No graduation year is set for {rep.me.name}, so there is no class to compare with.{" "}
              {self && <Link href={`/participants/${self.id}`} className="font-medium underline">Add it on their participant page</Link>}</Notice>
          )}

          <section>
            <h2 className="mb-2 text-base font-semibold">By shift type</h2>
            <Card className="overflow-x-auto">
              <table className="rtable w-full" data-testid="equity-types">
                <thead className="border-b border-line bg-surface"><tr><th className={th}>Type</th>{heads.map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-line"><LineRows list={rep.byType} cohort={cohort} testid="type-line" /></tbody>
              </table>
            </Card>
          </section>

          <section>
            <h2 className="mb-2 text-base font-semibold">By shift at each institution</h2>
            <p className="mb-2 text-sm text-muted">Each share is of all their shifts. The institution&apos;s row is its total. The mode is the most common value in the class (shares rounded to whole percents); &ldquo;no mode&rdquo; means no two people share a value.</p>
            <Card className="overflow-x-auto">
              <table className="rtable w-full" data-testid="equity-places">
                <thead className="border-b border-line bg-surface"><tr><th className={th}>Institution / shift</th>{heads.map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-line">
                  {rep.byInstitution.map((inst) => (
                    <InstitutionRows key={inst.key} inst={inst} shifts={rep.byPlace.filter((l) => l.group === inst.key)} cohort={cohort} />
                  ))}
                </tbody>
              </table>
            </Card>
          </section>

          <section>
            <h2 className="mb-2 text-base font-semibold">Every shift ({rep.mine.length})</h2>
            <details className="text-sm" data-testid="equity-history">
              <summary className="cursor-pointer text-brand">Show the full work history</summary>
              <Card className="mt-2 max-h-[480px] overflow-auto">
                <table className="rtable w-full">
                  <thead className="sticky top-0 border-b border-line bg-surface"><tr>{["Date", "Shift", "Type", "Institution", "Hours", "Interval", ...(wide ? ["Group"] : [])].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                  <tbody className="divide-y divide-line">
                    {rep.mine.map((w, i) => (
                      <tr key={i} data-testid="history-row"><td className={cn(td, "tabular-nums")}>{fmt(w.date)}</td><td className={td}>{w.name}</td><td className={td}>{w.category}</td><td className={td}>{w.institution}</td>
                        <td className={cn(td, "tabular-nums")}>{num(w.hours)}</td><td className={td}>{w.interval}</td>{wide && <td className={td}>{w.group}</td>}</tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </details>
          </section>
        </div>
      )}
    </div>
  );
}

function InstitutionRows({ inst, shifts, cohort }: { inst: Line; shifts: Line[]; cohort: boolean }) {
  return (
    <>
      <tr className="bg-slate-50 font-medium" data-testid="institution-line" data-label={inst.label}>
        <td className={td}>{inst.label}</td>
        <td className={cn(td, "tabular-nums")}>{inst.count}</td>
        <td className={cn(td, "tabular-nums")}>{pct(inst.pct)}</td>
        {cohort && <>
          <td className={cn(td, "tabular-nums")}>{inst.cohortPct ? pct(inst.cohortPct.mean) : "—"}</td>
          <td className={cn(td, "tabular-nums")}>{inst.cohortPct ? pct(inst.cohortPct.median) : "—"}</td>
          <td className={cn(td, "tabular-nums")}>{modeText(inst.cohortPct, (x) => `${x}%`)}</td>
        </>}
        <td className={td} />
      </tr>
      <LineRows list={shifts} cohort={cohort} testid="place-line" sub />
    </>
  );
}
