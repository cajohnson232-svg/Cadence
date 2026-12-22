"use server";
// Signing in, choosing a password from a one-time link, first-time setup, and managing who has access.
// Every action here checks who is asking before it does anything; the rules themselves are in lib/accounts.ts.

import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/nav";
import { db } from "@/lib/db";
import { clientAddress, endSession, getAccount, getSession, requireAccount, requireOwner, requireSession, revealOnce, siteOrigin, startSession, groupPath } from "@/lib/auth";
import {
  changePassword, createAccessLink, grantAccess, lockedForMs, recordFailedAttempt, redeemAccessLink, removeAccess,
  setAccessLevel, setSignInEnabled, setupKeyMatches, signIn,
} from "@/lib/accounts";
import { runFirstSetup, setupNeeded, wipeProgram } from "@/lib/program-setup";
import { giveParticipantSignIn, welcomeNewAccount, welcomeWords } from "@/lib/onboarding";
import { notify, sendSoon } from "@/lib/notify";
import { LEVEL_NAME, type Level3 } from "@/lib/access-levels";

export type FormMsg = { error?: string; notice?: string; expired?: boolean; at?: number } | null;
export type LinkResult = { ok: true; link: string; purpose: "INVITE" | "RESET"; expires: string; email: string } | { ok: false; error: string };
type Done = { ok: true } | { ok: false; error: string };

const text = (fd: FormData, k: string) => String(fd.get(k) ?? "");
const home = (access: string) => (access === "RESIDENT" ? "/me" : "/intervals");
const record = (s: { programId: string; userId: string }, entityId: string, action: string, changes?: object) =>
  db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "User", entityId, action, changes } });

// ───────────────────────────── sign in / out ─────────────────────────────
export async function signInAction(_prev: FormMsg, fd: FormData): Promise<FormMsg> {
  const r = await signIn(text(fd, "email"), text(fd, "password"), await clientAddress());
  if (!r.ok) return { error: r.error, at: Date.now() };
  await startSession(r.user);
  redirect(r.home);
}

export async function joinAction(token: string, _prev: FormMsg, fd: FormData): Promise<FormMsg> {
  const r = await redeemAccessLink(token, text(fd, "password"), text(fd, "again"));
  if (!r.ok) return { error: r.error, expired: r.expired, at: Date.now() };
  await startSession(r.user);
  redirect(home(r.access));
}

export async function changePasswordAction(_prev: FormMsg, fd: FormData): Promise<FormMsg> {
  const acc = await requireAccount({ tempPasswordOk: true });
  const r = await changePassword(acc.userId, text(fd, "current"), text(fd, "password"), text(fd, "again"));
  if (!r.ok) return { error: r.error, at: Date.now() };
  await startSession(r.user);                       // this device stays signed in; every other one is signed out
  const s = await getSession();
  if (s && !s.support) await record(s, s.userId, "change-password");
  if (acc.mustChangePassword) redirect("/?notice=" + encodeURIComponent("Your password is set. Welcome to Cadence."));
  return { notice: "Password changed. Any other device you were signed in on has been signed out.", at: Date.now() };
}

// ───────────────────────────── first-time setup ─────────────────────────────
export async function setupAction(_prev: FormMsg, fd: FormData): Promise<FormMsg> {
  if (!(await setupNeeded())) redirect("/login");
  const ip = await clientAddress();
  const wait = ip ? await lockedForMs([`setup:${ip}`]) : 0;
  if (wait > 0) return { error: "Too many attempts. Try again in 15 minutes.", at: Date.now() };
  // On a real server the setup key is always required. On a developer's own machine it is only required if one is set.
  const keyRequired = process.env.NODE_ENV === "production" || !!process.env.SETUP_KEY;
  if (keyRequired && !setupKeyMatches(text(fd, "key"))) {
    if (ip) await recordFailedAttempt(`setup:${ip}`, 10);
    return { error: process.env.SETUP_KEY ? "That setup key is not right." : "This server has no SETUP_KEY, so it cannot be set up yet. Add one in the hosting service's settings.", at: Date.now() };
  }
  const r = await runFirstSetup({
    name: text(fd, "name"), email: text(fd, "email"), password: text(fd, "password"), again: text(fd, "again"),
    programName: text(fd, "programName"), timezone: text(fd, "timezone"), start: text(fd, "start") === "empty" ? "empty" : "demo",
  });
  if (!r.ok) return { error: r.error, at: Date.now() };
  await startSession(r.user);
  const m = await db.membership.findFirst({ where: { userId: r.user.id }, orderBy: { id: "asc" } });
  const to = "/intervals?notice=" + encodeURIComponent("This site is set up and you are its administrator.");
  redirect(m ? await groupPath(m.programId, to) : to);                 // straight to the group's address (21 Dec 2026)
}

// ───────────────────────────── who has access (administrators only) ─────────────────────────────
async function linkFor(s: { programId: string; userId: string }, userId: string): Promise<LinkResult> {
  const m = await db.membership.findFirst({ where: { userId, programId: s.programId }, include: { user: true } });
  if (!m) return { ok: false, error: "That person does not have access to this program." };
  if (m.user.disabledAt) return { ok: false, error: "Their sign-in is switched off. Switch it back on first." };
  const made = await createAccessLink(userId, s.userId);
  await record(s, userId, made.purpose === "INVITE" ? "invite-link" : "reset-link");
  return { ok: true, link: `${await siteOrigin()}/join/${made.token}`, purpose: made.purpose, expires: made.expiresAt.toISOString(), email: m.user.email };
}

/** A new one-time link for someone who already has access: an invitation if they have no password yet, otherwise a reset. */
export async function makeLink(userId: string): Promise<LinkResult> {
  const s = await requireOwner();
  const r = await linkFor(s, userId);
  revalidatePath("/access");
  return r;
}

export type DetailsResult = { ok: true; notice: string } | { ok: false; error: string };

/** A new temporary password for someone in this group, emailed to them or shown here once. Replaces any password
 *  they had (and signs them out everywhere): for a lost password, or an account that was never used. */
export async function sendSignInDetails(userId: string): Promise<DetailsResult> {
  const s = await requireOwner();
  const m = await db.membership.findFirst({ where: { userId, programId: s.programId }, include: { user: true } });
  if (!m) return { ok: false, error: "That person does not have access to this group." };
  if (m.user.disabledAt) return { ok: false, error: "Their sign-in is switched off. Switch it back on first." };
  const w = await welcomeNewAccount(userId, { groupName: s.programName, byName: s.userName });
  if (w.kind === "reveal") await revealOnce({ ...w, group: s.programName, programId: s.programId });
  await record(s, userId, "temp-password", { emailed: w.kind === "emailed" });
  revalidatePath("/access");
  return { ok: true, notice: `New temporary password for ${m.user.name}. ${welcomeWords(w)}` };
}

/** Give a participant a sign-in with a temporary password (or, if they already use Cadence, add them and tell them). */
export async function participantSignIn(participantId: string): Promise<DetailsResult> {
  const s = await requireOwner();
  const r = await giveParticipantSignIn(participantId, s);
  if (!r.ok) return r;
  if (r.welcome.kind === "reveal") await revealOnce({ ...r.welcome, group: s.programName, programId: s.programId });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Participant", entityId: participantId, action: "sign-in-made", changes: { emailed: r.welcome.kind === "emailed" } } });
  revalidatePath("/access");
  return { ok: true, notice: welcomeWords(r.welcome) };
}

/** Give a participant a sign-in (as a resident, linked to their own schedule) and make their invitation link. */
export async function inviteParticipant(participantId: string): Promise<LinkResult> {
  const s = await requireOwner();
  const p = await db.participant.findFirst({ where: { id: participantId, programId: s.programId } });
  if (!p) return { ok: false, error: "That participant does not exist." };
  if (!p.email) return { ok: false, error: "Add an email address for this participant first." };
  const g = await grantAccess(s.programId, { name: `${p.firstName} ${p.lastName}`, email: p.email, access: "RESIDENT", participantId });
  if (!g.ok) return g;
  const r = await linkFor(s, g.userId);
  revalidatePath("/access");
  return r;
}

/** Give access to someone who is not a participant (a coordinator or program director, for example). */
export async function addPerson(name: string, email: string, access: "ADMIN"): Promise<LinkResult> {
  const s = await requireOwner();
  if (access !== "ADMIN") return { ok: false, error: "Only group administrators can be added without a participant." };
  const g = await grantAccess(s.programId, { name, email, access });
  if (!g.ok) return g;
  await record(s, g.userId, "grant-access", { access });
  const r = await linkFor(s, g.userId);
  revalidatePath("/access");
  return r;
}

/** Set someone's access level here: Participant, Group Administrator or System Administrator (11 Dec 2026).
 *  System Administrator looks after every group in this system. Only someone who may manage system administrators (a
 *  system administrator for every group, or Cadence with Edit on) can give or take it away; the system always keeps at
 *  least one administrator for every group. Participant needs a participant record in this group. */
export async function changeLevel(userId: string, level: Level3): Promise<Done> {
  const s = await requireOwner();
  if (!(level in LEVEL_NAME)) return { ok: false, error: "Unknown access level." };
  const [m, sa] = await Promise.all([
    db.membership.findFirst({ where: { userId, programId: s.programId }, include: { user: true } }),
    db.systemAdmin.findUnique({ where: { systemId_userId: { systemId: s.systemId, userId } }, include: { user: true, groups: true } }),
  ]);
  const isSys = !!sa && (sa.allGroups || sa.groups.some((g) => g.programId === s.programId));
  if (!m && !isSys) return { ok: false, error: "That person does not have access to this group." };
  const user = m?.user ?? sa!.user;
  const current: Level3 = isSys ? "SYSTEM" : m!.access;
  if (current === level) return { ok: true };
  const mayManageSystem = s.companyAdmin || s.fullSystemAdminOf.includes(s.systemId);

  if (level === "SYSTEM" || current === "SYSTEM") {
    if (!mayManageSystem) return { ok: false, error: "Only a System Administrator for every group in this system can give or take away System Administrator access." };
    if (userId === s.userId && current === "SYSTEM") return { ok: false, error: "You cannot take away your own System Administrator access. Ask another System Administrator to do it." };
  }
  if (level === "RESIDENT" && !m?.participantId) return { ok: false, error: `${user.name} is not a participant in this group, so they cannot be a Participant here. Add them under Participants first, or choose Group Administrator.` };

  if (level === "SYSTEM") {
    if (user.disabledAt) return { ok: false, error: `${user.name}'s sign-in is switched off. Switch it back on first.` };
    const row = await db.systemAdmin.upsert({ where: { systemId_userId: { systemId: s.systemId, userId } }, create: { systemId: s.systemId, userId, allGroups: true }, update: { allGroups: true } });
    await db.systemAdminGroup.deleteMany({ where: { systemAdminId: row.id } });
    await notify([{ userId, programId: null, kind: "account", title: `You administer ${s.systemName} in Cadence`,
      body: `${s.userName} made you a System Administrator of ${s.systemName}: every group in it, and who administers them.`, link: "/system" }]);
    sendSoon();
  } else {
    if (current === "SYSTEM") {
      if (sa!.allGroups && !s.companyAdmin && (await db.systemAdmin.count({ where: { systemId: s.systemId, allGroups: true, userId: { not: userId } } })) === 0)
        return { ok: false, error: "The system needs at least one System Administrator for every group. Make someone else one first." };
      await db.systemAdmin.delete({ where: { id: sa!.id } });
      if (m) await db.membership.update({ where: { id: m.id }, data: { access: level } });
      else await db.membership.create({ data: { programId: s.programId, userId, access: "ADMIN" } });   // level is ADMIN here (RESIDENT needs a participant)
      await db.user.update({ where: { id: userId }, data: { sessionVersion: { increment: 1 } } });    // signed out at once
    } else {
      const r = await setAccessLevel(s.programId, m!.id, level, s.userId);
      if (!r.ok) return r;
    }
  }
  await record(s, userId, "set-access", { access: level, was: current });
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function toggleSignIn(userId: string, enabled: boolean): Promise<Done> {
  const s = await requireOwner();
  const r = await setSignInEnabled(s.programId, userId, enabled, s.userId);
  if (r.ok) await record(s, userId, enabled ? "enable-sign-in" : "disable-sign-in");
  revalidatePath("/access");
  return r.ok ? { ok: true } : r;
}

export async function removePerson(membershipId: string): Promise<Done> {
  const s = await requireOwner();
  const m = await db.membership.findFirst({ where: { id: membershipId, programId: s.programId }, include: { user: true } });
  const r = await removeAccess(s.programId, membershipId, s.userId);
  if (r.ok) await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "User", entityId: r.userId, action: "remove-access", changes: { email: m?.user.email } } });
  revalidatePath("/access");
  return r.ok ? { ok: true } : r;
}

/** Start over: wipe everything in the program and put back an empty one. Asks for the program's name, typed out. */
export async function startOver(_prev: FormMsg, fd: FormData): Promise<FormMsg> {
  const s = await requireOwner();
  const program = await db.program.findUniqueOrThrow({ where: { id: s.programId } });
  if (text(fd, "confirm").trim() !== program.name) return { error: `To confirm, type the program's name exactly: ${program.name}`, at: Date.now() };
  const active = await db.schedule.count({ where: { interval: { programId: s.programId }, runStatus: { in: ["QUEUED", "RUNNING"] } } });
  if (active) return { error: "A schedule is being generated. Wait for it to finish, or cancel it, then try again.", at: Date.now() };
  await wipeProgram(s.programId);
  const name = text(fd, "newName").trim();
  if (name) await db.program.update({ where: { id: s.programId }, data: { name } });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Program", entityId: s.programId, action: "start-over", changes: { was: program.name } } });
  revalidatePath("/", "layout");
  redirect("/settings?notice=" + encodeURIComponent("Everything was removed. This is now an empty program with the standard rules."));
}

export async function signOutEverywhere() {
  const acc = await getAccount();
  if (acc) await db.user.update({ where: { id: acc.userId }, data: { sessionVersion: { increment: 1 } } });
  await endSession();
  redirect("/login");
}
