"use server";
// Swaps on a published schedule. Residents find suggestions for their own shifts and send the one they want (or ask
// for cover); group administrators find suggestions for anyone, and apply a swap, which checks every hard rule again
// on the schedule as it is at that moment, or decline it.
import { revalidatePath } from "next/cache";
import { requireAdmin, requireSession } from "@/lib/auth";
import { withinLimit } from "@/lib/accounts";
import { db } from "@/lib/db";
import { makeSwap, suggestFor, SwapRefused, type Suggestion, type Transfer } from "@/lib/swaps";
import { transferText } from "@/lib/swap-words";
import { groupPeople, notify, sendSoon, type Note } from "@/lib/notify";
import type { Tx } from "@/lib/db";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function ownRow(rowId: string, opts: { readOnlyOk?: boolean } = {}) {
  const s = await requireSession(opts);
  const row = await db.scheduledShift.findUnique({ where: { id: rowId }, include: { schedule: { include: { interval: true } } } });
  if (!row || row.schedule.interval.programId !== s.programId) return { s, error: "That shift was not found." };
  if (s.access === "RESIDENT" && row.participantId !== s.participantId) return { s, error: "You can only look for swaps for your own shifts." };
  if (row.schedule.status !== "PUBLISHED") return { s, error: "That schedule is no longer published." };
  return { s, row };
}

export async function findSwaps(rowId: string) {
  const { s, error } = await ownRow(rowId, { readOnlyOk: true });
  if (error) return { error };
  // each search runs the engine for a few seconds: at most 12 a minute per person, so one person cannot tie up the server
  if (!(await withinLimit(`swap-search:${s.userId}`, 12, 60_000))) return { error: "That is a lot of searches in a minute. Wait a moment and try again." };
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

/** A resident (or an administrator for them) sends a swap to the group administrators: the one chosen, or none ("please find cover"). */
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
  if (open && (open.target as Any)?.name === row.name) return { error: "A swap for this shift is already waiting for your administrators. Withdraw it first to send another." };
  const r = await db.swapRequest.create({ data: {
    programId: s.programId, scheduleId: row.scheduleId, participantId: row.participantId!, target, chosen: (chosen ?? undefined) as Any,
    note: note.trim().slice(0, 1000) || null, createdById: s.userId,
  } });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "SwapRequest", entityId: r.id, action: "create", changes: { kind: chosen?.kind ?? "find cover" } } });
  const who = await db.participant.findUnique({ where: { id: row.participantId! } });
  await notify((await groupPeople(s.programId, ["ADMIN"])).filter((m) => m.userId !== s.userId).map((m) => ({
    userId: m.userId, programId: s.programId, kind: "swap-requested", title: `Swap request from ${who?.firstName} ${who?.lastName}`,
    body: `${who?.firstName} ${who?.lastName} asked for a swap of ${row.name} on ${target.label}${chosen ? "" : " (please find cover)"}.${note.trim() ? ` Note: ${note.trim().slice(0, 300)}` : ""}`,
    link: "/swaps" })));
  sendSoon();
  revalidatePath("/", "layout");
  return { ok: true, id: r.id };
}

/** A group administrator makes a swap: a request's chosen swap, or one picked on the find page. */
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
  const decided = { decidedById: s.userId, decidedAt: new Date(), decisionNote: input.note?.trim() || null };
  try {
    await makeSwap(scheduleId, chosen.transfers, { userId: s.userId, note: input.note ?? "" }, async (tx) => {
      let id: string;
      if (req) {
        // made once only: a second click, or a second administrator, finds it no longer waiting and nothing is saved
        const done = await tx.swapRequest.updateMany({ where: { id: req.id, status: "REQUESTED" }, data: { status: "APPLIED", chosen: chosen as Any, ...decided } });
        if (done.count !== 1) throw new SwapRefused("this request was already made, declined or withdrawn.");
        id = req.id;
      } else {
        const p = chosen!.transfers[0];
        id = (await tx.swapRequest.create({ data: {
          programId: s.programId, scheduleId, participantId: p.from, target: p.item as Any, chosen: chosen as Any, status: "APPLIED", createdById: s.userId, ...decided,
        } })).id;
      }
      await tx.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "SwapRequest", entityId: id, action: "apply", changes: { scheduleId, transfers: chosen!.transfers.length } } });
      await notify(await swapNotes(tx, s, chosen!.transfers, req?.participantId ?? null), tx);
    });
    sendSoon();
  } catch (e) {
    if (e instanceof SwapRefused) return { error: `Not made: ${e.message} Search again for other options.` };
    throw e;
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function declineSwap(requestId: string, note: string) {
  const s = await requireAdmin();
  const req = await db.swapRequest.findFirst({ where: { id: requestId, programId: s.programId, status: "REQUESTED" } });
  if (!req) return { error: "That request is no longer waiting." };
  await db.swapRequest.update({ where: { id: requestId }, data: { status: "DECLINED", decidedById: s.userId, decidedAt: new Date(), decisionNote: note.trim().slice(0, 1000) || null } });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "SwapRequest", entityId: requestId, action: "decline", changes: {} } });
  const asker = await db.membership.findUnique({ where: { participantId: req.participantId } });
  const t = req.target as Any;
  if (asker && asker.userId !== s.userId) {
    await notify([{ userId: asker.userId, programId: s.programId, kind: "swap-decided", title: "Your swap request was declined",
      body: `${s.userName} declined your swap request for ${t?.name ?? "a shift"} on ${t?.label ?? "?"}.${note.trim() ? ` Note: ${note.trim().slice(0, 300)}` : ""} Your shift is unchanged.`, link: "/me" }]);
    sendSoon();
  }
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

/** Everyone whose shifts a swap changed (and the person who asked for it) hears about it, each in their own words. */
async function swapNotes(tx: Tx, s: { programId: string; userId: string; userName: string }, transfers: Transfer[], askedBy: string | null): Promise<Note[]> {
  const ids = [...new Set(transfers.flatMap((t) => [t.from, t.to]).filter((x): x is string => !!x).concat(askedBy ? [askedBy] : []))];
  const [people, members] = await Promise.all([
    tx.participant.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } }),
    tx.membership.findMany({ where: { participantId: { in: ids } }, select: { participantId: true, userId: true } }),
  ]);
  const names = new Map(people.map((p) => [p.id, `${p.firstName} ${p.lastName}`]));
  return members.filter((m) => m.userId !== s.userId).map((m) => {
    const mine = transfers.filter((t) => t.from === m.participantId || t.to === m.participantId);
    return { userId: m.userId, programId: s.programId, kind: "shifts-changed",
      title: m.participantId === askedBy ? "Your swap request was made" : "Your shifts changed",
      body: `${s.userName} made a swap. ${(mine.length ? mine : transfers).map((t) => transferText(t, names, m.participantId ?? undefined)).join("; ")}.`, link: "/me" };
  });
}
