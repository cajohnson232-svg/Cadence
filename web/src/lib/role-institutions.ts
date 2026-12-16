// A role's institutions (16 Dec 2026): the ones its people may work at, with a default share of their shifts at each.
// One institution: "institution defined by role" (always 100% there). None: any institution, as before.
import { db } from "@/lib/db";

export type RoleSite = { institutionId: string; sharePercent: number | null };

export async function roleSites(roleId: string): Promise<RoleSite[]> {
  return db.roleInstitution.findMany({ where: { roleId }, select: { institutionId: true, sharePercent: true }, orderBy: { institutionId: "asc" } });
}

/** Institutions where the role has at least one eligible, active clinical shift (from the role grid): what "Institution
 *  defined by role" picks when there is exactly one, and what a role's institutions must be chosen from. */
export async function gridSites(programId: string, roleId: string): Promise<string[]> {
  const [shifts, grid] = await Promise.all([
    db.shift.findMany({ where: { programId, active: true, archivedAt: null, isBackup: false, anyInstitution: false }, select: { id: true, institutionId: true } }),
    db.shiftRole.findMany({ where: { roleId }, select: { shiftId: true, eligible: true } }),
  ]);
  const no = new Set(grid.filter((g) => !g.eligible).map((g) => g.shiftId));
  return [...new Set(shifts.filter((s) => !no.has(s.id)).map((s) => s.institutionId))];
}

/** Why a choice of institutions for an assignment does not fit its role (null when it fits). */
export function siteProblem(sites: RoleSite[], chosen: string[], name: (id: string) => string, role: string): string | null {
  if (!sites.length) return null;
  const allowed = new Set(sites.map((x) => x.institutionId));
  const out = chosen.filter((c) => !allowed.has(c));
  if (sites.length === 1 && (chosen.length !== 1 || out.length)) return `${role} is defined by role at ${name(sites[0].institutionId)} only.`;
  if (out.length) return `${role} works only at ${sites.map((x) => name(x.institutionId)).join(" and ")}, not at ${out.map(name).join(", ")}.`;
  return null;
}

/** The assignment institutions a role starts people with: its own (with its shares), or every institution. */
export function defaultRows(sites: RoleSite[], all: string[]) {
  if (!sites.length) return all.map((institutionId) => ({ institutionId, sharePercent: null as number | null }));
  return sites.map((x) => ({ institutionId: x.institutionId, sharePercent: sites.length > 1 ? x.sharePercent : null }));
}
