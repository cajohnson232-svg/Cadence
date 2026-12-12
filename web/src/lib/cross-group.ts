// People in more than one group (12 Dec 2026). A person is in several groups of a system when each group has a
// participant with the same email address. When one group generates a schedule, the shifts those people already have
// in another group's PUBLISHED schedule for the same dates can be given to the engine as fixed shifts ("external"):
// the person is kept off those days, with the rest needed around them, and they count toward days in a row, hours in
// 7 days and a day off in 7. They never count as this group's shifts. The administrator chooses, each run.
import { db } from "./db";
import { addDays, dayDiff } from "./util";

export type OtherGroupShift = { resident: string; day: number; start: string; hours: number; name: string; group: string; night: boolean; counts_as_previous_day: boolean };
export type OtherGroups = {
  external: OtherGroupShift[];
  people: { id: string; name: string; groups: { name: string; shifts: number }[] }[];
  groups: { id: string; name: string; shifts: number; people: number }[];
  drafts: string[];        // groups with a finished draft for these dates that is not published (not used)
  otherZone: string[];     // groups in another time zone (not used: shift times would not line up)
};

const EMPTY: OtherGroups = { external: [], people: [], groups: [], drafts: [], otherZone: [] };
const day0 = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** What the other groups of this interval's system have already published for the people in this interval. Covers the
 *  interval and the 7 days before it (for rest and the 7-day limits). Only groups in the same time zone. */
export async function otherGroupShifts(intervalId: string): Promise<OtherGroups> {
  const iv = await db.interval.findUnique({ where: { id: intervalId }, include: { program: true } });
  if (!iv) return EMPTY;
  const from = addDays(iv.startDate, -7), n = dayDiff(iv.startDate, iv.endDate) + 1;
  const assigned = await db.participant.findMany({
    where: { programId: iv.programId, archivedAt: null, assignments: { some: { startDate: { lte: iv.endDate }, endDate: { gte: iv.startDate } } } },
    select: { id: true, email: true, firstName: true, lastName: true },
  });
  if (!assigned.length) return EMPTY;
  const byEmail = new Map(assigned.map((p) => [p.email.trim().toLowerCase(), p]));
  const others = await db.program.findMany({ where: { systemId: iv.program.systemId, id: { not: iv.programId }, archivedAt: null }, select: { id: true, name: true, timezone: true } });
  const sameZone = others.filter((g) => g.timezone === iv.program.timezone);
  const otherZone = others.filter((g) => g.timezone !== iv.program.timezone).map((g) => g.name);
  if (!sameZone.length) return { ...EMPTY, otherZone };
  const twins = (await db.participant.findMany({ where: { programId: { in: sameZone.map((g) => g.id) }, archivedAt: null }, select: { id: true, email: true, programId: true } }))
    .filter((p) => byEmail.has(p.email.trim().toLowerCase()));
  if (!twins.length) return { ...EMPTY, otherZone };
  const mine = new Map(twins.map((t) => [t.id, byEmail.get(t.email.trim().toLowerCase())!]));
  const groupName = new Map(sameZone.map((g) => [g.id, g.name]));

  const overlapping = { programId: { in: [...new Set(twins.map((t) => t.programId))] }, startDate: { lte: iv.endDate }, endDate: { gte: from } };
  const [published, draftRows] = await Promise.all([
    db.schedule.findMany({ where: { status: "PUBLISHED", interval: overlapping }, select: { id: true, interval: { select: { programId: true } } } }),
    db.schedule.findMany({ where: { status: "DRAFT", runStatus: "DONE", interval: overlapping, shifts: { some: { participantId: { in: twins.map((t) => t.id) } } } }, select: { interval: { select: { programId: true } } } }),
  ]);
  const rows = published.length ? await db.scheduledShift.findMany({
    where: { scheduleId: { in: published.map((p) => p.id) }, participantId: { in: twins.map((t) => t.id) }, backup: false, dutyDate: { gte: from, lte: iv.endDate } },
    include: { category: { select: { isNight: true } }, schedule: { select: { interval: { select: { programId: true } } } } }, orderBy: { startsAt: "asc" },
  }) : [];

  const external: OtherGroupShift[] = [];
  const per = new Map<string, Map<string, number>>();           // our participant -> group -> shifts
  for (const r of rows) {
    const me = mine.get(r.participantId!)!, g = groupName.get(r.schedule.interval.programId) ?? "another group";
    const d0 = day0(r.startsAt), day = dayDiff(iv.startDate, d0);
    if (day < -7 || day >= n) continue;
    external.push({ resident: me.id, day, start: r.startsAt.toISOString().slice(11, 16), hours: (r.endsAt.getTime() - r.startsAt.getTime()) / 3600000,
      name: r.name, group: g, night: r.category.isNight, counts_as_previous_day: r.dutyDate < d0 });
    const m = per.get(me.id) ?? new Map<string, number>();
    m.set(g, (m.get(g) ?? 0) + 1);
    per.set(me.id, m);
  }
  const people = [...per.entries()].map(([id, m]) => {
    const p = assigned.find((x) => x.id === id)!;
    return { id, name: `${p.firstName} ${p.lastName}`, groups: [...m.entries()].map(([name, shifts]) => ({ name, shifts })) };
  }).sort((a, b) => a.name.localeCompare(b.name));
  const groups = sameZone.map((g) => ({ id: g.id, name: g.name, shifts: external.filter((e) => e.group === g.name).length,
    people: people.filter((p) => p.groups.some((x) => x.name === g.name)).length })).filter((g) => g.shifts);
  const usedGroups = new Set(published.map((p) => p.interval.programId));
  const drafts = [...new Set(draftRows.map((d) => d.interval.programId).filter((pid) => !usedGroups.has(pid)).map((pid) => groupName.get(pid) ?? ""))].filter(Boolean);
  return { external, people, groups, drafts, otherZone };
}

/** For a run started from an earlier one (Optimize, an AI fix): make the same choice that run made, with what is
 *  published now. Undefined when that run had nobody in another group. */
export function sameOtherGroups(snapshot: unknown): boolean | undefined {
  const o = (snapshot as { _other_groups?: { used?: boolean } } | null)?._other_groups;
  return o ? !!o.used : undefined;
}
