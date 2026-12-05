"use server";
// Swaps on a published schedule. Residents find suggestions for their own shifts and send the one they want (or ask
// for cover); chiefs and administrators find suggestions for anyone, and apply a swap, which checks every hard rule again
// on the schedule as it is at that moment, or decline it.
import { revalidatePath } from "next/cache";
import { requireAdmin, requireSession } from "@/lib/auth";
import { db } from "@/lib/db";
import { applyTransfers, checkTransfers, suggestFor, type Suggestion, type Transfer } from "@/lib/swaps";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function ownRow(rowId: string) {
  const s = await requireSession();
  const row = await db.scheduledShift.findUnique({ where: { id: rowId }, include: { schedule: { include: { interval: true } } } });
  if (!row || row.schedule.interval.programId !== s.programId) return { s, error: "That shift was not found." };
  if (s.access === "RESIDENT" && row.participantId !== s.participantId) return { s, error: "You can only look for swaps for your own shifts." };
  if (row.schedule.status !== "PUBLISHED") return { s, error: "That schedule is no longer published." };
  return { s, row };
}

export async function findSwaps(rowId: string) {
  const { error } = await ownRow(rowId);
  if (error) return { error };
  try {
    return await suggestFor(rowId);
  } catch (e) {
    return { error: `The swap search could not run: ${(e as Error).message}` };
  }
}

/** The shape of a suggestion sent back from the page: only the transfers matter, and they are checked again later. */
function cleanChoice(c: Any, requester: string, people: Set<string>): Suggestion | null {
  if (!c || !Array.isArray(c.transfers) || !c.transfers.length || c.transfers.length > 4) return null;
  const transfers: Transfer[] = c.transfers.map((t: Any) => ({
    from: String(t.from), to: t.to ? String(t.to) : null,
    item: { kind: t.item?.kind === "backup" ? "backup" : "shift", day: Number(t.item?.day), name: String(t.item?.name ?? "").slice(0, 120),
      start: Number(t.item?.start), end: Number(t.item?.end), ref: String(t.item?.ref ?? "").slice(0, 120), label: String(t.item?.label ?? "").slice(0, 40) },
  }));
  if (transfers[0].from !== requester || transfers.some((t) => !people.has(t.from) || (t.to && !people.has(t.to)) || !Number.isFinite(t.item.day))) return null;
  return { kind: c.kind, score: Number(c.score) || 0, tags: (c.tags ?? []).map(String).slice(0, 12), factors: {}, net: {}, transfers };
}

/** A resident (or a chief for them) sends a swap to the chiefs: the one chosen, or none ("please find cover"). */
export async function sendSwap(rowId: string, choice: Any, note: string) {
  const { s, row, error } = await ownRow(rowId);
  if (error || !row) return { error };
  const people = new Set((await db.participant.findMany({ where: { programId: s.programId }, select: { id: true } })).map((p) => p.id));
  const chosen = choice ? cleanChoice(choice, row.participantId!, people) : null;
  if (choice && !chosen) return { error: "That swap could not be read. Search again and choose it once more." };
  const start = row.schedule.interval.startDate;
  const day = Math.round((row.dutyDate.getTime() - start.getTime()) / 86400000);
  const target = { kind: row.backup ? "backup" : "shift", day, name: row.name, ref: row.shiftId ?? row.name,
    start: Math.round((row.startsAt.getTime() - start.getTime()) / 60000), end: Math.round((row.endsAt.getTime() - start.getTime()) / 60000),
    label: row.dutyDate.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }) };
  const open = await db.swapRequest.findFirst({ where: { scheduleId: row.scheduleId, participantId: row.participantId!, status: "REQUESTED", target: { path: ["day"], equals: day } } });
  if (open && (open.target as Any)?.name === row.name) return { error: "A swap for this shift is already waiting for the chiefs. Withdraw it first to send another." };
  const r = await db.swapRequest.create({ data: {
    programId: s.programId, scheduleId: row.scheduleId, participantId: row.participantId!, target, chosen: (chosen ?? undefined) as Any,
    note: note.trim().slice(0, 1000) || null, createdById: s.userId,
  } });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "SwapRequest", entityId: r.id, action: "create", changes: { kind: chosen?.kind ?? "find cover" } } });
  revalidatePath("/", "layout");
  return { ok: true, id: r.id };
}

/** A chief or administrator makes a swap: a request's chosen swap, or one picked on the find page. */
export async function applySwap(input: { requestId?: string; rowId?: string; choice?: Any; note?: string }) {
  const s = await requireAdmin();
  let req = input.requestId ? await db.swapRequest.findFirst({ where: { id: input.requestId, programId: s.programId } }) : null;
  if (input.requestId && (!req || req.status !== "REQUESTED")) return { error: "That request is no longer waiting." };
  let scheduleId: string, chosen: Suggestion | null;
  const people = new Set((await db.participant.findMany({ where: { programId: s.programId }, select: { id: true } })).map((p) => p.id));
  if (req) {
    scheduleId = req.scheduleId;
    chosen = input.choice ? cleanChoice(input.choice, req.participantId, people) : (req.chosen as Suggestion | null);
  } else {
    const { row, error } = await ownRow(input.rowId ?? "");
    if (error || !row) return { error };
    scheduleId = row.scheduleId;
    chosen = cleanChoice(input.choice, row.participantId!, people);
  }
  if (!chosen) return { error: "Choose a swap first (Find swaps lists them)." };
  const sch = await db.schedule.findUnique({ where: { id: scheduleId } });
  if (sch?.status !== "PUBLISHED") return { error: "That schedule is no longer published." };
  const { ok, breaches, ctx } = await checkTransfers(scheduleId, chosen.transfers);
  if (!ok) return { error: `Not made: on the schedule as it is now, this swap would break ${breaches.length === 1 ? "a hard rule" : "hard rules"}: ${breaches.slice(0, 5).join("; ")}. Search again for other options.` };
  try {
    await applyTransfers(scheduleId, chosen.transfers, ctx, { userId: s.userId, note: input.note ?? "" });
  } catch (e) {
    return { error: `Not made: ${(e as Error).message} Search again.` };
  }
  if (req) {
    await db.swapRequest.update({ where: { id: req.id }, data: { status: "APPLIED", chosen: chosen as Any, decidedById: s.userId, decidedAt: new Date(), decisionNote: input.note?.trim() || null } });
  } else {
    const p = chosen.transfers[0];
    req = await db.swapRequest.create({ data: {
      programId: s.programId, scheduleId, participantId: p.from, target: p.item as Any, chosen: chosen as Any, status: "APPLIED",
      createdById: s.userId, decidedById: s.userId, decidedAt: new Date(), decisionNote: input.note?.trim() || null,
    } });
  }
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "SwapRequest", entityId: req.id, action: "apply", changes: { scheduleId, transfers: chosen.transfers.length } } });
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function declineSwap(requestId: string, note: string) {
  const s = await requireAdmin();
  const req = await db.swapRequest.findFirst({ where: { id: requestId, programId: s.programId, status: "REQUESTED" } });
  if (!req) return { error: "That request is no longer waiting." };
  await db.swapRequest.update({ where: { id: requestId }, data: { status: "DECLINED", decidedById: s.userId, decidedAt: new Date(), decisionNote: note.trim().slice(0, 1000) || null } });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "SwapRequest", entityId: requestId, action: "decline", changes: {} } });
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function cancelSwap(requestId: string) {
  const s = await requireSession();
  const req = await db.swapRequest.findFirst({ where: { id: requestId, programId: s.programId, status: "REQUESTED" } });
  if (!req || (s.access === "RESIDENT" && req.participantId !== s.participantId)) return { error: "That request is no longer waiting." };
  await db.swapRequest.update({ where: { id: requestId }, data: { status: "CANCELLED", decidedAt: new Date() } });
  revalidatePath("/", "layout");
  return { ok: true };
}
