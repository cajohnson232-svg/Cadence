// What the Calendar page shows: published shifts only, for one group or every group in the system, over a calendar
// month or one interval. Everyone in a system may see the whole system's published shifts (Cade, 8 Dec 2026).
// Hospitals are matched across groups by short code: every group's LBJ is one LBJ.
import { currentRoleIds, roleOnDate, rolesInSpan } from "@/lib/roles";
import type { Session } from "@/lib/auth";
import { db } from "@/lib/db";
import { categoryColors } from "@/lib/schedule-view";
import { addDays, parseYmd, ymd } from "@/lib/util";

export type CalView = "group" | "system";
export type CalMode = "month" | "interval";

/** One person on one shift (or an open place: pid null). Times are minutes after midnight on the duty date. */
export type CalShift = { d: string; start: number; end: number; name: string; site: string; cat: string; backup: boolean; pid: string | null; group: string;
  nc?: boolean; role?: string;     // nc: does not count toward anyone's shift total (an exam); role: the person's role that day
  posted?: string };               // (19 Dec 2026) the person on it posted it to the group: their note, or ""
export type CalPerson = { id: string; name: string; short: string; role: string; group: string };
export type CalData = {
  view: CalView; mode: CalMode;
  from: string; to: string;                      // the dates shown, inclusive
  month: string;                                 // YYYY-MM shown (month mode) or of the interval's start
  interval: { id: string; label: string } | null;
  intervals: { id: string; label: string; from: string; to: string }[];   // published intervals in view, newest first
  groups: { id: string; name: string }[];
  sites: { code: string; name: string }[];
  cats: { name: string; color: string; night: boolean }[];
  shiftNames: string[];
  roles: string[];
  people: CalPerson[];
  shifts: CalShift[];
  today: string;
  me: string | null;                             // the viewer's own participant id, if they have one
  posting: boolean;                              // some group in view lets participants post shifts
};

const minute = (d: Date) => d.getUTCHours() * 60 + d.getUTCMinutes();
const localToday = (tz: string) => new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
export const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
export const shiftMonth = (m: string, by: number) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + by, 1));
  return d.toISOString().slice(0, 7);
};

export async function loadCalendar(s: Session, sp: Record<string, string | undefined>): Promise<CalData> {
  const view: CalView = sp.view === "system" ? "system" : "group";
  const groups = view === "system"
    ? await db.program.findMany({ where: { systemId: s.systemId, archivedAt: null }, select: { id: true, name: true, timezone: true, allowPostedShifts: true }, orderBy: { name: "asc" } })
    : await db.program.findMany({ where: { id: s.programId }, select: { id: true, name: true, timezone: true, allowPostedShifts: true } });
  const ids = groups.map((g) => g.id);
  const today = localToday(groups.find((g) => g.id === s.programId)?.timezone ?? groups[0]?.timezone ?? "America/Chicago");
  const multi = groups.length > 1;
  const gname = new Map(groups.map((g) => [g.id, g.name]));
  const allowPost = new Set(groups.filter((g) => g.allowPostedShifts).map((g) => g.id));

  const ivs = await db.interval.findMany({
    where: { programId: { in: ids }, schedules: { some: { status: "PUBLISHED" } } },
    select: { id: true, name: true, programId: true, startDate: true, endDate: true }, orderBy: [{ startDate: "desc" }, { name: "asc" }],
  });
  const intervals = ivs.map((i) => ({ id: i.id, label: multi ? `${gname.get(i.programId)}: ${i.name}` : i.name, from: ymd(i.startDate), to: ymd(i.endDate) }));

  // the range: an interval, or a calendar month
  const mode: CalMode = sp.mode === "interval" ? "interval" : "month";
  let from: string, to: string, month: string, interval: CalData["interval"] = null;
  const chosen = mode === "interval" ? (intervals.find((i) => i.id === sp.iv)
    ?? intervals.find((i) => i.from <= today && today <= i.to)                                  // the one under way
    ?? [...intervals].filter((i) => i.from > today).sort((a, b) => a.from.localeCompare(b.from))[0]   // else the next
    ?? intervals[0]) : undefined;                                                                  // else the latest
  if (chosen) {
    interval = { id: chosen.id, label: chosen.label }; from = chosen.from; to = chosen.to; month = from.slice(0, 7);
  } else {
    month = /^\d{4}-\d{2}$/.test(sp.m ?? "") ? sp.m! : today.slice(0, 7);
    from = `${month}-01`; to = ymd(addDays(parseYmd(`${shiftMonth(month, 1)}-01`), -1));
  }

  const [rows, cats, everyone, asg, roleRows] = await Promise.all([
    db.scheduledShift.findMany({
      where: { schedule: { status: "PUBLISHED", interval: { programId: { in: ids } } }, dutyDate: { gte: parseYmd(from), lte: parseYmd(to) } },
      select: { dutyDate: true, startsAt: true, endsAt: true, name: true, backup: true, participantId: true, categoryId: true, shift: { select: { countsTowardTotal: true } }, postedAt: true, postedNote: true,
        institution: { select: { shortCode: true, name: true } },
        participant: { select: { firstName: true, lastName: true, programId: true } },
        schedule: { select: { interval: { select: { programId: true } } } } },
    }),
    db.shiftCategory.findMany({ where: { programId: { in: ids } }, select: { id: true, name: true, color: true, isNight: true, sortOrder: true, programId: true } }),
    // everyone who could be on these schedules, so a person can be chosen or highlighted in a month they don't work
    db.participant.findMany({ where: { programId: { in: ids }, archivedAt: null }, select: { id: true, firstName: true, lastName: true, programId: true } }),
    // roles are set per interval on assignments (16 Dec 2026): a person's role in this view, and on each shift's date
    db.assignment.findMany({ where: { programId: { in: ids } }, select: { participantId: true, roleId: true, startDate: true, endDate: true } }),
    db.role.findMany({ where: { programId: { in: ids } }, select: { id: true, name: true, level: true, archivedAt: true } }),
  ]);
  const roleById = new Map(roleRows.map((r) => [r.id, r]));
  const inView = rolesInSpan(asg, parseYmd(from), parseYmd(to)), now = currentRoleIds(asg);
  const roleIn = (pid: string) => roleById.get(inView.get(pid) ?? now.get(pid) ?? "") ?? { name: "No role", level: 9999 };

  // categories are each group's own; the calendar knows them by name, coloured as the first group that has one
  const colorOf = new Map<string, string>();
  for (const g of ids) for (const [id, c] of categoryColors(cats.filter((c) => c.programId === g))) colorOf.set(id, c);
  const catName = new Map(cats.map((c) => [c.id, c.name]));
  const catList = new Map<string, { name: string; color: string; night: boolean; order: number }>();
  for (const c of [...cats].sort((a, b) => a.sortOrder - b.sortOrder)) if (!catList.has(c.name)) catList.set(c.name, { name: c.name, color: colorOf.get(c.id)!, night: c.isNight, order: c.sortOrder });

  const sites = new Map<string, string>(), people = new Map<string, CalPerson & { level: number }>(), roles = new Map<string, number>();
  type P = { firstName: string; lastName: string; programId: string };
  const addRole = (r: { name: string; level: number }) => roles.set(r.name, Math.max(roles.get(r.name) ?? -1, r.level));
  const addPerson = (id: string, p: P) => {
    if (people.has(id)) return;
    const role = roleIn(id);
    people.set(id, { id, name: `${p.lastName}, ${p.firstName}`, short: `${p.firstName.slice(0, 1)}. ${p.lastName}`, role: role.name, group: gname.get(p.programId) ?? "", level: role.level });
    addRole(role);
  };
  // (26 Dec 2026) every role of the group(s) is offered in the Roles filter, held by someone in view or not
  for (const r of roleRows) if (!r.archivedAt) addRole(r);
  for (const p of everyone) addPerson(p.id, p);
  const shifts: CalShift[] = rows.map((r) => {
    const code = r.institution.shortCode.toUpperCase();
    if (!sites.has(code)) sites.set(code, r.institution.name);
    if (r.participant && r.participantId) addPerson(r.participantId, r.participant);   // archived since, still on the schedule
    const onDay = r.participantId ? roleById.get(roleOnDate(asg, r.participantId, r.dutyDate) ?? "") : undefined;   // their role that day
    if (onDay) addRole(onDay);
    return { d: ymd(r.dutyDate), ...(onDay ? { role: onDay.name } : {}), start: minute(r.startsAt), end: minute(r.endsAt), name: r.name, site: code, cat: catName.get(r.categoryId) ?? "",
      backup: r.backup, pid: r.participantId, group: gname.get(r.schedule.interval.programId) ?? "", ...(r.shift?.countsTowardTotal === false ? { nc: true } : {}),
      ...(r.postedAt && r.participantId && allowPost.has(r.schedule.interval.programId) ? { posted: r.postedNote ?? "" } : {}) };
  });

  return {
    view, mode, from, to, month, interval, intervals,
    groups: groups.map((g) => ({ id: g.id, name: g.name })),
    sites: [...sites].map(([code, name]) => ({ code, name })).sort((a, b) => a.code.localeCompare(b.code)),
    cats: [...catList.values()].sort((a, b) => a.order - b.order).map(({ name, color, night }) => ({ name, color, night })),
    shiftNames: [...new Set(shifts.map((x) => x.name))].sort((a, b) => a.localeCompare(b)),
    roles: [...roles].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([r]) => r),
    people: [...people.values()].sort((a, b) => a.name.localeCompare(b.name)).map(({ level: _l, ...p }) => p),
    shifts, today, me: s.participantId, posting: allowPost.size > 0,
  };
}
