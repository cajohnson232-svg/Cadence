// The Equity Dashboard's spreadsheet view: everyone in the scope at once, for the dates an administrator chooses, listed
// by graduation year and alphabetically within the year. Three summaries (by shift type, by shift at each institution, by
// institution) and one person's full record, with each class's mean and standard deviation. The same numbers feed the
// page and the Excel download (lib/equity-xlsx.ts). Counted as on the dashboard: published schedules only, backup days
// left out, one person in several groups of a system is one person (by email).
import { equityPeople, stats, workedShifts, type EquityPerson, type EquityScope, type Stat, type Worked } from "./equity";

export type Kind = "type" | "place" | "institution";
/** One column of a summary: a shift type, a shift at an institution, or an institution. */
export type Col = { key: string; label: string; group?: string };
export type Cell = { count: number; pct: number };
export type Row = EquityPerson & { total: number; hours: number; cells: Record<Kind, Record<string, Cell>> };
/** A class's statistics for one column, over the members who have shifts in the dates chosen. */
export type ClassStat = { pct: Stat | null; count: Stat | null };
export type ClassBlock = { year: number | null; rows: Row[]; members: number; total: Stat | null; hours: Stat | null; cols: Record<Kind, Record<string, ClassStat>> };
export type EquityTable = {
  scope: EquityScope; from: string | null; to: string | null; cols: Record<Kind, Col[]>; classes: ClassBlock[]; shifts: Worked[];
};

const SEP = "\u0000";
const round = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;
export const keyOf: Record<Kind, (w: Worked) => string> = {
  type: (w) => w.category,
  place: (w) => w.institution + SEP + w.name,
  institution: (w) => w.institution,
};
export const KIND_LABEL: Record<Kind, string> = { type: "Shift type", place: "Shift at each institution", institution: "Institution" };
/** Is a value outside the class mean ± 1 SD? (Never for a class too small to have statistics.) */
export const outsideBand = (v: number, s: Stat | null | undefined) => !!s && (v < s.lo - 1e-9 || v > s.hi + 1e-9);

/** Last name, then first name (the stored "Last, First" sorts that way), case and accents ignored. */
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "en", { sensitivity: "base" });

export async function equityTable(scope: EquityScope, from: Date | null, to: Date | null): Promise<EquityTable> {
  const people = await equityPeople(scope);
  const shifts = await workedShifts(scope, people.map((p) => p.key), to, from);
  const mine = new Map<string, Worked[]>(people.map((p) => [p.key, []]));
  for (const w of shifts) mine.get(w.personKey)?.push(w);

  // the columns: shift types in their categories' order, institutions alphabetically, each institution's shifts by name
  const catOrder = new Map<string, number>();
  for (const w of shifts) catOrder.set(w.category, Math.min(catOrder.get(w.category) ?? 1e9, w.catOrder));
  const types = [...catOrder.keys()].sort((a, b) => catOrder.get(a)! - catOrder.get(b)! || a.localeCompare(b));
  const insts = [...new Set(shifts.map((w) => w.institution))].sort((a, b) => a.localeCompare(b));
  const places = [...new Set(shifts.map(keyOf.place))].map((k) => { const [i, n] = k.split(SEP); return { key: k, label: n, group: i }; })
    .sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
  const cols: Record<Kind, Col[]> = { type: types.map((t) => ({ key: t, label: t })), place: places, institution: insts.map((i) => ({ key: i, label: i })) };

  const rows: Row[] = people.map((p) => {
    const ws = mine.get(p.key) ?? [];
    const cells = {} as Record<Kind, Record<string, Cell>>;
    for (const kind of ["type", "place", "institution"] as Kind[]) {
      cells[kind] = {};
      for (const c of cols[kind]) {
        const n = ws.filter((w) => keyOf[kind](w) === c.key).length;
        cells[kind][c.key] = { count: n, pct: ws.length ? round((100 * n) / ws.length, 1) : 0 };
      }
    }
    return { ...p, total: ws.length, hours: round(ws.reduce((a, w) => a + w.hours, 0), 1), cells };
  });

  // classes: by graduation year (earliest first), people without one last; alphabetical within each
  const years = [...new Set(rows.map((r) => r.graduationYear))].sort((a, b) => (a ?? 1e9) - (b ?? 1e9));
  const classes: ClassBlock[] = years.map((year) => {
    const rs = rows.filter((r) => r.graduationYear === year).sort(byName);
    const members = rs.filter((r) => r.total > 0);          // the class statistics: members with shifts in these dates
    const cs = {} as Record<Kind, Record<string, ClassStat>>;
    for (const kind of ["type", "place", "institution"] as Kind[]) {
      cs[kind] = {};
      for (const c of cols[kind]) {
        cs[kind][c.key] = year === null ? { pct: null, count: null }
          : { pct: stats(members.map((r) => r.cells[kind][c.key].pct)), count: stats(members.map((r) => r.cells[kind][c.key].count)) };
      }
    }
    return { year, rows: rs, members: members.length, cols: cs,
      total: year === null ? null : stats(members.map((r) => r.total)), hours: year === null ? null : stats(members.map((r) => r.hours)) };
  });
  return { scope, from: from ? from.toISOString().slice(0, 10) : null, to: to ? to.toISOString().slice(0, 10) : null, cols, classes, shifts };
}

/** One person's record from a table: every line (type, institution, shift at each institution) with their class's
 *  statistics, and every shift they worked in the dates. */
export function personRecord(t: EquityTable, key: string) {
  for (const c of t.classes) {
    const row = c.rows.find((r) => r.key === key);
    if (!row) continue;
    const lines = (["type", "institution", "place"] as Kind[]).flatMap((kind) => t.cols[kind].map((col) => ({ kind, col, cell: row.cells[kind][col.key], stat: c.cols[kind][col.key] })));
    return { row, cls: c, lines, shifts: t.shifts.filter((w) => w.personKey === key) };
  }
  return null;
}
