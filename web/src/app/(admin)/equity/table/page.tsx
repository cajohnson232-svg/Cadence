// The Equity Dashboard's spreadsheet view: everyone at once for the dates chosen, by graduation year and alphabetically
// within the year, with each class's mean and standard deviation. Four tabs, like the Excel download: by shift type, by
// shift at each institution, by institution, and one participant's full record.
import Link from "@/components/glink";
import { requireAdmin } from "@/lib/auth";
import { equityScopeFor } from "@/lib/equity";
import { equityTable, personRecord, outsideBand, KIND_LABEL, type ClassBlock, type Col, type EquityTable, type Kind } from "@/lib/equity-table";
import { inGroup } from "@/lib/group-path";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Card, Notice, PageHeader, td, th } from "@/components/ui/misc";
import { cn } from "@/lib/util";

const TABS: { key: string; label: string }[] = [
  { key: "type", label: "By shift type" }, { key: "place", label: "By shift at each institution" },
  { key: "institution", label: "By institution" }, { key: "person", label: "One participant" },
];
const pct = (x: number) => `${x.toFixed(1)}%`;
const num = (x: number) => (Number.isInteger(x) ? String(x) : x.toFixed(1));
const fmt = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const isDate = (v: string | undefined) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const classTitle = (c: ClassBlock) => (c.year ? `Class of ${c.year}` : "No graduation year");
const cellCls = cn(td, "whitespace-nowrap px-2 text-right tabular-nums");

export default async function EquityTablePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireAdmin();
  const sp = await searchParams;
  const { scope, wide, canWiden } = await equityScopeFor(s, sp.scope);
  const today = new Date().toISOString().slice(0, 10);
  const from = isDate(sp.from) ? sp.from! : "", to = isDate(sp.to) ? sp.to! : today;
  const bad = !!from && from > to;
  const tab = TABS.some((t) => t.key === sp.tab) ? sp.tab! : "type";
  const t = await equityTable(scope, from && !bad ? new Date(from + "T00:00:00Z") : null, bad ? null : new Date(to + "T00:00:00Z"));
  const keep = { ...(from ? { from } : {}), ...(to !== today ? { to } : {}), ...(wide ? { scope: "system" } : {}) };
  const q = (extra: Record<string, string>) => "?" + new URLSearchParams({ ...keep, ...extra }).toString();
  const xlsx = inGroup("/equity/table/xlsx", s.programCode) + q({ ...(sp.person ? { person: sp.person } : {}) });
  const everyone = t.classes.flatMap((c) => c.rows);
  const person = tab === "person" ? (everyone.find((r) => r.key === (sp.person ?? "").toLowerCase()) ?? null) : null;

  return (
    <div className="max-w-[100rem]">
      <PageHeader title="Equity Dashboard: spreadsheet view" description="Everyone at once for the dates you choose, by graduation year and alphabetically within the year, next to their class's mean and standard deviation. Counted from published schedules; backup days are on call and are left out.">
        <Link href={`/equity${wide ? "?scope=system" : ""}`} className={buttonVariants({ variant: "outline", size: "sm" })}>One person at a time</Link>
      </PageHeader>

      <form method="get" className="mb-4 flex flex-wrap items-end gap-3" data-testid="table-form">
        <input type="hidden" name="tab" value={tab} />
        {sp.person && <input type="hidden" name="person" value={sp.person} />}
        <label className="text-sm"><span className="mb-1 block font-medium">From</span>
          <Input type="date" name="from" defaultValue={from} className="w-44" data-testid="table-from" /></label>
        <label className="text-sm"><span className="mb-1 block font-medium">Through</span>
          <Input type="date" name="to" defaultValue={to} className="w-44" data-testid="table-to" /></label>
        {canWiden && (
          <label className="text-sm"><span className="mb-1 block font-medium">Look across</span>
            <Select name="scope" defaultValue={wide ? "system" : "group"} data-testid="table-scope">
              <option value="group">This group ({s.programName})</option>
              <option value="system">The whole system ({s.systemName})</option>
            </Select>
          </label>
        )}
        <Button size="sm">Show</Button>
        <a href={xlsx} className={buttonVariants({ variant: "outline", size: "sm" })} data-testid="table-xlsx" title="All four tabs as an Excel workbook">Download Excel</a>
      </form>
      <p className="mb-4 text-sm text-muted" data-testid="table-span">
        {bad ? "" : from ? `${fmt(from)} through ${fmt(to)}` : `Everything through ${fmt(to)}`} · {t.shifts.length} shift{t.shifts.length === 1 ? "" : "s"} · {everyone.length} participant{everyone.length === 1 ? "" : "s"} in {scope.label}.
        {" "}Leave From blank to count from the first published shift; a Through date after today takes in published shifts still to come.
      </p>
      {bad && <Notice tone="red">The From date is after the Through date, so nothing is counted. Change one of them.</Notice>}

      <nav className="mb-4 flex flex-wrap gap-1 border-b border-line" data-testid="table-tabs">
        {TABS.map((x) => (
          <Link key={x.key} href={q({ tab: x.key, ...(x.key === "person" && sp.person ? { person: sp.person } : {}) })} data-testid={`tab-${x.key}`}
            className={cn("-mb-px rounded-t border border-transparent px-3 py-2 text-sm", tab === x.key ? "border-line border-b-white bg-white font-semibold" : "text-muted hover:text-ink")}>{x.label}</Link>
        ))}
      </nav>

      {tab !== "person" && <Summary t={t} kind={tab as Kind} />}
      {tab === "person" && <Person t={t} personKey={person?.key ?? null} tabQuery={keep} />}
    </div>
  );
}

function Summary({ t, kind }: { t: EquityTable; kind: Kind }) {
  const cols = t.cols[kind];
  if (!cols.length) return <p className="text-sm text-muted" data-testid="table-empty">No published shifts in these dates.</p>;
  const groups: { name: string; n: number }[] = [];
  if (kind === "place") for (const c of cols) { const last = groups[groups.length - 1]; if (last?.name === c.group) last.n++; else groups.push({ name: c.group!, n: 1 }); }
  const width = 3 + cols.length * 2;
  return (
    <>
      <p className="mb-2 text-sm text-muted">Each person&apos;s shifts and share of their shifts for each {kind === "type" ? "shift type" : kind === "place" ? "shift, grouped by institution" : "institution"}. Under each class: its mean, standard deviation and the range one standard deviation either side of the mean, over the members with shifts in these dates. A share outside that range is shaded.</p>
      <Card className="max-h-[75vh] overflow-auto">
        <table className="w-max min-w-full border-separate border-spacing-0 text-sm" data-testid={`table-${kind}`}>
          <thead className="sticky top-0 z-10 bg-surface">
            {kind === "place" && (
              <tr><th className={cn(th, "sticky left-0 bg-surface")} colSpan={3} />{groups.map((g) => <th key={g.name} colSpan={g.n * 2} className={cn(th, "border-l border-line text-center")}>{g.name}</th>)}</tr>
            )}
            <tr>
              <th className={cn(th, "sticky left-0 bg-surface")} rowSpan={2}>Participant</th>
              <th className={cn(th, "text-right")} rowSpan={2}>Shifts</th><th className={cn(th, "text-right")} rowSpan={2}>Hours</th>
              {cols.map((c) => <th key={c.key} colSpan={2} className={cn(th, "border-l border-line text-center normal-case")}>{c.label}</th>)}
            </tr>
            <tr className="border-b border-line">{cols.map((c) => [<th key={c.key + "#"} className={cn(th, "border-l border-line text-right")}>#</th>, <th key={c.key + "%"} className={cn(th, "text-right")}>%</th>])}</tr>
          </thead>
          <tbody>
            {t.classes.map((c) => (
              <ClassRows key={String(c.year)} c={c} cols={cols} kind={kind} width={width} />
            ))}
          </tbody>
        </table>
      </Card>
    </>
  );
}

function ClassRows({ c, cols, kind, width }: { c: ClassBlock; cols: Col[]; kind: Kind; width: number }) {
  const statRow = (label: string, pick: "mean" | "sd" | "lo" | "hi", testid: string) => (
    <tr className="bg-slate-50 text-[13px] text-slate-700" data-testid={testid} data-class={c.year ?? ""}>
      <td className={cn(td, "sticky left-0 bg-slate-50 font-medium")}>{label}</td>
      <td className={cellCls}>{c.total ? num(c.total[pick]) : ""}</td><td className={cellCls}>{c.hours ? num(c.hours[pick]) : ""}</td>
      {cols.map((col) => { const st = c.cols[kind][col.key]; return [
        <td key={col.key + "#"} className={cn(cellCls, "border-l border-line")}>{st.count ? num(st.count[pick]) : "—"}</td>,
        <td key={col.key + "%"} className={cellCls} data-testid={`${testid}-pct`} data-col={col.label}>{st.pct ? pct(st.pct[pick]) : "—"}</td>];
      })}
    </tr>
  );
  return (
    <>
      <tr data-testid="class-head"><td colSpan={width} className="sticky left-0 border-y border-line bg-white px-3 py-2 font-semibold">
        {classTitle(c)} <span className="font-normal text-muted">({c.rows.length} participant{c.rows.length === 1 ? "" : "s"}{c.year ? `, ${c.members} with shifts` : ""})</span></td></tr>
      {c.rows.map((r) => (
        <tr key={r.key} data-testid="person-row" data-name={r.name} data-class={c.year ?? ""} className="hover:bg-slate-50/60">
          <td className={cn(td, "sticky left-0 whitespace-nowrap bg-white")}>{r.name}</td>
          <td className={cellCls}>{r.total}</td><td className={cellCls}>{num(r.hours)}</td>
          {cols.map((col) => {
            const cell = r.cells[kind][col.key], st = c.cols[kind][col.key], off = r.total > 0 && outsideBand(cell.pct, st.pct);
            return [
              <td key={col.key + "#"} className={cn(cellCls, "border-l border-line", !cell.count && "text-slate-300")} data-testid="cell-count" data-col={col.label}>{cell.count}</td>,
              <td key={col.key + "%"} className={cn(cellCls, off && "bg-amber-100 text-amber-900", !cell.count && !off && "text-slate-300")} data-testid="cell-pct" data-col={col.label}
                data-outside={off ? "1" : undefined} title={off ? `Outside the class mean ± 1 SD (${pct(st.pct!.lo)} – ${pct(st.pct!.hi)})` : undefined}>{r.total ? pct(cell.pct) : "—"}</td>];
          })}
        </tr>
      ))}
      {c.year !== null && c.members > 0 && <>
        {statRow("Class mean", "mean", "stat-mean")}
        {statRow("1 SD", "sd", "stat-sd")}
        {statRow("Mean − 1 SD", "lo", "stat-lo")}
        {statRow("Mean + 1 SD", "hi", "stat-hi")}
      </>}
    </>
  );
}

function Person({ t, personKey, tabQuery }: { t: EquityTable; personKey: string | null; tabQuery: Record<string, string> }) {
  const rec = personKey ? personRecord(t, personKey) : null;
  return (
    <div className="space-y-5">
      <form method="get" className="flex flex-wrap items-end gap-3" data-testid="person-form">
        {Object.entries(tabQuery).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
        <input type="hidden" name="tab" value="person" />
        <label className="text-sm max-sm:w-full"><span className="mb-1 block font-medium">Participant</span>
          <Select name="person" defaultValue={personKey ?? ""} className="w-full sm:w-80" data-testid="table-person">
            <option value="">Choose…</option>
            {t.classes.map((c) => (
              <optgroup key={String(c.year)} label={classTitle(c)}>
                {c.rows.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
              </optgroup>
            ))}
          </Select>
        </label>
        <Button size="sm">Show</Button>
      </form>
      {!rec && <p className="text-sm text-muted">Choose a participant to see everything about them for these dates.</p>}
      {rec && (
        <div className="space-y-5" data-testid="person-record">
          <Card className="flex flex-wrap items-baseline gap-x-8 gap-y-2 p-4">
            <div><div className="text-lg font-semibold">{rec.row.name}</div><div className="text-sm text-muted">{classTitle(rec.cls)} · {rec.row.groups.join(", ")}</div></div>
            <div><div className="text-2xl font-semibold tabular-nums" data-testid="person-total">{rec.row.total}</div><div className="text-xs text-muted">shifts ({num(rec.row.hours)} hours)</div></div>
            {rec.cls.total && <div className="text-sm text-muted">Class: mean {num(rec.cls.total.mean)} shifts, SD {num(rec.cls.total.sd)} ({num(rec.cls.total.lo)} – {num(rec.cls.total.hi)})</div>}
          </Card>
          <Card className="overflow-x-auto">
            <table className="rtable w-full" data-testid="person-lines">
              <thead className="border-b border-line bg-surface"><tr>{["Grouping", "Line", "Shifts", "% of their shifts", "Class mean", "1 SD", "Mean ± 1 SD", ""].map((h, i) => <th key={i} className={th}>{h}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">
                {rec.lines.map((l) => {
                  const off = rec.row.total > 0 && outsideBand(l.cell.pct, l.stat.pct);
                  return (
                    <tr key={l.kind + l.col.key} data-testid="person-line" data-kind={l.kind} data-label={l.col.label}>
                      <td className={cn(td, "text-muted")}>{KIND_LABEL[l.kind]}</td>
                      <td className={td}>{l.kind === "place" ? `${l.col.group} · ${l.col.label}` : l.col.label}</td>
                      <td className={cn(td, "tabular-nums")}>{l.cell.count}</td>
                      <td className={cn(td, "tabular-nums", off && "bg-amber-100 text-amber-900")} data-outside={off ? "1" : undefined}>{pct(l.cell.pct)}</td>
                      <td className={cn(td, "tabular-nums")}>{l.stat.pct ? pct(l.stat.pct.mean) : "—"}<div className="text-xs text-muted">{l.stat.count ? `${num(l.stat.count.mean)} shifts` : ""}</div></td>
                      <td className={cn(td, "tabular-nums")}>{l.stat.pct ? `±${pct(l.stat.pct.sd)}` : "—"}<div className="text-xs text-muted">{l.stat.count ? `±${num(l.stat.count.sd)} shifts` : ""}</div></td>
                      <td className={cn(td, "whitespace-nowrap tabular-nums")}>{l.stat.pct ? `${pct(l.stat.pct.lo)} – ${pct(l.stat.pct.hi)}` : "—"}</td>
                      <td className={cn(td, "whitespace-nowrap text-xs text-amber-800")}>{off ? (l.cell.pct < l.stat.pct!.lo ? "below 1 SD" : "above 1 SD") : ""}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Card>
          <section>
            <h2 className="mb-2 text-base font-semibold">Every shift in these dates ({rec.shifts.length})</h2>
            <Card className="max-h-[520px] overflow-auto">
              <table className="rtable w-full" data-testid="person-shifts">
                <thead className="sticky top-0 border-b border-line bg-surface"><tr>{["Date", "Shift", "Type", "Institution", "Hours", "Interval", "Group"].map((h) => <th key={h} className={th}>{h}</th>)}</tr></thead>
                <tbody className="divide-y divide-line">
                  {rec.shifts.map((w, i) => (
                    <tr key={i} data-testid="person-shift"><td className={cn(td, "tabular-nums")}>{fmt(w.date)}</td><td className={td}>{w.name}</td><td className={td}>{w.category}</td>
                      <td className={td}>{w.institution}</td><td className={cn(td, "tabular-nums")}>{num(w.hours)}</td><td className={td}>{w.interval}</td><td className={td}>{w.group}</td></tr>
                  ))}
                </tbody>
              </table>
            </Card>
          </section>
        </div>
      )}
    </div>
  );
}
