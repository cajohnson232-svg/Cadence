// The Equity Dashboard's numbers: one person's worked shifts over their whole residency, by shift type and by shift at
// each institution, against everyone with the same graduation year (mean, median and mode). Counted from published
// schedules only (backup days are on call, not worked, and are left out). One person in several groups of a system is one
// person (the same email), and institutions with the same short code count as one, as everywhere else in Cadence.
import { db } from "./db";

export type EquityScope = { programIds: string[]; label: string };
export type Worked = { date: string; name: string; category: string; institution: string; group: string; interval: string; hours: number; personKey: string };
export type Stat = { mean: number; median: number; mode: number[] };
export type Line = { key: string; label: string; group?: string; count: number; pct: number; dates: string[]; cohortPct: Stat | null; cohortCount: Stat | null };
export type EquityPerson = { key: string; name: string; email: string; graduationYear: number | null; groups: string[] };

const round = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;

/** Mean, median and mode of a list (the mode: every most frequent value, rounded to whole numbers first; none when no
 *  value repeats). */
export function stats(xs: number[], modeDigits = 0): Stat | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b), n = s.length;
  const median = n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
  const freq = new Map<number, number>();
  for (const x of s) { const k = round(x, modeDigits); freq.set(k, (freq.get(k) ?? 0) + 1); }
  const top = Math.max(...freq.values());
  const mode = top > 1 ? [...freq.entries()].filter(([, c]) => c === top).map(([v]) => v).sort((a, b) => a - b) : [];
  return { mean: round(s.reduce((a, b) => a + b, 0) / n, 2), median: round(median, 2), mode };
}

/** Everyone in the scope, one entry per person (by email). */
export async function equityPeople(scope: EquityScope): Promise<EquityPerson[]> {
  const ps = await db.participant.findMany({ where: { programId: { in: scope.programIds } }, include: { program: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }] });
  const by = new Map<string, EquityPerson>();
  for (const p of ps) {
    const key = p.email.toLowerCase();
    const e = by.get(key) ?? { key, name: `${p.lastName}, ${p.firstName}`, email: key, graduationYear: null, groups: [] };
    e.graduationYear = Math.max(e.graduationYear ?? 0, p.graduationYear ?? 0) || null;
    if (!e.groups.includes(p.program.name)) e.groups.push(p.program.name);
    by.set(key, e);
  }
  return [...by.values()];
}

/** The worked shifts of some people (by email), from published schedules in the scope, up to a date (null: all). */
export async function workedShifts(scope: EquityScope, emails: string[], through: Date | null): Promise<Worked[]> {
  if (!emails.length) return [];
  const rows = await db.scheduledShift.findMany({
    where: { backup: false, NOT: { shift: { is: { countsTowardTotal: false } } },          // an exam is not a shift worked here
      participant: { email: { in: emails, mode: "insensitive" }, programId: { in: scope.programIds } },
      schedule: { status: "PUBLISHED", interval: { programId: { in: scope.programIds } } }, ...(through ? { dutyDate: { lte: through } } : {}) },
    select: { dutyDate: true, name: true, startsAt: true, endsAt: true, category: { select: { name: true } }, institution: { select: { name: true, shortCode: true } },
      participant: { select: { email: true } }, schedule: { select: { interval: { select: { name: true, program: { select: { name: true } } } } } } },
    orderBy: [{ dutyDate: "asc" }, { startsAt: "asc" }],
  });
  return rows.map((r) => ({
    date: r.dutyDate.toISOString().slice(0, 10), name: r.name, category: r.category.name,
    institution: r.institution.shortCode ? `${r.institution.name} (${r.institution.shortCode})` : r.institution.name,
    group: r.schedule.interval.program.name, interval: r.schedule.interval.name, hours: (r.endsAt.getTime() - r.startsAt.getTime()) / 3600000,
    personKey: r.participant!.email.toLowerCase(),
  }));
}

/** One person's lines (count, share, dates) for some grouping of their shifts, with the cohort's statistics for each:
 *  each cohort member's share (and count) of that line, members with no shifts at all left out. */
export function lines(mine: Worked[], cohort: Map<string, Worked[]>, keyOf: (w: Worked) => string, labelOf: (k: string) => { label: string; group?: string }): Line[] {
  const members = [...cohort.values()].filter((ws) => ws.length);
  const keys = new Set([...mine.map(keyOf), ...members.flatMap((ws) => ws.map(keyOf))]);
  const total = mine.length;
  return [...keys].map((key) => {
    const hit = mine.filter((w) => keyOf(w) === key);
    const pcts = members.map((ws) => (100 * ws.filter((w) => keyOf(w) === key).length) / ws.length);
    const counts = members.map((ws) => ws.filter((w) => keyOf(w) === key).length);
    return { key, ...labelOf(key), count: hit.length, pct: total ? round((100 * hit.length) / total, 1) : 0, dates: hit.map((w) => w.date),
      cohortPct: stats(pcts), cohortCount: stats(counts) };
  });
}

export async function equityReport(scope: EquityScope, personKey: string, through: Date | null) {
  const people = await equityPeople(scope);
  const me = people.find((p) => p.key === personKey);
  if (!me) return null;
  const cohortPeople = me.graduationYear ? people.filter((p) => p.graduationYear === me.graduationYear) : [me];
  const worked = await workedShifts(scope, cohortPeople.map((p) => p.key), through);
  const cohort = new Map<string, Worked[]>(cohortPeople.map((p) => [p.key, []]));
  for (const w of worked) cohort.get(w.personKey)?.push(w);
  const mine = cohort.get(me.key) ?? [];
  const sep = "\u0000";
  const byType = lines(mine, cohort, (w) => w.category, (k) => ({ label: k })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const byPlace = lines(mine, cohort, (w) => w.institution + sep + w.name, (k) => { const [i, n] = k.split(sep); return { label: n, group: i }; })
    .sort((a, b) => (a.group ?? "").localeCompare(b.group ?? "") || b.count - a.count || a.label.localeCompare(b.label));
  const byInstitution = lines(mine, cohort, (w) => w.institution, (k) => ({ label: k })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
  const totals = stats([...cohort.values()].filter((ws) => ws.length).map((ws) => ws.length));
  return { me, cohortSize: [...cohort.values()].filter((ws) => ws.length).length, cohortPeople: cohortPeople.length, mine, byType, byPlace, byInstitution, totals,
    hours: round(mine.reduce((a, w) => a + w.hours, 0), 1) };
}
