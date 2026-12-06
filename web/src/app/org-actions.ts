"use server";
// Moving between groups, Cadence support's Edit switch, notifications, and the company and system consoles.
// Every action checks who is asking first. The rules for who may see a group are in lib/auth.ts.

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import {
  chooseGroup, clearReveal, getSession, groupsFor, requireAccount, requireCompanyAdmin, requireSystemAdmin, revealOnce, setEdit, withMessage,
} from "@/lib/auth";
import { cleanEmail, grantAccess, looksLikeEmail } from "@/lib/accounts";
import { addProgramDefaults, shortCode } from "@/lib/program-setup";
import { welcomeNewAccount, welcomeWords, type Welcome } from "@/lib/onboarding";
import { notify, sendSoon } from "@/lib/notify";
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
  redirect(mine?.access === "RESIDENT" ? "/me" : "/intervals");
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
  if (n.programId) {
    const ok = (await groupsFor(acc)).some((g) => g.programId === n.programId);
    if (ok) await chooseGroup(n.programId);
  }
  redirect(n.link && n.link.startsWith("/") && !n.link.startsWith("//") ? n.link : "/notifications");
}

export async function setEmailNotifications(on: boolean) {
  const acc = await requireAccount();
  await db.user.update({ where: { id: acc.userId }, data: { emailNotifications: on } });
  await back("notice", on ? "You will get notifications by email as well as here." : "Notifications will only appear here, not by email.");
}

export async function dismissReveal() {
  await requireAccount();
  await clearReveal();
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

async function finish(w: Welcome, lead: string, group: string): Promise<never> {
  if (w.kind === "reveal") await revealOnce({ ...w, group });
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
    await addProgramDefaults(tx, p.id);
    if (level === "system") await tx.systemAdmin.create({ data: { systemId: sys.id, userId: who.userId } });
    else await tx.membership.create({ data: { programId: p.id, userId: who.userId, access: "ADMIN" } });
    await tx.auditLog.create({ data: { programId: p.id, userId: acc.userId, entity: "System", entityId: sys.id, action: "create", changes: { systemName, groupName, admin: who.userId, level } } });
    return { programId: p.id };
  });
  const w = await tell(who.userId, who.fresh, { programId, title: `You administer ${systemName} in Cadence`, body: `${acc.userName} made you the ${level} administrator of ${systemName}.`, groupName: systemName, byName: acc.userName, link: level === "system" ? "/system" : "/intervals" });
  await finish(w, `${systemName} is set up with its first group, ${groupName}.`, systemName);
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

export async function createGroup(systemId: string, fd: FormData) {
  const acc = await requireSystemAdmin(systemId);
  const name = text(fd, "name"), tz = text(fd, "timezone") || "America/Chicago";
  if (!name) await back("error", "Enter the group's name.");
  if (!TIMEZONES.includes(tz)) await back("error", "Choose a time zone from the list.");
  const sys = await db.system.findFirst({ where: { id: systemId, archivedAt: null } });
  if (!sys) return back("error", "That system does not exist.");
  await db.$transaction(async (tx) => {
    const p = await tx.program.create({ data: { systemId, name, shortCode: await shortCode(tx, name), timezone: tz } });
    await addProgramDefaults(tx, p.id);
    await tx.auditLog.create({ data: { programId: p.id, userId: acc.userId, entity: "Program", entityId: p.id, action: "create", changes: { name, systemId } } });
  });
  revalidatePath("/", "layout");
  await back("notice", `${name} added to ${sys.name}. Add its administrator below, or open it to set it up yourself.`);
}

export async function renameSystem(systemId: string, fd: FormData) {
  await requireSystemAdmin(systemId);
  const name = text(fd, "name");
  if (!name) await back("error", "Enter a name.");
  await db.system.update({ where: { id: systemId }, data: { name } });
  revalidatePath("/", "layout");
  await back("notice", "Renamed.");
}

export async function addSystemAdmin(systemId: string, fd: FormData) {
  const acc = await requireSystemAdmin(systemId);
  const sys = await db.system.findUniqueOrThrow({ where: { id: systemId } });
  const who = await personFor(text(fd, "name"), text(fd, "email"));
  if (!who.ok) return back("error", who.error);
  await db.systemAdmin.upsert({ where: { systemId_userId: { systemId, userId: who.userId } }, create: { systemId, userId: who.userId }, update: {} });
  const w = await tell(who.userId, who.fresh, { title: `You administer ${sys.name} in Cadence`, body: `${acc.userName} made you an administrator of ${sys.name}: every group in it, its institutions and its administrators.`, groupName: sys.name, byName: acc.userName, link: "/system" });
  await finish(w, "System administrator added.", sys.name);
}

export async function removeSystemAdmin(systemId: string, userId: string) {
  const acc = await requireSystemAdmin(systemId);
  const left = await db.systemAdmin.count({ where: { systemId, userId: { not: userId } } });
  if (!left && !acc.companyAdmin) await back("error", "A system keeps at least one administrator. Add another first.");
  await db.systemAdmin.deleteMany({ where: { systemId, userId } });
  revalidatePath("/", "layout");
  await back("notice", "No longer a system administrator.");
}

/** A group administrator (or chief) for one group of the system. */
export async function addGroupAdmin(programId: string, fd: FormData) {
  const p = await db.program.findFirst({ where: { id: programId, archivedAt: null }, include: { system: true } });
  if (!p) return back("error", "That group does not exist.");
  const acc = await requireSystemAdmin(p.systemId);
  const access = text(fd, "access") === "CHIEF" ? "CHIEF" : "ADMIN";
  const who = await personFor(text(fd, "name"), text(fd, "email"));
  if (!who.ok) return back("error", who.error);
  const user = await db.user.findUniqueOrThrow({ where: { id: who.userId } });
  const g = await grantAccess(programId, { name: user.name, email: user.email, access });
  if (!g.ok) return back("error", g.error);
  await db.membership.update({ where: { programId_userId: { programId, userId: who.userId } }, data: { access } });
  await db.auditLog.create({ data: { programId, userId: acc.userId, entity: "User", entityId: who.userId, action: "grant-access", changes: { access, by: "system" } } });
  const w = await tell(who.userId, who.fresh, { programId, title: `You now have access to ${p.name}`, body: `${acc.userName} made you ${access === "ADMIN" ? "an administrator" : "a chief"} of ${p.name} (${p.system.name}).`, groupName: p.name, byName: acc.userName, link: "/intervals" });
  await finish(w, `${access === "ADMIN" ? "Administrator" : "Chief"} added to ${p.name}.`, p.name);
}
