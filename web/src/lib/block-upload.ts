// Bulk upload of a block schedule (26 Dec 2026): the "Cadence Bulk Upload Block Schedule" workbook gives each person's role in
// each interval and their vacations. It becomes the same plan the onboarding workbook makes (intervals, interval assignments
// and time off; lib/onboarding-import.ts), loaded into one group by its group or system administrator.
//
//   Block Schedule  row 1: "Interval Names & Dates", then one column per interval: "B1 (07/01/26-07/28/26)" (an interval of
//                   the group by name; the dates make it if it is new). Below "Names": a person in column A and their role
//                   in each interval's column ("Roles" left in a cell = nothing).
//   Vacation(s)     blocks of "Name:" and "Vacation 1:" ... "Vacation 4:" labels, each with its answer in the next column:
//                   a date range such as "07/14/26-07/20/26" (the year may be left off when the intervals make it clear).
import type { Cell } from "./prior-import";
import { dateOf, emptyPlan, norm, str, type Plan, type Sheet } from "./onboarding-import";

/** "Smith, Jane" → "Jane Smith"; anything else as given. */
export const personName = (t: string) => { const m = /^([^,]+),\s*(.+)$/.exec(t.trim()); return m ? `${m[2].trim()} ${m[1].trim()}` : t.trim().replace(/\s+/g, " "); };

const shortDate = (t: string, year: number | null): string | null => {
  const m = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?$/.exec(t.trim());
  if (!m) return dateOf(t);
  const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : year;
  if (!y) return null;
  return `${y}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
};

/** A date range cell: two dates ("07/14/26-07/20/26", "7/14 - 7/20", "2026-07-14 to 2026-07-20") or one date (a single day). */
export function datesOf(v: Cell | undefined, yearFor: (md: string) => number | null): { start: string; end: string } | null {
  if (v instanceof Date || typeof v === "number") { const d = dateOf(v); return d ? { start: d, end: d } : null; }
  const t = str(v);
  if (!t) return null;
  const parts = t.split(/\s*(?:to|through|thru|–|—|(?<=\d)\s*-\s*(?=\d{1,2}\/))\s*/i).filter(Boolean);
  if (parts.length > 2) return null;
  const md = (x: string) => { const m = /^(\d{1,2})\/(\d{1,2})/.exec(x.trim()); return m ? `${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}` : ""; };
  const a = shortDate(parts[0], yearFor(md(parts[0])));
  const b = parts[1] ? shortDate(parts[1], yearFor(md(parts[1]))) : a;
  if (!a || !b) return null;
  // a range written without years that crosses New Year (12/28-1/3): the end is in the next year
  if (b < a && !/\/\d{2,4}$/.test(parts[1] ?? "")) return { start: a, end: `${Number(b.slice(0, 4)) + 1}${b.slice(4)}` };
  return b < a ? null : { start: a, end: b };
}

export function readBlockSchedule(grids: Sheet[], knownIntervals: { name: string; start: string; end: string }[] = []): Plan {
  const by = (...names: string[]) => grids.find((g) => names.some((n) => g.name.trim().toLowerCase() === n));
  const plan = emptyPlan();
  const bad = (sheet: string, row: number | undefined, text: string) => plan.problems.push({ sheet, row, text });

  // Block Schedule: the header row has the intervals
  const sheet = by("block schedule", "block schedules", "schedule");
  const rows = sheet?.rows ?? [];
  const headAt = rows.findIndex((r) => norm(r?.[0]).startsWith("interval"));
  const cols: { i: number; name: string }[] = [];
  if (headAt >= 0) {
    (rows[headAt] ?? []).forEach((c, i) => {
      if (i === 0) return;
      const t = str(c);
      if (!t || /^b\d+\s*\(mm\/dd\/yy-mm\/dd\/yy\)$/i.test(t)) return;   // the template's untouched example headers
      const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(t);
      const name = (m ? m[1] : t).trim();
      if (!name) return;
      const range = m ? datesOf(m[2], () => null) : null;
      if (m && m[2].trim() && !range) bad("Block Schedule", headAt + 1, `${name}: the dates "${m[2]}" are not two dates such as 07/01/26-07/28/26.`);
      if (range) plan.intervals.push({ row: headAt + 1, name, start: range.start, end: range.end, requestsOpen: true, deadline: null });
      else if (!knownIntervals.some((k) => k.name.trim().toLowerCase() === name.toLowerCase()))
        bad("Block Schedule", headAt + 1, `${name}: not an interval of this group, and no dates were given to make it (write them like "${name} (07/01/26-07/28/26)").`);
      cols.push({ i, name });
    });
  } else if (sheet) bad("Block Schedule", undefined, "The first column's header (\"Interval Names & Dates\") was not found, so no roles were read.");

  for (let r = headAt + 1; headAt >= 0 && r < rows.length; r++) {
    const row = rows[r] ?? [];
    const who = str(row[0]);
    if (!who || /^names?:?$/i.test(who)) continue;
    let any = false;
    for (const c of cols) {
      const role = str(row[c.i]);
      if (!role || /^roles?$/i.test(role)) continue;
      plan.assignments.push({ row: r + 1, person: personName(who), interval: c.name, role, sites: [] });
      any = true;
    }
    if (!any) bad("Block Schedule", r + 1, `${who}: no role in any interval, so nothing was read for them.`);
  }

  // the year for a vacation written without one: the interval (from this file or the group) whose dates contain it
  const spans = [...plan.intervals, ...knownIntervals];
  const yearFor = (md: string) => {
    if (!md) return null;
    for (const s of spans) for (let y = Number(s.start.slice(0, 4)); y <= Number(s.end.slice(0, 4)); y++) {
      const d = `${y}-${md}`;
      if (d >= s.start && d <= s.end) return y;
    }
    return null;
  };

  // Vacation(s): label cells ("Name:", "Vacation 1:") with the answer in the next column, in blocks across and down
  const vac = by("vacation(s)", "vacations", "vacation");
  const vrows = vac?.rows ?? [];
  const width = Math.max(0, ...vrows.map((r) => r?.length ?? 0));
  for (let c = 0; c < width; c++) {
    let person: string | null = null;
    for (let r = 0; r < vrows.length; r++) {
      const label = norm(vrows[r]?.[c]).replace(/:$/, ""), answer = vrows[r]?.[c + 1];
      if (label === "name") { person = str(answer) ? personName(str(answer)) : null; continue; }
      if (!/^vacation\s*\d*$/.test(label) || !str(answer)) continue;
      if (!person) { bad("Vacation(s)", r + 1, `"${str(answer)}" has no name above it, so it was left out.`); continue; }
      const range = datesOf(answer, yearFor);
      if (!range) { bad("Vacation(s)", r + 1, `${person}: "${str(answer)}" is not a date range such as 07/14/26-07/20/26 (add the year if it is outside the intervals).`); continue; }
      plan.timeOff.push({ row: r + 1, person, start: range.start, end: range.end, kind: "VACATION", reason: null });
    }
  }

  if (!plan.assignments.length && !plan.timeOff.length && !plan.intervals.length)
    bad("Workbook", undefined, "Nothing was found to load. Use the Cadence Bulk Upload Block Schedule workbook: interval names and dates across the top of Block Schedule, people down column A, their roles in the cells, and vacations on Vacation(s).");
  return plan;
}
