"use server";
// A role's institutions (16 Dec 2026): which institutions its people work at, and the default share of their shifts at
// each. One institution is "institution defined by role". Assignments start from these and may change the split only
// among them.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { instOf } from "@/lib/scope";
import { defaultRows, gridSites, roleSites, siteProblem } from "@/lib/role-institutions";

const back = (id: string, kind: "notice" | "error", text: string): never => redirect(`/roles/${id}?${kind}=${encodeURIComponent(text)}#role-institutions`);

async function owned(id: string) {
  const s = await requireAdmin();
  const role = await db.role.findFirst({ where: { id, programId: s.programId } });
  if (!role) redirect("/roles?error=" + encodeURIComponent("That role does not exist."));
  const insts = await db.institution.findMany({ where: { ...instOf(s.programId) }, orderBy: [{ name: "asc" }, { id: "asc" }] });
  return { s, role: role!, insts };
}

/** Assignments with this role in intervals not yet published whose institutions no longer fit the role's. */
async function misfits(roleId: string, insts: { id: string; name: string }[], roleName: string) {
  const sites = await roleSites(roleId);
  const asg = await db.assignment.findMany({ where: { roleId, OR: [{ interval: { status: { not: "PUBLISHED" } } }, { intervalId: null, endDate: { gte: new Date() } }] },
    include: { institutions: true } });
  const name = (id: string) => insts.find((i) => i.id === id)?.name ?? "that institution";
  return { sites, bad: asg.filter((a) => siteProblem(sites, a.institutions.map((i) => i.institutionId), name, roleName)) };
}

async function audit(s: { programId: string; userId: string }, id: string, action: string, changes: object) {
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Role", entityId: id, action, changes } });
}

/** Save the role's institutions from the form: ticked ones, with shares adding up to 100 when there are two or more. */
export async function saveRoleInstitutions(id: string, fd: FormData) {
  const { s, role, insts } = await owned(id);
  const chosen = insts.filter((i) => fd.get(`inst_${i.id}`) === "on");
  const rows = [];
  for (const i of chosen) {
    const v = String(fd.get(`pct_${i.id}`) ?? "").trim();
    const pct = chosen.length > 1 ? (/^\d{1,3}$/.test(v) ? Number(v) : NaN) : null;
    if (chosen.length > 1 && !(pct! >= 0 && pct! <= 100)) back(id, "error", `Enter ${role.name}'s share of shifts at ${i.name} (0 to 100).`);
    rows.push({ roleId: id, institutionId: i.id, sharePercent: pct });
  }
  if (rows.length > 1) {
    const sum = rows.reduce((t, r) => t + (r.sharePercent ?? 0), 0);
    if (sum !== 100) back(id, "error", `The shares add up to ${sum}%. They must add up to 100%.`);
  }
  const grid = new Set(await gridSites(s.programId, id));
  const none = chosen.filter((i) => !grid.has(i.id));
  if (none.length) back(id, "error", `${role.name} is not eligible for any shift at ${none.map((i) => i.name).join(", ")} (see the shifts below). Tick those shifts first, or leave the institution out.`);
  await db.$transaction([db.roleInstitution.deleteMany({ where: { roleId: id } }), db.roleInstitution.createMany({ data: rows })]);
  await audit(s, id, "institutions", { institutions: rows.map((r) => ({ id: r.institutionId, pct: r.sharePercent })) });
  revalidatePath("/", "layout");
  const { bad } = await misfits(id, insts, role.name);
  back(id, "notice", `${role.name}'s institutions saved.${bad.length ? ` ${bad.length} assignment${bad.length === 1 ? "" : "s"} in intervals not yet published no longer fit; use "Apply to their assignments" to update them.` : ""}`);
}

/** "Institution defined by role": the one institution the role grid allows (refused when it allows several). */
export async function institutionByRole(id: string) {
  const { s, role, insts } = await owned(id);
  const grid = await gridSites(s.programId, id);
  if (grid.length !== 1) back(id, "error", grid.length
    ? `${role.name} is eligible for shifts at ${grid.map((g) => insts.find((i) => i.id === g)?.name).join(" and ")}, so its institution cannot be defined by role. Untick the shifts it may not work, or tick its institutions and shares instead.`
    : `${role.name} is not eligible for any shift yet. Tick its shifts below first.`);
  await db.$transaction([db.roleInstitution.deleteMany({ where: { roleId: id } }), db.roleInstitution.create({ data: { roleId: id, institutionId: grid[0], sharePercent: null } })]);
  await audit(s, id, "institution-by-role", { institution: grid[0] });
  revalidatePath("/", "layout");
  const { bad } = await misfits(id, insts, role.name);
  back(id, "notice", `Institution defined by role: ${insts.find((i) => i.id === grid[0])?.name}.${bad.length ? ` ${bad.length} assignment${bad.length === 1 ? "" : "s"} in intervals not yet published no longer fit; use "Apply to their assignments" to update them.` : ""}`);
}

/** No institutions of its own: its people may be at any institution, set on each assignment (as before 16 Dec 2026). */
export async function clearRoleInstitutions(id: string) {
  const { s, role } = await owned(id);
  await db.roleInstitution.deleteMany({ where: { roleId: id } });
  await audit(s, id, "institutions", { institutions: [] });
  revalidatePath("/", "layout");
  back(id, "notice", `${role.name} may now be at any institution; set it on each assignment.`);
}

/** Put the role's institutions (and shares) on its assignments in intervals not yet published that no longer fit.
 *  Published intervals are left as they were. */
export async function applyRoleInstitutions(id: string) {
  const { s, role, insts } = await owned(id);
  const { sites, bad } = await misfits(id, insts, role.name);
  if (!bad.length) back(id, "notice", "Every assignment in an interval not yet published already fits.");
  const rows = defaultRows(sites, []);
  await db.$transaction(bad.flatMap((a) => [
    db.assignmentInstitution.deleteMany({ where: { assignmentId: a.id } }),
    db.assignmentInstitution.createMany({ data: rows.map((r) => ({ assignmentId: a.id, ...r })) }),
  ]));
  await audit(s, id, "institutions-applied", { assignments: bad.length });
  revalidatePath("/", "layout");
  back(id, "notice", `${bad.length} assignment${bad.length === 1 ? "" : "s"} now use${bad.length === 1 ? "s" : ""} ${role.name}'s institutions.`);
}
