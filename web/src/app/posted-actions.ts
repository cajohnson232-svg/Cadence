"use server";
// Posted shifts (19 Dec 2026). Where a system administrator has turned it on for the group, a participant can post one
// of their upcoming published shifts to the group: they would trade it, or want out of it. It stays theirs; the
// calendar marks it with an asterisk (and can show only posted shifts), and swap searches look at it first. A group
// administrator can take a posting down. It comes down by itself when the shift changes hands (a swap or an edit).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireSession, withMessage } from "@/lib/auth";
import { db } from "@/lib/db";

const back = (where: string, kind: "notice" | "error", words: string): never => redirect(withMessage(where, kind, words));

async function rowFor(rowId: string) {
  const s = await requireSession();
  const row = await db.scheduledShift.findFirst({ where: { id: rowId }, include: { schedule: { include: { interval: { include: { program: true } } } } } });
  if (!row || row.schedule.interval.programId !== s.programId) return back("/me", "error", "That shift was not found.");
  const mine = !!s.participantId && row.participantId === s.participantId;
  if (!mine && s.access !== "ADMIN") return back("/me", "error", "You can only post your own shifts.");
  return { s, row, mine };
}

export async function postShift(rowId: string, fd: FormData) {
  const { s, row } = await rowFor(rowId);
  const where = String(fd.get("back") ?? "/me").startsWith("/") ? String(fd.get("back") ?? "/me") : "/me";
  if (!row.schedule.interval.program.allowPostedShifts) back(where, "error", "Posting shifts is not turned on for this group.");
  if (row.schedule.status !== "PUBLISHED") back(where, "error", "Only shifts on a published schedule can be posted.");
  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  if (row.dutyDate < today) back(where, "error", "That shift has already happened.");
  if (!row.participantId) back(where, "error", "Nobody is on that shift.");
  const note = String(fd.get("note") ?? "").trim().slice(0, 300) || null;
  await db.scheduledShift.update({ where: { id: row.id }, data: { postedAt: new Date(), postedNote: note } });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "ScheduledShift", entityId: row.id, action: "post", changes: { shift: row.name, date: row.dutyDate.toISOString().slice(0, 10), note } } });
  revalidatePath("/", "layout");
  back(where, "notice", `Posted ${row.name} on ${row.dutyDate.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" })} to the group. It is still yours until a swap is made.`);
}

export async function unpostShift(rowId: string, fd: FormData) {
  const { s, row } = await rowFor(rowId);
  const where = String(fd.get("back") ?? "/me").startsWith("/") ? String(fd.get("back") ?? "/me") : "/me";
  await db.scheduledShift.update({ where: { id: row.id }, data: { postedAt: null, postedNote: null } });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "ScheduledShift", entityId: row.id, action: "unpost", changes: { shift: row.name } } });
  revalidatePath("/", "layout");
  back(where, "notice", `${row.name} is no longer posted.`);
}
