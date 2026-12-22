"use server";
// Moving between groups, Cadence support's Edit switch, notifications, and the company and system consoles.
// Every action checks who is asking first. The rules for who may see a group are in lib/auth.ts.

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "@/lib/nav";
import { db } from "@/lib/db";
import { chooseGroup, clearReveal, getSession, groupsFor, requireAccount, requireCompanyAdmin, requireSystemAdmin, revealOnce, setEdit, withMessage, groupPath } from "@/lib/auth";
import { cleanEmail, grantAccess, looksLikeEmail } from "@/lib/accounts";
import { copyGroupSetup, shortCode, wipeProgram } from "@/lib/program-setup";
import { welcomeNewAccount, welcomeWords, type Welcome } from "@/lib/onboarding";
import { notify, sendSoon } from "@/lib/notify";
import { ensurePeriodicRole } from "@/lib/periodic";
import { TIMEZONES } from "@/lib/domain";

const text = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const back = async (kind: "notice" | "error", words: string): Promise<never> => redirect(withMessage((await headers()).get("referer"), kind, words));

// ───────────────────────────── groups ─────────────────────────────

/** Work in another group. Company administrators may open any group (as Cadence support, view-only at first). */
export async function switchGroup(programId: string) {
  const acc = await requireAccount();
  const mine = (await groupsFor(acc)).find((g) => g.programId === programId);
  if (!mine) {
    const p = acc.companyAdmin ? await db.program.findFirst({ where: { id: programId, archivedAt: null } }) : null;
    if (!p) await back("error", "You do not have access to that group.");
    await db.supportLog.create({ data: { userId: acc.userId, programId, action: "view" } });
  }
  await chooseGroup(programId);
  redirect(await groupPath(programId, mine?.access === "RESIDENT" ? "/me" : "/intervals"));
}

/** Open a published schedule in the editor, in place, from the Calendar (14 Dec 2026). A group administrator can for
 *  their own group; a system administrator for any group of their system. `then` is "edit" or "history". */
export async function openPublished(scheduleId: string, then: "edit" | "history" = "edit") {
  const acc = await requireAccount();
  const sch = await db.schedule.findFirst({ where: { id: scheduleId, status: "PUBLISHED" }, include: { interval: true } });
  if (!sch) await back("error", "That schedule is not published any more.");
  const g = (await groupsFor(acc)).find((x) => x.programId === sch!.interval.programId);
  if (!g || g.access !== "ADMIN") await back("error", "Only an administrator of that group, or of its system, can change its schedule.");
  await chooseGroup(sch!.interval.programId);
  redirect(await groupPath(sch!.interval.programId, `/intervals/${sch!.intervalId}/schedules/${sch!.id}/${then === "history" ? "history" : "edit?live=1"}`));
}

/** Cadence support: turn Edit on (for two hours) or off in the group they are viewing. */
export async function setSupportEdit(on: boolean) {
  const s = await getSession();
  if (!s?.support) await back("error", "This only applies to Cadence support viewing a customer's group.");
  await setEdit(s!.userId, s!.programId, on);
  await db.supportLog.create({ data: { userId: s!.userId, programId: s!.programId, action: on ? "edit-on" : "edit-off" } });
  await back("notice", on ? "Edit is on for two hours. Every change you make is logged as Cadence support." : "Back to view-only.");
}

// ───────────────────────────── notifications ─────────────────────────────

export async function markAllRead() {
  const acc = await requireAccount();
  await db.notification.updateMany({ where: { userId: acc.userId, readAt: null }, data: { readAt: new Date() } });
  revalidatePath("/", "layout");
}

export async function openNotification(id: string) {
  const acc = await requireAccount();
  const n = await db.notification.findFirst({ where: { id, userId: acc.userId } });
  if (!n) redirect("/notifications");
  if (!n.readAt) await db.notification.update({ where: { id }, data: { readAt: new Date() } });
  const link = n.link && n.link.startsWith("/") && !n.link.startsWith("//") ? n.link : "/notifications";
  if (n.programId) {
    const ok = (await groupsFor(acc)).some((g) => g.programId === n.programId);
    if (ok) { await chooseGroup(n.programId); redirect(await groupPath(n.programId, link)); }
  }
  redirect(link);
}

export async function setEmailNotifications(on: boolean) {
  const acc = await requireAccount();
  await db.user.update({ where: { id: acc.userId }, data: { emailNotifications: on } });
  await back("notice", on ? "You will get notifications by email as well as here." : "Notifications will only appear here, not by email.");
}

/** Hide one temporary password (bound with its id), or all of them (bound with ""). */
export async function dismissReveal(id?: unknown) {
  await requireAccount();
  await clearReveal(typeof id === "string" && id ? id : undefined);
  await back("notice", "The temporary password is no longer shown.");
}

// ───────────────────────────── people ─────────────────────────────

/** Find or create an account by email, for a new administrator. Says whether it needs a welcome (no password yet). */
async function personFor(nameRaw: string, emailRaw: string): Promise<{ ok: true; userId: string; fresh: boolean } | { ok: false; error: string }> {
  const name = nameRaw.trim(), email = cleanEmail(emailRaw);
  if (!name) return { ok: false, error: "Enter the person's name." };
  if (!looksLikeEmail(email)) return { ok: false, error: "Enter a valid email address." };
  const u = await db.user.upsert({ where: { email }, create: { email, name }, update: {} });
  if (u.disabledAt) return { ok: false, error: `${email}'s sign-in is switched off. Switch it back on first.` };
  return { ok: true, userId: u.id, fresh: !u.passwordHash || u.mustChangePassword };
}

/** After making someone an administrator: a temporary password for a new account, a notification for an existing one. */
async function tell(userId: string, fresh: boolean, where: { programId?: string; title: string; body: string; groupName: string; byName: string; link: string }): Promise<Welcome> {
  if (fresh) return welcomeNewAccount(userId, { groupName: where.groupName, byName: where.byName });
  await notify([{ userId, programId: where.programId ?? null, kind: "account", title: where.title, body: where.body, link: where.link }]);
  sendSoon();
  return { kind: "existing", email: (await db.user.findUniqueOrThrow({ where: { id: userId } })).email };
}

async function finish(w: Welcome, lead: string, group: string, programId?: string): Promise<never> {
  if (w.kind === "reveal") await revealOnce({ ...w, group, programId: programId ?? null });
  revalidatePath("/", "layout");
  return back("notice", `${lead} ${welcomeWords(w)}`);
}

// ───────────────────────────── company console (Cadence staff) ─────────────────────────────

/** A new customer: a system, its first group, and its first administrator. */
export async function createSystem(fd: FormData) {
  const acc = await requireCompanyAdmin();
  const systemName = text(fd, "systemName"), groupName = text(fd, "groupName") || systemName, tz = text(fd, "timezone") || "America/Chicago";
  const level = text(fd, "level") === "group" ? "group" : "system";
  if (!systemName) await back("error", "Enter the system's name.");
  if (!TIMEZONES.includes(tz)) await back("error", "Choose a time zone from the list.");
  const who = await personFor(text(fd, "adminName"), text(fd, "adminEmail"));
  if (!who.ok) return back("error", who.error);
  const { programId } = await db.$transaction(async (tx) => {
    const sys = await tx.system.create({ data: { name: systemName, shortCode: await shortCode(tx, systemName) } });
    const p = await tx.program.create({ data: { systemId: sys.id, name: groupName, shortCode: await shortCode(tx, groupName + (groupName === systemName ? "G" : "")), timezone: tz } });
    await ensurePeriodicRole(tx, p.id);
    if (level === "system") await tx.systemAdmin.create({ data: { systemId: sys.id, userId: who.userId } });
    else await tx.membership.create({ data: { programId: p.id, userId: who.userId, access: "ADMIN" } });
    await tx.auditLog.create({ data: { programId: p.id, userId: acc.userId, entity: "System", entityId: sys.id, action: "create", changes: { systemName, groupName, admin: who.userId, level } } });
    return { programId: p.id };
  });
  const w = await tell(who.userId, who.fresh, { programId, title: `You administer ${systemName} in Cadence`, body: `${acc.userName} made you the ${level} administrator of ${systemName}.`, groupName: systemName, byName: acc.userName, link: level === "system" ? "/system" : "/intervals" });
  await finish(w, `${systemName} is set up with its first group, ${groupName}.`, systemName);
}

/** The three groups a new residency program starts with (12 Dec 2026), and the roles each starts with (level: higher
 *  is more senior). Nothing else: no institutions, shifts, categories or rules. */
const RESIDENCY_GROUPS: { suffix: string; roles: string[] }[] = [
  { suffix: "Attendings/Fellows", roles: ["Fellow", "Attending"] },
  { suffix: "APP's", roles: [] },
  { suffix: "Residents", roles: ["PGY-1", "PGY-2", "PGY-3", "PGY-4", "Chief Resident"] },
];

/** The ACGME Rules Bundle: the six hard rules of UTHealth's residents group, as published there on 12 Dec 2026. Added to
 *  a new residency program's Residents group, published, as standard (system) rules, each noted "ACGME Rules Bundle". */
const ACGME_BUNDLE: { template: string; params: object }[] = [
  { template: "max_hours_rolling_week", params: { hours: 60 } },                        // 60 clinical hours in any 7 days
  { template: "one_day_off_in_seven", params: {} },                                     // 24 hours free in every 7 days
  { template: "rest_equal_to_shift_length", params: { ratio: 1 } },                     // time off at least 1 x the shift
  { template: "max_nights_per_interval", params: { n: 8 } },                            // 8 night shifts per interval
  { template: "max_night_runs", params: { n: 2 } },                                     // 2 runs of nights per interval
  { template: "max_days_in_a_row", params: { n: 6, count_academic: ["Conference"] } },  // 6 days in a row; Conference counts
];

/** Launch a new residency program: a system named for it, its three groups with their roles, and, if one is given,
 *  its first administrator (System Administrator of all three, or Group Administrator of the residents). */
export async function launchResidency(fd: FormData) {
  const acc = await requireCompanyAdmin();
  const name = text(fd, "programName").replace(/\s+/g, " "), tz = text(fd, "timezone") || "America/Chicago";
  const level = text(fd, "level") === "group" ? "group" : "system";
  if (!name) await back("error", "Enter the residency program's name.");
  if (name.length > 80) await back("error", "Keep the program's name under 80 characters.");
  if (!TIMEZONES.includes(tz)) await back("error", "Choose a time zone from the list.");
  if (await db.system.findFirst({ where: { name: { equals: name, mode: "insensitive" }, archivedAt: null } })) await back("error", `There is already a system called ${name}.`);
  const adminName = text(fd, "adminName"), adminEmail = text(fd, "adminEmail");
  const who = adminName || adminEmail ? await personFor(adminName, adminEmail) : null;
  if (who && !who.ok) return back("error", who.error);
  const groups = await db.$transaction(async (tx) => {
    const sys = await tx.system.create({ data: { name, shortCode: await shortCode(tx, name) } });
    const made: { id: string; name: string; roles: number }[] = [];
    for (const g of RESIDENCY_GROUPS) {
      const gname = `${name} - ${g.suffix}`;
      const p = await tx.program.create({ data: { systemId: sys.id, name: gname, shortCode: await shortCode(tx, gname), timezone: tz } });
    await ensurePeriodicRole(tx, p.id);
      if (g.roles.length) await tx.role.createMany({ data: g.roles.map((r, i) => ({ programId: p.id, name: r, level: i + 1 })) });
      if (g.suffix === "Residents") await tx.rule.createMany({ data: ACGME_BUNDLE.map((r) => ({ programId: p.id, scope: "PROGRAM" as const, template: r.template, params: r.params,
        level: "HARD" as const, source: "SYSTEM" as const, status: "PUBLISHED" as const, publishedAt: new Date(), publishedById: acc.userId, createdById: acc.userId, notes: "ACGME Rules Bundle" })) });
      made.push({ id: p.id, name: gname, roles: g.roles.length });
    }
    const residents = made[2];
    if (who?.ok) {
      if (level === "system") await tx.systemAdmin.create({ data: { systemId: sys.id, userId: who.userId } });
      else await tx.membership.create({ data: { programId: residents.id, userId: who.userId, access: "ADMIN" } });
    }
    await tx.auditLog.create({ data: { programId: residents.id, userId: acc.userId, entity: "System", entityId: sys.id, action: "launch-residency",
      changes: { name, groups: made.map((m) => m.name), admin: who?.ok ? who.userId : null, level: who?.ok ? level : null } } });
    return made;
  });
  const lead = `${name} is launched with three groups: ${groups.map((g) => g.name).join(", ")}. The Residents group has the ACGME Rules Bundle (6 hard rules).`;
  if (!who?.ok) { revalidatePath("/", "layout"); return back("notice", `${lead} Add its administrator from Manage.`); }
  const w = await tell(who.userId, who.fresh, { programId: groups[2].id, title: `You administer ${name} in Cadence`,
    body: level === "system" ? `${acc.userName} made you a System Administrator of ${name}: its attendings and fellows, APPs and residents.` : `${acc.userName} made you a Group Administrator of ${groups[2].name}.`,
    groupName: name, byName: acc.userName, link: level === "system" ? "/system" : "/intervals" });
  await finish(w, lead, name);
}

export async function addCompanyAdmin(fd: FormData) {
  const acc = await requireCompanyAdmin();
  const who = await personFor(text(fd, "name"), text(fd, "email"));
  if (!who.ok) return back("error", who.error);
  await db.user.update({ where: { id: who.userId }, data: { companyAdmin: true } });
  const w = await tell(who.userId, who.fresh, { title: "You are a Cadence company administrator", body: `${acc.userName} gave you access to every system and group in Cadence.`, groupName: "Cadence", byName: acc.userName, link: "/company" });
  await finish(w, "Company administrator added.", "Cadence");
}

export async function removeCompanyAdmin(userId: string) {
  const acc = await requireCompanyAdmin();
  if (userId === acc.userId) await back("error", "You cannot remove yourself. Ask another company administrator.");
  await db.user.update({ where: { id: userId }, data: { companyAdmin: false } });
  revalidatePath("/company");
  await back("notice", "No longer a company administrator. (Anyone named in COMPANY_ADMIN_EMAILS on the server gets it back when they sign in.)");
}

// ───────────────────────────── system console (system administrators, and Cadence staff) ─────────────────────────────
// A system administrator for every group may do all of this. One limited to some groups may look after those groups
// (rename them, add and remove their administrators) but not add groups, archive them or change the system's administrators.

async function groupOf(programId: string) {
  const p = await db.program.findFirst({ where: { id: programId }, include: { system: true } });
  if (!p) return back("error", "That group does not exist.");
  return p;
}

/** A new group: empty, to be built from scratch, or with a copy of another group's institutions, roles, shift
 *  categories and shifts. */
export async function createGroup(systemId: string, fd: FormData) {
  const acc = await requireSystemAdmin(systemId);
  const name = text(fd, "name"), tz = text(fd, "timezone") || "America/Chicago", from = text(fd, "copyFrom");
  if (!name) await back("error", "Enter the group's name.");
  if (!TIMEZONES.includes(tz)) await back("error", "Choose a time zone from the list.");
  const sys = await db.system.findFirst({ where: { id: systemId, archivedAt: null } });
  if (!sys) return back("error", "That system does not exist.");
  if (from && !(await db.program.findFirst({ where: { id: from, systemId } }))) await back("error", "Copy from a group of this system.");
  const copied = await db.$transaction(async (tx) => {
    const p = await tx.program.create({ data: { systemId, name, shortCode: await shortCode(tx, name), timezone: tz } });
    await ensurePeriodicRole(tx, p.id);
    const c = from ? await copyGroupSetup(tx, from, p.id) : null;
    await tx.auditLog.create({ data: { programId: p.id, userId: acc.userId, entity: "Program", entityId: p.id, action: "create", changes: { name, systemId, copiedFrom: from || null } } });
    return c;
  }, { timeout: 60_000 });
  revalidatePath("/", "layout");
  await back("notice", copied
    ? `${name} added to ${sys.name}, with a copy of ${copied.institutions} institution(s), ${copied.roles} role(s), ${copied.categories} shift categor${copied.categories === 1 ? "y" : "ies"} and ${copied.shifts} shift(s). Add its administrator below.`
    : `${name} added to ${sys.name}, empty: build it from scratch. Add its administrator below, or open it to set it up yourself.`);
}

export async function renameGroup(programId: string, fd: FormData) {
  const p = await groupOf(programId);
  const acc = await requireSystemAdmin(p.systemId, programId);
  const name = text(fd, "name");
  if (!name) await back("error", "Enter a name.");
  await db.program.update({ where: { id: programId }, data: { name } });
  await db.auditLog.create({ data: { programId, userId: acc.userId, entity: "Program", entityId: programId, action: "rename", changes: { from: p.name, to: name } } });
  revalidatePath("/", "layout");
  await back("notice", `Renamed to ${name}.`);
}

/** (19 Dec 2026) Whether a group's participants may post their shifts to the group (system administrators only).
 *  Turning it off takes down every posted shift in the group. */
export async function setPostedShifts(programId: string, fd: FormData) {
  const p = await groupOf(programId);
  const acc = await requireSystemAdmin(p.systemId, programId);
  const on = fd.get("on") === "1";
  await db.$transaction(async (tx) => {
    await tx.program.update({ where: { id: programId }, data: { allowPostedShifts: on } });
    if (!on) await tx.scheduledShift.updateMany({ where: { postedAt: { not: null }, schedule: { interval: { programId } } }, data: { postedAt: null, postedNote: null } });
    await tx.auditLog.create({ data: { programId, userId: acc.userId, entity: "Program", entityId: programId, action: "posted-shifts", changes: { on } } });
  });
  revalidatePath("/", "layout");
  await back("notice", on ? `${p.name}: participants can now post their shifts to the group.` : `${p.name}: posting shifts is off (any posted shifts were taken down).`);
}

/** Remove everything in a group and leave it empty, as a new group starts: its rules (the standard ones too), roles,
 *  shift categories, institutions, shifts, people, intervals, schedules and time off. Its group administrators keep their
 *  access. Cannot be undone, so the group's name must be typed to confirm. */
export async function clearGroup(programId: string, fd: FormData) {
  const p = await groupOf(programId);
  const acc = await requireSystemAdmin(p.systemId);
  if (text(fd, "confirm") !== p.name) await back("error", `Nothing was removed. Type the group's name exactly (${p.name}) to confirm.`);
  if (await db.schedule.count({ where: { interval: { programId }, runStatus: { in: ["QUEUED", "RUNNING"] } } })) await back("error", "A schedule is being generated in this group. Wait for it to finish or cancel it first.");
  await wipeProgram(programId, { defaults: false });
  await db.auditLog.create({ data: { programId, userId: acc.userId, entity: "Program", entityId: programId, action: "clear" } });
  revalidatePath("/", "layout");
  await back("notice", `Everything in ${p.name} was removed. It is empty, ready to be built from scratch.`);
}

/** Archive a group (nobody can open it or sign in to it; nothing is deleted), or restore it. */
export async function archiveGroup(programId: string, archive: boolean) {
  const p = await groupOf(programId);
  const acc = await requireSystemAdmin(p.systemId);
  if (archive && (await db.program.count({ where: { systemId: p.systemId, archivedAt: null } })) <= 1) await back("error", "A system keeps at least one group. Add another before archiving this one.");
  await db.program.update({ where: { id: programId }, data: { archivedAt: archive ? new Date() : null } });
  await db.auditLog.create({ data: { programId, userId: acc.userId, entity: "Program", entityId: programId, action: archive ? "archive" : "restore" } });
  revalidatePath("/", "layout");
  await back("notice", archive ? `${p.name} is archived: nobody can open it until it is restored. Nothing in it was deleted.` : `${p.name} is restored.`);
}

export async function renameSystem(systemId: string, fd: FormData) {
  await requireSystemAdmin(systemId);
  const name = text(fd, "name");
  if (!name) await back("error", "Enter a name.");
  await db.system.update({ where: { id: systemId }, data: { name } });
  revalidatePath("/", "layout");
  await back("notice", "Renamed.");
}

/** The groups chosen on a form: "all", or the ticked groups of this system. */
async function chosenGroups(systemId: string, fd: FormData): Promise<{ all: true } | { all: false; ids: string[] }> {
  if (text(fd, "scope") !== "some") return { all: true };
  const ids = fd.getAll("groups").map(String);
  const ok = await db.program.findMany({ where: { id: { in: ids }, systemId }, select: { id: true } });
  if (!ok.length) return back("error", "Tick at least one group, or choose every group.");
  return { all: false, ids: ok.map((g) => g.id) };
}

/** Would this leave the system with no administrator for every group? (Cadence staff may still do it.) */
async function lastFullAdmin(systemId: string, userId: string) {
  return (await db.systemAdmin.count({ where: { systemId, allGroups: true, userId: { not: userId } } })) === 0;
}

export async function addSystemAdmin(systemId: string, fd: FormData) {
  const acc = await requireSystemAdmin(systemId);
  const sys = await db.system.findUniqueOrThrow({ where: { id: systemId } });
  const scope = await chosenGroups(systemId, fd);
  const who = await personFor(text(fd, "name"), text(fd, "email"));
  if (!who.ok) return back("error", who.error);
  const sa = await db.systemAdmin.upsert({ where: { systemId_userId: { systemId, userId: who.userId } }, create: { systemId, userId: who.userId, allGroups: scope.all }, update: { allGroups: scope.all } });
  await db.systemAdminGroup.deleteMany({ where: { systemAdminId: sa.id } });
  if (!scope.all) await db.systemAdminGroup.createMany({ data: scope.ids.map((programId) => ({ systemAdminId: sa.id, programId })) });
  const w = await tell(who.userId, who.fresh, { title: `You administer ${sys.name} in Cadence`,
    body: `${acc.userName} made you a system administrator of ${sys.name}${scope.all ? ": every group in it, and who administers them" : ", for some of its groups"}.`, groupName: sys.name, byName: acc.userName, link: "/system" });
  await finish(w, "System administrator added.", sys.name);
}

/** Change which groups a system administrator looks after. */
export async function setSystemAdminGroups(systemId: string, systemAdminId: string, fd: FormData) {
  const acc = await requireSystemAdmin(systemId);
  const sa = await db.systemAdmin.findFirst({ where: { id: systemAdminId, systemId }, include: { user: true } });
  if (!sa) return back("error", "That person is not a system administrator here.");
  const scope = await chosenGroups(systemId, fd);
  if (!scope.all && sa.allGroups && !acc.companyAdmin && (await lastFullAdmin(systemId, sa.userId))) await back("error", "The system needs at least one administrator for every group. Add another before limiting this one.");
  await db.$transaction([
    db.systemAdmin.update({ where: { id: sa.id }, data: { allGroups: scope.all } }),
    db.systemAdminGroup.deleteMany({ where: { systemAdminId: sa.id } }),
    ...(scope.all ? [] : [db.systemAdminGroup.createMany({ data: scope.ids.map((programId) => ({ systemAdminId: sa.id, programId })) })]),
  ]);
  revalidatePath("/", "layout");
  await back("notice", `${sa.user.name} now looks after ${scope.all ? "every group" : `${scope.ids.length} group(s)`}.`);
}

export async function removeSystemAdmin(systemId: string, userId: string) {
  const acc = await requireSystemAdmin(systemId);
  const sa = await db.systemAdmin.findFirst({ where: { systemId, userId } });
  if (!sa) return back("error", "That person is not a system administrator here.");
  if (sa.allGroups && !acc.companyAdmin && (await lastFullAdmin(systemId, userId))) await back("error", "A system keeps at least one administrator for every group. Add another first.");
  await db.systemAdmin.delete({ where: { id: sa.id } });
  revalidatePath("/", "layout");
  await back("notice", "No longer a system administrator.");
}

/** A group administrator for one group of the system. */
export async function addGroupAdmin(programId: string, fd: FormData) {
  const p = await groupOf(programId);
  const acc = await requireSystemAdmin(p.systemId, programId);
  const who = await personFor(text(fd, "name"), text(fd, "email"));
  if (!who.ok) return back("error", who.error);
  const user = await db.user.findUniqueOrThrow({ where: { id: who.userId } });
  const g = await grantAccess(programId, { name: user.name, email: user.email, access: "ADMIN" });
  if (!g.ok) return back("error", g.error);
  await db.membership.update({ where: { programId_userId: { programId, userId: who.userId } }, data: { access: "ADMIN" } });
  await db.auditLog.create({ data: { programId, userId: acc.userId, entity: "User", entityId: who.userId, action: "grant-access", changes: { access: "ADMIN", by: "system" } } });
  const w = await tell(who.userId, who.fresh, { programId, title: `You now have access to ${p.name}`, body: `${acc.userName} made you a group administrator of ${p.name} (${p.system.name}).`, groupName: p.name, byName: acc.userName, link: "/intervals" });
  await finish(w, `Group Administrator added to ${p.name}.`, p.name, programId);
}

/** Take away someone's group administrator access. A participant stays a resident (their own page); anyone else loses
 *  access to the group. */
export async function removeGroupAdmin(programId: string, userId: string) {
  const p = await groupOf(programId);
  const acc = await requireSystemAdmin(p.systemId, programId);
  const m = await db.membership.findUnique({ where: { programId_userId: { programId, userId } }, include: { user: true } });
  if (!m || m.access !== "ADMIN") return back("error", "That person is not an administrator of this group.");
  if (m.participantId) await db.membership.update({ where: { id: m.id }, data: { access: "RESIDENT" } });
  else await db.membership.delete({ where: { id: m.id } });
  await db.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });          // signed out at once
  await db.auditLog.create({ data: { programId, userId: acc.userId, entity: "User", entityId: userId, action: "remove-admin", changes: { keptAsResident: !!m.participantId } } });
  revalidatePath("/", "layout");
  await back("notice", `${m.user.name} is no longer an administrator of ${p.name}${m.participantId ? "; they keep their own resident page" : ""}.`);
}
