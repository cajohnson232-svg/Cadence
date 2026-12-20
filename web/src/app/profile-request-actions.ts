"use server";
// (19 Dec 2026) Changing your own name, email or phone: a participant asks from Your account, and a group administrator
// approves or denies it on the participant's page. Approving changes the participant and, when they sign in to
// Cadence, the name and email of their sign-in too (the email they sign in with changes with it).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, requireSession, withMessage } from "@/lib/auth";
import { cleanEmail, looksLikeEmail } from "@/lib/accounts";
import { db } from "@/lib/db";
import { groupPeople, notify, sendSoon } from "@/lib/notify";

const back = (where: string, kind: "notice" | "error", words: string): never => redirect(withMessage(where, kind, words));
const field = (fd: FormData, k: string, max = 120) => String(fd.get(k) ?? "").trim().slice(0, max);

export async function requestProfileChange(fd: FormData) {
  const s = await requireSession();
  if (!s.participantId) back("/account", "error", "This sign-in is not linked to a participant.");
  const p = await db.participant.findUniqueOrThrow({ where: { id: s.participantId! } });
  const firstName = field(fd, "firstName"), lastName = field(fd, "lastName"), email = cleanEmail(field(fd, "email", 200)), phone = field(fd, "phone", 40);
  const change = {
    firstName: firstName && firstName !== p.firstName ? firstName : null,
    lastName: lastName && lastName !== p.lastName ? lastName : null,
    email: email && email !== p.email.toLowerCase() ? email : null,
    phone: phone !== (p.phone ?? "") ? phone : null,
  };
  if (change.email && !looksLikeEmail(change.email)) back("/account", "error", "That email address does not look right.");
  if (change.phone && !/^[0-9+().\s-]{7,40}$/.test(change.phone)) back("/account", "error", "That phone number does not look right.");
  if (!Object.values(change).some((v) => v !== null)) back("/account", "error", "Nothing is different from what is on file.");
  const note = field(fd, "note", 500) || null;
  await db.$transaction(async (tx) => {
    // one request at a time: a new one replaces any still waiting
    await tx.profileRequest.deleteMany({ where: { participantId: p.id, status: "PENDING" } });
    const r = await tx.profileRequest.create({ data: { programId: s.programId, participantId: p.id, userId: s.userId, ...change, note } });
    await tx.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "ProfileRequest", entityId: r.id, action: "create", changes: change } });
    const what = describe(change, p);
    await notify((await groupPeople(s.programId, ["ADMIN"])).filter((m) => m.userId !== s.userId).map((m) => ({ userId: m.userId, programId: s.programId, kind: "profile-requested",
      title: `${p.firstName} ${p.lastName} asked to update their details`, body: `${what}.${note ? ` Note: ${note}` : ""} Approve or deny it on their page.`, link: `/participants/${p.id}` })), tx);
  });
  sendSoon();
  revalidatePath("/", "layout");
  back("/account", "notice", "Sent to your group administrators. Your details change once one of them approves it.");
}

export async function withdrawProfileRequest(id: string) {
  const s = await requireSession();
  await db.profileRequest.deleteMany({ where: { id, participantId: s.participantId ?? "-", status: "PENDING" } });
  revalidatePath("/", "layout");
  back("/account", "notice", "Request withdrawn.");
}

export async function decideProfileRequest(id: string, approve: boolean, fd: FormData) {
  const s = await requireAdmin();
  const r = await db.profileRequest.findFirst({ where: { id, programId: s.programId, status: "PENDING" }, include: { participant: { include: { membership: { include: { user: true } } } } } });
  const where = r ? `/participants/${r.participantId}` : "/participants";
  if (!r) back(where, "error", "That request was not found, or has already been decided.");
  const p = r!.participant, user = p.membership?.user ?? null;
  const decisionNote = field(fd, "decisionNote", 500) || null;
  if (approve) {
    if (r!.email) {
      if (await db.participant.findFirst({ where: { programId: s.programId, email: { equals: r!.email, mode: "insensitive" }, id: { not: p.id } } }))
        back(where, "error", `Someone else in this group already has ${r!.email}. Nothing was changed.`);
      if (user && await db.user.findFirst({ where: { email: r!.email, id: { not: user.id } } }))
        back(where, "error", `Another Cadence sign-in already uses ${r!.email}. Nothing was changed.`);
    }
  }
  await db.$transaction(async (tx) => {
    const ok = await tx.profileRequest.updateMany({ where: { id: r!.id, status: "PENDING" }, data: { status: approve ? "APPROVED" : "DENIED", decidedById: s.userId, decidedAt: new Date(), decisionNote } });
    if (ok.count !== 1) throw new Error("That request was decided a moment ago.");
    if (approve) {
      const data = { ...(r!.firstName ? { firstName: r!.firstName } : {}), ...(r!.lastName ? { lastName: r!.lastName } : {}), ...(r!.email ? { email: r!.email } : {}),
        ...(r!.phone !== null ? { phone: r!.phone || null } : {}) };
      await tx.participant.update({ where: { id: p.id }, data });
      if (user && (r!.firstName || r!.lastName || r!.email))
        await tx.user.update({ where: { id: user.id }, data: { ...(r!.email ? { email: r!.email } : {}),
          ...(r!.firstName || r!.lastName ? { name: `${r!.firstName ?? p.firstName} ${r!.lastName ?? p.lastName}` } : {}) } });
    }
    await tx.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "ProfileRequest", entityId: r!.id, action: approve ? "approve" : "deny", changes: { decisionNote } } });
    if (user) await notify([{ userId: user.id, programId: s.programId, kind: "profile-decided", title: approve ? "Your details were updated" : "Your request to update your details was denied",
      body: `${describe(r!, p)}.${decisionNote ? ` ${s.userName}: ${decisionNote}` : ""}${approve && r!.email ? ` You now sign in with ${r!.email}.` : ""}`, link: "/account" }], tx);
  });
  sendSoon();
  revalidatePath("/", "layout");
  back(where, "notice", approve ? `Approved: ${p.firstName} ${p.lastName}'s details are updated.` : "Denied.");
}

function describe(c: { firstName: string | null; lastName: string | null; email: string | null; phone: string | null }, p: { firstName: string; lastName: string; email: string; phone: string | null }) {
  const parts: string[] = [];
  if (c.firstName || c.lastName) parts.push(`name ${p.firstName} ${p.lastName} → ${c.firstName ?? p.firstName} ${c.lastName ?? p.lastName}`);
  if (c.email) parts.push(`email ${p.email} → ${c.email}`);
  if (c.phone !== null) parts.push(`phone ${p.phone || "(none)"} → ${c.phone || "(none)"}`);
  return parts.join("; ").replace(/^./, (x) => x.toUpperCase());
}
