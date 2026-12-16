// A person's role is chosen per interval, on their interval assignment (16 Dec 2026), not on their profile. These are the
// ways the rest of the site asks "which role?": in an interval (or any span of dates), on a date, or "now" for lists that
// are not about one interval.
import { db } from "@/lib/db";

type Asg = { participantId: string; roleId: string; startDate: Date; endDate: Date };
type RoleRow = { id: string; name: string; level: number; contractUnit?: string; defaultMinShifts?: number | null; defaultMaxShifts?: number | null; defaultMinHours?: number | null; defaultMaxHours?: number | null };

const DAY = 86400000;
const overlapDays = (a: Asg, start: Date, end: Date) => {
  const lo = Math.max(a.startDate.getTime(), start.getTime()), hi = Math.min(a.endDate.getTime(), end.getTime());
  return hi < lo ? 0 : Math.round((hi - lo) / DAY) + 1;
};

/** For each person with an assignment touching [start, end]: the role of the assignment covering the most of those days
 *  (a tie goes to the earlier assignment). One person, one role per interval. */
export function rolesInSpan(asg: Asg[], start: Date, end: Date): Map<string, string> {
  const best = new Map<string, { days: number; at: number; roleId: string }>();
  for (const a of asg) {
    const d = overlapDays(a, start, end);
    if (!d) continue;
    const b = best.get(a.participantId);
    if (!b || d > b.days || (d === b.days && a.startDate.getTime() < b.at)) best.set(a.participantId, { days: d, at: a.startDate.getTime(), roleId: a.roleId });
  }
  return new Map([...best].map(([k, v]) => [k, v.roleId]));
}

/** The role of whichever assignment covers this date (the role "on that day"). */
export function roleOnDate(asg: Asg[], pid: string, date: Date): string | undefined {
  const t = date.getTime();
  return asg.find((a) => a.participantId === pid && a.startDate.getTime() <= t && t <= a.endDate.getTime())?.roleId;
}

/** For lists that are not about one interval: the role of the assignment covering today, else the most recent one that
 *  ended, else the next one coming. People never assigned have no role. */
export function currentRoleIds(asg: Asg[], today = new Date()): Map<string, string> {
  const t = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const out = new Map<string, { rank: number; dist: number; roleId: string }>();
  for (const a of asg) {
    const s = a.startDate.getTime(), e = a.endDate.getTime();
    const [rank, dist] = s <= t && t <= e ? [0, 0] : e < t ? [1, t - e] : [2, s - t];
    const b = out.get(a.participantId);
    if (!b || rank < b.rank || (rank === b.rank && dist < b.dist)) out.set(a.participantId, { rank, dist, roleId: a.roleId });
  }
  return new Map([...out].map(([k, v]) => [k, v.roleId]));
}

const ASG = { participantId: true, roleId: true, startDate: true, endDate: true } as const;

/** Role rows for the people of these programs as of today (see currentRoleIds). */
export async function currentRoles(programIds: string | string[]): Promise<Map<string, RoleRow>> {
  const ids = Array.isArray(programIds) ? programIds : [programIds];
  const [asg, roles] = await Promise.all([
    db.assignment.findMany({ where: { programId: { in: ids } }, select: ASG }),
    db.role.findMany({ where: { programId: { in: ids } } }),
  ]);
  const byId = new Map(roles.map((r) => [r.id, r as RoleRow]));
  return new Map([...currentRoleIds(asg)].flatMap(([pid, rid]) => (byId.has(rid) ? [[pid, byId.get(rid)!] as [string, RoleRow]] : [])));
}

/** Role rows for everyone assigned in [start, end] in these programs (see rolesInSpan). */
export async function rolesForSpan(programIds: string | string[], start: Date, end: Date): Promise<Map<string, RoleRow>> {
  const ids = Array.isArray(programIds) ? programIds : [programIds];
  const [asg, roles] = await Promise.all([
    db.assignment.findMany({ where: { programId: { in: ids }, startDate: { lte: end }, endDate: { gte: start } }, select: ASG }),
    db.role.findMany({ where: { programId: { in: ids } } }),
  ]);
  const byId = new Map(roles.map((r) => [r.id, r as RoleRow]));
  return new Map([...rolesInSpan(asg, start, end)].flatMap(([pid, rid]) => (byId.has(rid) ? [[pid, byId.get(rid)!] as [string, RoleRow]] : [])));
}

/** All assignments (who, role, dates) of these programs: for pages that need the role on many different dates. */
export async function assignmentRoles(programIds: string | string[]) {
  const ids = Array.isArray(programIds) ? programIds : [programIds];
  const [asg, roles] = await Promise.all([
    db.assignment.findMany({ where: { programId: { in: ids } }, select: ASG }),
    db.role.findMany({ where: { programId: { in: ids } } }),
  ]);
  const byId = new Map(roles.map((r) => [r.id, r as RoleRow]));
  return { asg, role: (pid: string, date: Date) => byId.get(roleOnDate(asg, pid, date) ?? "") ?? null, byId };
}

/** Stands in for a role where a person has no assignment in the span (sorted last). */
export const NO_ROLE = { id: "", name: "No role", level: 9999, contractUnit: "SHIFTS", defaultMinShifts: null, defaultMaxShifts: null, defaultMinHours: null, defaultMaxHours: null };

/** The program's participants, each with `role`: their role for [start, end] (from their assignment), or NO_ROLE. For
 *  pages about one interval or schedule. */
export async function peopleWithRoles(programId: string, start: Date, end: Date) {
  const [people, roles] = await Promise.all([db.participant.findMany({ where: { programId } }), rolesForSpan(programId, start, end)]);
  return people.map((p) => ({ ...p, roleId: roles.get(p.id)?.id ?? null, role: (roles.get(p.id) ?? NO_ROLE) as RoleRow & typeof NO_ROLE }));
}

/** The same with each person's current role (see currentRoleIds), for lists that are not about one interval. */
export async function peopleWithCurrentRoles(programId: string, where: Record<string, unknown> = {}, orderBy: unknown = [{ lastName: "asc" }, { firstName: "asc" }]) {
  const [people, roles] = await Promise.all([db.participant.findMany({ where: { programId, ...where }, orderBy: orderBy as never }), currentRoles(programId)]);
  return people.map((p) => ({ ...p, roleId: roles.get(p.id)?.id ?? null, role: (roles.get(p.id) ?? NO_ROLE) as RoleRow & typeof NO_ROLE }));
}
