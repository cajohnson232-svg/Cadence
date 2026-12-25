"use client";
// The Calendar page's interactive part: published shifts as a month-style grid (a day list on phones), with filters for
// hospital, shift type, shift, role, group and people, and people highlighted in colour. Filters live in the address
// (history.replaceState), so a view can be bookmarked or sent; changing group/system or the dates loads new data.
import Link from "@/components/glink";
import { useGroupRouter } from "@/components/glink";
import { useEffect, useMemo, useState } from "react";
import type { CalData, CalShift } from "@/lib/published-calendar";
import { cn, hhmm } from "@/lib/util";

const DOW = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const HL = ["#e11d48", "#7c3aed", "#0891b2", "#ea580c", "#16a34a", "#db2777", "#2563eb", "#a16207"];
const tint = (c: string, pct: number) => `color-mix(in srgb, ${c} ${pct}%, white)`;
const day = (s: string) => new Date(s + "T00:00:00Z");
const iso = (d: Date) => d.toISOString().slice(0, 10);
const plus = (s: string, n: number) => iso(new Date(day(s).getTime() + n * 86400000));
const dowOf = (s: string) => (day(s).getUTCDay() + 6) % 7;
const nice = (s: string) => { const d = day(s); return `${DOW[dowOf(s)]} ${MON[d.getUTCMonth()]} ${d.getUTCDate()}`; };

export type CalFilters = { site: string; cats: string[]; shifts: string[]; roles: string[]; groups: string[]; people: string[]; hl: string[]; fade: boolean; open: boolean;
  posted: boolean };   // (19 Dec 2026) only shifts their people have posted

type Line = { key: string; name: string; site: string; cat: string; start: number; end: number; backup: boolean; people: string[]; open: number; groups: Set<string>;
  posted: Map<string, string> };   // people on it who posted it, with their note

export function PublishedCalendar({ data, initial, monthLabel, prevHref, nextHref, base }: {
  data: CalData; initial: CalFilters; monthLabel: string; prevHref: string; nextHref: string; base: string;
}) {
  const router = useGroupRouter();
  const [f, setF] = useState<CalFilters>(initial);
  const [pq, setPq] = useState<Record<string, string>>({});   // each picker's search box
  const [showFilters, setShowFilters] = useState(false);      // phones: the filters fold away
  const set = (p: Partial<CalFilters>) => setF((x) => ({ ...x, ...p }));
  const person = useMemo(() => new Map(data.people.map((p) => [p.id, p])), [data.people]);
  const cat = useMemo(() => new Map(data.cats.map((c) => [c.name, c])), [data.cats]);
  const multiGroup = data.groups.length > 1, multiSite = data.sites.length > 1;

  // the filters, written into the address as they change
  const filterQs = useMemo(() => {
    const q = new URLSearchParams();
    if (f.site) q.set("site", f.site);
    for (const [k, v] of [["cat", f.cats], ["shift", f.shifts], ["role", f.roles], ["grp", f.groups], ["person", f.people], ["hl", f.hl]] as const) v.forEach((x) => q.append(k, x));
    if (f.fade) q.set("fade", "1");
    if (!f.open) q.set("open", "0");
    if (f.posted) q.set("posted", "1");
    return q;
  }, [f]);
  const where = (over: Record<string, string>) => {
    const q = new URLSearchParams({ view: data.view, mode: data.mode, ...(data.mode === "month" ? { m: data.month } : { iv: data.interval?.id ?? "" }), ...over });
    filterQs.forEach((v, k) => q.append(k, v));
    return `${base}?${q}`;
  };
  useEffect(() => { window.history.replaceState(null, "", where({})); }, [filterQs]);   // eslint-disable-line react-hooks/exhaustive-deps

  // who and what passes the filters
  const has = (list: string[], v: string) => !list.length || list.includes(v);
  // a shift is filtered by the person's role on that day (roles are set per interval); a person alone, by their role in view
  const personOk = (pid: string, role?: string) => { const p = person.get(pid); return !!p && has(f.people, pid) && has(f.roles, role ?? p.role) && has(f.groups, p.group); };
  const peopleFiltered = f.people.length > 0 || f.roles.length > 0;
  const shiftOk = (x: CalShift) => (!f.site || x.site === f.site) && has(f.cats, x.cat) && has(f.shifts, x.name) && (!f.posted || x.posted !== undefined);

  const { byDay, shown, counts } = useMemo(() => {
    const byDay = new Map<string, Map<string, Line>>(), counts = new Map<string, number>();
    let shown = 0;
    for (const x of data.shifts) {
      if (!shiftOk(x)) continue;
      if (x.pid) { if (!personOk(x.pid, x.role)) continue; }
      else if (!f.open || peopleFiltered || !has(f.groups, x.group)) continue;
      const m = byDay.get(x.d) ?? new Map<string, Line>(); byDay.set(x.d, m);
      const k = `${x.backup ? 1 : 0}|${String(x.start).padStart(4, "0")}|${x.site}|${x.name}`;
      const l = m.get(k) ?? { key: k, name: x.name, site: x.site, cat: x.cat, start: x.start, end: x.end, backup: x.backup, people: [], open: 0, groups: new Set<string>(), posted: new Map<string, string>() };
      l.groups.add(x.group);
      if (x.pid && x.posted !== undefined) l.posted.set(x.pid, x.posted);
      if (x.pid) { l.people.push(x.pid); shown++; if (!x.backup && !x.nc) counts.set(x.pid, (counts.get(x.pid) ?? 0) + 1); } else l.open++;
      m.set(k, l);
    }
    for (const m of byDay.values()) for (const l of m.values()) l.people.sort((a, b) => (person.get(a)?.name ?? "").localeCompare(person.get(b)?.name ?? ""));
    return { byDay, shown, counts };
  }, [data.shifts, f]);   // eslint-disable-line react-hooks/exhaustive-deps
  const total = data.shifts.filter((x) => x.pid).length;
  const linesOf = (d: string) => [...(byDay.get(d)?.values() ?? [])].sort((a, b) => Number(a.backup) - Number(b.backup) || a.key.localeCompare(b.key));

  const hlColor = (pid: string) => { const i = f.hl.indexOf(pid); return i < 0 ? null : HL[i % HL.length]; };
  const toggleHl = (pid: string) => set({ hl: f.hl.includes(pid) ? f.hl.filter((x) => x !== pid) : [...f.hl, pid].slice(-HL.length) });
  const toggle = (key: "cats" | "shifts" | "roles" | "groups" | "people", v: string, all: string[]) => {
    const cur = f[key].length ? f[key] : all;                   // nothing chosen means everything
    const next = cur.includes(v) ? cur.filter((x) => x !== v) : [...cur, v];
    set({ [key]: next.length === all.length ? [] : next } as Partial<CalFilters>);
  };
  const isOn = (key: "cats" | "shifts" | "roles" | "groups" | "people", v: string) => !f[key].length || f[key].includes(v);
  const anyFilter = !!f.site || f.cats.length + f.shifts.length + f.roles.length + f.groups.length + f.people.length > 0 || !f.open || f.posted;

  // whole weeks, Monday to Sunday, around the dates shown
  const first = plus(data.from, -dowOf(data.from)), last = plus(data.to, 6 - dowOf(data.to));
  const weeks: string[][] = [];
  for (let d = first; d <= last; d = plus(d, 7)) weeks.push(Array.from({ length: 7 }, (_, i) => plus(d, i)));
  const inside = (d: string) => d >= data.from && d <= data.to;

  const name = (pid: string, long = false) => {
    const p = person.get(pid); if (!p) return null;
    const c = hlColor(pid);
    return (
      <button key={pid} type="button" onClick={() => toggleHl(pid)} data-person={pid} data-hl={c ? "1" : undefined}
        title={`${p.name}, ${p.role}${multiGroup ? ` (${p.group})` : ""}. Click to ${c ? "stop highlighting" : "highlight"}.`}
        className={cn("rounded-sm px-0.5 text-left hover:underline", c && "font-semibold text-white hover:no-underline")} style={c ? { background: c } : undefined}>
        {long ? p.name.split(", ").reverse().join(" ") : p.short}
      </button>
    );
  };
  const lineEl = (l: Line, big = false) => {
    const c = cat.get(l.cat)?.color ?? "#64748b";
    const lit = l.people.some((p) => f.hl.includes(p));
    return (
      <li key={l.key} data-shift={l.name} data-site={l.site} data-backup={l.backup || undefined}
        className={cn("mb-px break-words rounded-sm border-l-[3px] px-1 py-px transition-opacity", big && "py-1", f.fade && f.hl.length > 0 && !lit && "opacity-30")}
        style={{ borderLeftColor: l.backup ? "#7c3aed" : c, background: l.backup ? "#f5f3ff" : tint(c, cat.get(l.cat)?.night ? 22 : 12) }}>
        <span className="font-semibold">
          {(multiSite && !f.site) && <span className="mr-0.5 font-normal text-muted">{l.site}</span>}
          {l.backup && !/backup/i.test(l.name) ? `Backup ${l.name}` : l.name}
        </span>
        {big && <span className="ml-1 text-muted tabular-nums">{hhmm(l.start)}–{hhmm(l.end)}</span>}{" "}
        <span>
          {l.people.map((p, j) => <span key={p}>{j ? ", " : ""}{name(p, big)}{l.posted.has(p) && <span className="font-bold text-amber-700" data-posted={p}
            title={`Posted to the group: willing to trade${l.posted.get(p) ? `. "${l.posted.get(p)}"` : ""}`} aria-label="posted shift">*</span>}</span>)}
          {l.open > 0 && <span className="font-semibold text-red-700" data-open={l.open}>{l.people.length ? ", " : ""}{l.open > 1 ? `${l.open} open` : "OPEN"}</span>}
        </span>
      </li>
    );
  };

  const chip = (on: boolean, label: React.ReactNode, click: () => void, extra?: Record<string, string>, dot?: string) => (
    <button type="button" onClick={click} aria-pressed={on} {...extra}
      className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs", on ? "border-brand bg-brand-soft font-medium text-brand-dark" : "border-line bg-white text-muted hover:border-slate-400")}>
      {dot && <span className="h-2.5 w-2.5 rounded-sm" style={{ background: dot }} />}{label}
    </button>
  );
  const seg = (items: { key: string; label: string; href: string; on: boolean; testid?: string }[], label: string) => (
    <div role="group" aria-label={label} className="inline-flex overflow-hidden rounded-md border border-line bg-white text-sm">
      {items.map((x, i) => (
        <Link key={x.key} href={x.href} aria-current={x.on ? "true" : undefined} data-testid={x.testid}
          className={cn("px-3 py-1.5", i && "border-l border-line", x.on ? "bg-brand font-medium text-white" : "hover:bg-surface")}>{x.label}</Link>
      ))}
    </div>
  );
  // (25 Dec 2026) shifts, roles, people and highlights are each a dropdown of tick boxes; nothing ticked = all (for
  // highlights, no one). Highlights keep their colours, at most HL.length at once.
  const listPicker = (title: string, key: "shifts" | "roles" | "people" | "hl", all: { v: string; label: string }[], testid: string) => {
    const q = pq[key] ?? "";
    const searchable = key === "people" || key === "hl" || all.length > 12;
    const vis = searchable ? all.filter((x) => x.label.toLowerCase().includes(q.toLowerCase())) : all;
    const chosen = f[key];
    const n = chosen.length;
    const flip = (v: string) => key === "hl" ? toggleHl(v) : set({ [key]: chosen.includes(v) ? chosen.filter((y) => y !== v) : [...chosen, v] } as Partial<CalFilters>);
    const summary = key === "hl" ? (n ? `${n} highlighted` : "choose people") : n ? (n === 1 ? (all.find((x) => x.v === chosen[0])?.label ?? "1 chosen") : `${n} chosen`) : "all";
    return (
      <details className="relative" data-testid={testid}>
        <summary className={cn("cursor-pointer list-none rounded-md border px-2.5 py-1 text-xs", n ? "border-brand bg-brand-soft font-medium text-brand-dark" : "border-line bg-white")}>
          {title}: {summary} ▾
        </summary>
        <div className="absolute z-20 mt-1 max-h-80 w-72 overflow-auto rounded-md border border-line bg-white p-2 shadow-lg">
          {searchable && <input value={q} onChange={(e) => setPq((x) => ({ ...x, [key]: e.target.value }))} placeholder="Search names" aria-label={key === "people" ? "Search people" : `Search ${title.toLowerCase()}`} className="mb-2 w-full rounded border border-line px-2 py-1 text-sm" />}
          <div className="mb-1 flex gap-3 text-xs"><button type="button" className="text-brand hover:underline" onClick={() => set({ [key]: [] } as Partial<CalFilters>)}>{key === "hl" ? "Clear" : "All"}</button></div>
          {vis.map((x) => {
            const c = key === "hl" ? hlColor(x.v) : null;
            return (
              <label key={x.v} className="flex items-center gap-2 py-0.5 text-sm">
                <input type="checkbox" checked={chosen.includes(x.v)} onChange={() => flip(x.v)} />
                {c && <span className="h-2.5 w-2.5 rounded-full" style={{ background: c }} />}
                {x.label}
              </label>
            );
          })}
          {!vis.length && <p className="text-sm text-muted">No one matches.</p>}
          {key === "hl" && <p className="mt-1 text-xs text-muted">Up to {HL.length} at once, each in its own colour.</p>}
        </div>
      </details>
    );
  };

  const nothingPublished = !data.intervals.length;
  return (
    <div className="space-y-3">
      {/* what and when */}
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        {seg([
          { key: "group", label: "My group", href: where({ view: "group" }), on: data.view === "group", testid: "view-group" },
          { key: "system", label: "Whole system", href: where({ view: "system" }), on: data.view === "system", testid: "view-system" },
        ], "Whose schedule")}
        {seg([
          { key: "month", label: "Month", href: where({ mode: "month", m: data.month }), on: data.mode === "month", testid: "mode-month" },
          { key: "interval", label: "Interval", href: where({ mode: "interval" }), on: data.mode === "interval", testid: "mode-interval" },
        ], "Range")}
        {data.mode === "month" ? (
          <div className="flex items-center gap-1">
            <Link href={prevHref + filterSuffix(filterQs)} className="rounded-md border border-line bg-white px-2 py-1 text-sm hover:bg-surface" aria-label="Previous month" data-testid="prev">‹</Link>
            <span className="min-w-36 text-center text-base font-semibold" data-testid="range-title">{monthLabel}</span>
            <Link href={nextHref + filterSuffix(filterQs)} className="rounded-md border border-line bg-white px-2 py-1 text-sm hover:bg-surface" aria-label="Next month" data-testid="next">›</Link>
            {data.month !== data.today.slice(0, 7) && <Link href={where({ m: data.today.slice(0, 7) })} className="ml-1 text-sm text-brand hover:underline">This month</Link>}
          </div>
        ) : data.intervals.length ? (
          <select aria-label="Interval" value={data.interval?.id} data-testid="interval-select" className="rounded-md border border-line bg-white px-2 py-1.5 text-sm"
            onChange={(e) => router.push(where({ iv: e.target.value }))}>
            {data.intervals.map((i) => <option key={i.id} value={i.id}>{i.label} ({nice(i.from)} – {nice(i.to)})</option>)}
          </select>
        ) : null}
        <button type="button" onClick={() => window.print()} className="ml-auto rounded-md border border-line bg-white px-3 py-1.5 text-sm hover:bg-surface">Print</button>
      </div>

      {nothingPublished ? (
        <p className="rounded-md border border-line bg-white px-4 py-6 text-sm text-muted" data-testid="nothing-published">
          No schedules have been published {data.view === "system" ? "in this system" : "in this group"} yet. Published schedules show here for everyone in the {data.view}.
        </p>
      ) : (
        <>
          {/* filters (folded away on phones until asked for) */}
          <button type="button" onClick={() => setShowFilters((x) => !x)} aria-expanded={showFilters} data-testid="filters-toggle"
            className="rounded-md border border-line bg-white px-3 py-1.5 text-sm md:hidden print:hidden">
            {showFilters ? "Hide filters" : "Filters and highlights"}{anyFilter || f.hl.length ? ` (${[anyFilter && "filtered", f.hl.length && `${f.hl.length} highlighted`].filter(Boolean).join(", ")})` : ""}
          </button>
          <div className={cn("space-y-2 rounded-md border border-line bg-white p-3 print:hidden", !showFilters && "hidden md:block")} data-testid="filters">
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-20 text-xs font-medium text-muted">Hospital</span>
              {chip(!f.site, "All", () => set({ site: "" }), { "data-testid": "site-all" })}
              {data.sites.map((x) => chip(f.site === x.code, <span title={x.name}>{x.code}</span>, () => set({ site: f.site === x.code ? "" : x.code }), { "data-testid": `site-${x.code}` }))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-20 text-xs font-medium text-muted">Shift type</span>
              {data.cats.map((c) => chip(isOn("cats", c.name), c.name, () => toggle("cats", c.name, data.cats.map((x) => x.name)), { "data-testid": `cat-${c.name}` }, c.color))}
              <span className="mx-1 h-4 border-l border-line" />
              {listPicker("Shifts", "shifts", data.shiftNames.map((n) => ({ v: n, label: n })), "shift-picker")}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-20 text-xs font-medium text-muted">People</span>
              {listPicker("Roles", "roles", data.roles.map((r) => ({ v: r, label: r })), "role-picker")}
              {multiGroup && <><span className="mx-1 h-4 border-l border-line" />{data.groups.map((g) => chip(isOn("groups", g.name), g.name, () => toggle("groups", g.name, data.groups.map((x) => x.name)), { "data-testid": `group-${g.name}` }))}</>}
              <span className="mx-1 h-4 border-l border-line" />
              {listPicker("Only these people", "people", data.people.map((p) => ({ v: p.id, label: `${p.name}${multiGroup ? ` (${p.group})` : ""}` })), "people-picker")}
              <label className="ml-1 inline-flex items-center gap-1.5 text-xs"><input type="checkbox" checked={f.open} onChange={(e) => set({ open: e.target.checked })} data-testid="show-open" />Open shifts</label>
              {data.posting && chip(f.posted, <span title="Only shifts someone has posted to the group (marked *): they would trade it">Posted shifts *</span>, () => set({ posted: !f.posted }), { "data-testid": "posted-filter" })}
              {anyFilter && <button type="button" onClick={() => set({ site: "", cats: [], shifts: [], roles: [], groups: [], people: [], open: true, posted: false })} className="ml-auto text-xs text-brand hover:underline" data-testid="clear-filters">Clear filters</button>}
            </div>
            <div className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
              <span className="w-20 text-xs font-medium text-muted">Highlight</span>
              {listPicker("Highlight", "hl", data.people.map((p) => ({ v: p.id, label: `${p.name}${multiGroup ? ` (${p.group})` : ""}` })), "highlight-picker")}
              {data.me && person.has(data.me) && !f.hl.includes(data.me) && <button type="button" onClick={() => toggleHl(data.me!)} className="text-xs text-brand hover:underline" data-testid="highlight-me">My shifts</button>}
              {f.hl.map((pid) => (
                <span key={pid} className="inline-flex items-center gap-1 rounded-full py-0.5 pl-2.5 pr-1 text-xs font-medium text-white" style={{ background: hlColor(pid)! }} data-testid="hl-chip">
                  {person.get(pid)?.short ?? "?"} · {counts.get(pid) ?? 0} shift{counts.get(pid) === 1 ? "" : "s"}
                  <button type="button" onClick={() => toggleHl(pid)} aria-label={`Stop highlighting ${person.get(pid)?.name}`} className="rounded-full px-1 hover:bg-white/25">×</button>
                </span>
              ))}
              {f.hl.length > 0 && <label className="inline-flex items-center gap-1.5 text-xs"><input type="checkbox" checked={f.fade} onChange={(e) => set({ fade: e.target.checked })} data-testid="fade" />Fade everyone else</label>}
              {!f.hl.length && <span className="text-xs text-muted">or click any name in the calendar</span>}
            </div>
          </div>

          <p className="text-xs text-muted print:hidden" data-testid="summary">
            {data.mode === "interval" && data.interval ? `${data.interval.label}, ${nice(data.from)} – ${nice(data.to)}. ` : ""}
            Showing {shown} of {total} assigned shifts{f.site ? ` at ${f.site}` : ""}.{!total && " Nothing has been published for these dates."}
          </p>
          <h2 className="hidden text-base font-semibold print:block">
            {data.view === "system" ? "Whole system" : data.groups[0]?.name}{f.site ? `, ${f.site}` : ""}: {data.mode === "month" ? monthLabel : `${data.interval?.label}, ${nice(data.from)} – ${nice(data.to)}`}
          </h2>

          {/* the calendar (wide screens and print) */}
          <div className="hidden overflow-x-auto md:block print:block" data-testid="calendar">
            <table className="w-full min-w-[980px] table-fixed border-collapse text-[11.5px] leading-[1.35] print:min-w-0 print:text-[7.5px] print:leading-[1.2]">
              <thead><tr>{DOW.map((d, i) => <th key={d} className={cn("border border-line bg-surface px-2 py-1 text-left text-xs font-semibold text-muted", i >= 5 && "bg-slate-100")}>{d}</th>)}</tr></thead>
              <tbody>
                {weeks.map((week) => (
                  <tr key={week[0]} className="break-inside-avoid">
                    {week.map((d, i) => {
                      const dt = day(d), lines = inside(d) ? linesOf(d) : [];
                      const label = dt.getUTCDate() === 1 || d === data.from ? `${MON[dt.getUTCMonth()]} ${dt.getUTCDate()}` : String(dt.getUTCDate());
                      return (
                        <td key={d} data-date={d} className={cn("h-24 border border-line p-0 align-top print:h-auto", !inside(d) && "bg-slate-50", inside(d) && i >= 5 && "bg-slate-50/60")}>
                          <div className={cn("flex items-baseline justify-between px-1.5 pt-1", !inside(d) && "text-slate-300")}>
                            <span className={cn("text-xs font-semibold", d === data.today && "rounded bg-brand px-1 text-white")} data-testid="cal-date">{label}</span>
                          </div>
                          {inside(d) && <ul className="px-1 pb-1 pt-0.5">{lines.map((l) => lineEl(l))}</ul>}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* phones: one day after another */}
          <ol className="space-y-3 md:hidden print:hidden" data-testid="day-list">
            {weeks.flat().filter(inside).map((d) => {
              const lines = linesOf(d);
              if (!lines.length) return null;
              return (
                <li key={d} data-date={d}>
                  <div className={cn("mb-1 text-sm font-semibold", d === data.today && "text-brand")}>{nice(d)}{d === data.today ? " (today)" : ""}</div>
                  <ul className="text-[13px] leading-snug">{lines.map((l) => lineEl(l, true))}</ul>
                </li>
              );
            })}
            {!shown && <li className="text-sm text-muted">No shifts match.</li>}
          </ol>
        </>
      )}
    </div>
  );
}

function filterSuffix(q: URLSearchParams) {
  const s = q.toString();
  return s ? `&${s}` : "";
}
