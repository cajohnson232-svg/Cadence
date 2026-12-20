"use server";
// Swaps on a published schedule.
//
// Participants pick one or more of their shifts (or days) to be off, see suggestions ranked best first (fewest broken
// hard rules, then the least soft harm), and send one. It goes to everyone else in it and to the group administrators;
// it is made on the published schedule the moment the last of them accepts (12 Dec 2026). A person in it without a
// Cadence sign-in cannot answer, so an administrator's approval stands in for theirs. A participant can also ask the
// administrators to find cover.
//
// Group administrators see every rule a swap breaks (hard and soft) and can approve it anyway. They can also find and
// make a swap for anyone directly, and decline any request.
import { revalidatePath } from "next/cache";
import { requireAdmin, requireSession } from "@/lib/auth";
import { withinLimit } from "@/lib/accounts";
import { db } from "@/lib/db";
import { checkTransfers, makeSwap, suggestMany, SwapRefused, type OffScope, type Suggestion, type Transfer } from "@/lib/swaps";
import { transferText } from "@/lib/swap-words";
import { groupPeople, notify, sendSoon, type Note } from "@/lib/notify";
import type { Tx } from "@/lib/db";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const MAX_TRANSFERS = 12;
const fullName = (p: { firstName: string; lastName: string } | null | undefined) => (p ? `${p.firstName} ${p.lastName}` : "Someone");

async function ownRows(rowIds: string[], opts: { readOnlyOk?: boolean } = {}) {
  const s = await requireSession(opts);
  const ids = [...new Set(rowIds.map(String))].slice(0, 8);
  if (!ids.length) return { s, error: "Choose a shift first." };
  const rows = await db.scheduledShift.findMany({ where: { id: { in: ids } }, include: { schedule: { include: { interval: true } } } });
  if (rows.length !== ids.length || rows.some((r) => r.schedule.interval.programId !== s.programId)) return { s, error: "That shift was not found." };
  if (s.access === "RESIDENT" && rows.some((r) => r.participantId !== s.participantId)) return { s, error: "You can only look for swaps for your own shifts." };
  if (rows.some((r) => r.schedule.status !== "PUBLISHED")) return { s, error: "That schedule is no longer published." };
  if (new Set(rows.map((r) => r.scheduleId)).size > 1) return { s, error: "Choose shifts from one schedule (one interval) at a time." };
  if (new Set(rows.map((r) => r.participantId)).size > 1) return { s, error: "Those shifts belong to different people." };
  const order = new Map(ids.map((id, i) => [id, i]));
  return { s, rows: rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!) };
}

/** Suggestions for one shift, or a package for several (a resident's own, or anyone's for an administrator). */
export async function findSwaps(rowIds: string | string[], offs?: OffScope[]) {
  const { s, error } = await ownRows(Array.isArray(rowIds) ? rowIds : [rowIds], { readOnlyOk: true });
  if (error) return { error };
  // each search runs the engine for a few seconds: at most 12 a minute per person, so one person cannot tie up the server
  if (!(await withinLimit(`swap-search:${s.userId}`, 12, 60_000))) return { error: "That is a lot of searches in a minute. Wait a moment and try again." };
  try {
    const clean = Array.isArray(offs) ? offs.slice(0, 8).map((o) => ({ scope: (["shift", "types", "day"].includes(o?.scope) ? o.scope : "shift") as OffScope["scope"],
      categoryIds: Array.isArray(o?.categoryIds) ? o.categoryIds.map(String).slice(0, 20) : [] })) : undefined;
    return await suggestMany(Array.isArray(rowIds) ? rowIds : [rowIds], { allowHard: true, offs: clean });
  } catch (e) {
    return { error: `The swap search could not run: ${(e as Error).message}` };
  }
}

/** The shape of a suggestion sent back from the page: only the transfers matter, and they are checked again later. */
function cleanChoice(c: Any, requester: string, people: Set<string>): Suggestion | null {
  if (!c || !Array.isArray(c.transfers) || !c.transfers.length || c.transfers.length > MAX_TRANSFERS) return null;
  const transfers: Transfer[] = c.transfers.map((t: Any) => ({
    from: String(t.from), to: t.to ? String(t.to) : null,
    item: { kind: t.item?.kind === "backup" ? "backup" : "shift", day: Number(t.item?.day), name: String(t.item?.name ?? "").slice(0, 120),
      start: Number(t.item?.start), end: Number(t.item?.end), ref: String(t.item?.ref ?? "").slice(0, 120), label: String(t.item?.label ?? "").slice(0, 40) },
  }));
  if (transfers[0].from !== requester || transfers.some((t) => !people.has(t.from) || (t.to && !people.has(t.to)) || t.to === t.from || !Number.isFinite(t.item.day))) return null;
  return { kind: String(c.kind ?? "").slice(0, 20) as Suggestion["kind"], score: Number(c.score) || 0, tags: (c.tags ?? []).map(String).slice(0, 12), factors: {}, net: {}, transfers };
}

const itemOf = (row: { dutyDate: Date; startsAt: Date; endsAt: Date; name: string; backup: boolean; shiftId: string | null }, start: Date) => ({
  kind: row.backup ? "backup" : "shift", day: Math.round((row.dutyDate.getTime() - start.getTime()) / 86400000), name: row.name, ref: row.shiftId ?? row.name,
  start: Math.round((row.startsAt.getTime() - start.getTime()) / 60000), end: Math.round((row.endsAt.getTime() - start.getTime()) / 60000),
  label: row.dutyDate.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" }),
});

/** A participant (or an administrator for them) sends a swap: to everyone else in it and the administrators. With no
 *  swap chosen, the administrators are asked to find cover. */
export async function sendSwap(rowIds: string | string[], choice: Any, note: string) {
  const { s, rows, error } = await ownRows(Array.isArray(rowIds) ? rowIds : [rowIds]);
  if (error || !rows) return { error };
  const row = rows[0], owner = row.participantId!;
  const people = new Set((await db.participant.findMany({ where: { programId: s.programId }, select: { id: true } })).map((p) => p.id));
  const chosen = choice ? cleanChoice(choice, owner, people) : null;
  if (choice && !chosen) return { error: "That swap could not be read. Search again and choose it once more." };
  const start = row.schedule.interval.startDate;
  const items = rows.map((r) => itemOf(r, start));
  if (chosen) {
    const given = new Set(chosen.transfers.filter((t) => t.from === owner).map((t) => `${t.item.day}|${t.item.name}`));
    if (items.some((it) => !given.has(`${it.day}|${it.name}`))) return { error: "That swap does not take you off every shift you chose. Search again." };
  }
  for (const it of items) {
    const open = await db.swapRequest.findFirst({ where: { scheduleId: row.scheduleId, participantId: owner, status: "REQUESTED", target: { path: ["day"], equals: it.day } } });
    if (open && (open.target as Any)?.name === it.name) return { error: `A swap for ${it.name} on ${it.label} is already waiting. Withdraw it first to send another.` };
  }
  // the rules it breaks, as the schedule is now: kept with the request for the administrators (checked again when made)
  let breaches: { hard: string[]; soft: string[] } | null = null;
  if (chosen) {
    try { const c = await checkTransfers(row.scheduleId, chosen.transfers); breaches = { hard: c.breaches, soft: c.soft }; }
    catch { breaches = null; }
    if (breaches?.hard.some((b) => / no longer has /.test(b))) return { error: `That swap no longer fits the schedule: ${breaches.hard.join("; ")}. Search again.` };
  }
  const others = chosen ? [...new Set(chosen.transfers.flatMap((t) => [t.from, t.to]).filter((x): x is string => !!x && x !== owner))] : [];
  const signIns = new Map((await db.membership.findMany({ where: { participantId: { in: others }, user: { disabledAt: null } }, select: { participantId: true, userId: true } }))
    .map((m) => [m.participantId!, m.userId]));
  const r = await db.swapRequest.create({ data: {
    programId: s.programId, scheduleId: row.scheduleId, participantId: owner, target: items[0] as Any, targets: items.length > 1 ? (items as Any) : undefined,
    chosen: (chosen ?? undefined) as Any, breaches: (breaches ?? undefined) as Any, note: note.trim().slice(0, 1000) || null, createdById: s.userId,
    parties: { create: others.map((pid) => signIns.has(pid)
      ? { participantId: pid }
      : { participantId: pid, decision: "ACCEPTED" as const, note: "No Cadence sign-in: an administrator's approval stands in for theirs." }) },
  } });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "SwapRequest", entityId: r.id, action: "create", changes: { kind: chosen?.kind ?? "find cover", shifts: items.length, people: others.length } } });
  const names = await nameMap(s.programId);
  const who = names.get(owner) ?? "Someone";
  const what = items.map((it) => `${it.name} on ${it.label}`).join(", ");
  const notes: Note[] = (await groupPeople(s.programId, ["ADMIN"])).filter((m) => m.userId !== s.userId).map((m) => ({
    userId: m.userId, programId: s.programId, kind: "swap-requested", title: `Swap request from ${who}`,
    body: `${who} asked for a swap of ${what}${chosen ? "" : " (please find cover)"}.${breaches?.hard.length ? ` It breaks ${breaches.hard.length} hard rule(s).` : ""}${note.trim() ? ` Note: ${note.trim().slice(0, 300)}` : ""}`,
    link: "/swaps" }));
  for (const pid of others) {
    const uid = signIns.get(pid);
    if (!uid || uid === s.userId) continue;
    const mine = chosen!.transfers.filter((t) => t.from === pid || t.to === pid).map((t) => transferText(t, names, pid));
    notes.push({ userId: uid, programId: s.programId, kind: "swap-asked", title: `${who} asked you to swap`,
      body: `${mine.join("; ")}. Review it and accept or decline in Shift swaps.`, link: "/me/swaps" });
  }
  await notify(notes);
  sendSoon();
  revalidatePath("/", "layout");
  return { ok: true, id: r.id, waitingOn: others.filter((p) => signIns.has(p)).map((p) => names.get(p) ?? "?") };
}

async function nameMap(programId: string) {
  return new Map((await db.participant.findMany({ where: { programId }, select: { id: true, firstName: true, lastName: true } })).map((p) => [p.id, fullName(p)]));
}

/** Make a request once a group administrator and everyone in it have accepted; otherwise leave it waiting.
 *  Returns made, or who it is still waiting for. */
async function tryMake(requestId: string, s: { programId: string; userId: string; userName: string }) {
  const req = await db.swapRequest.findUniqueOrThrow({ where: { id: requestId }, include: { parties: true } });
  const names = await nameMap(req.programId);
  const waiting = req.parties.filter((p) => p.decision !== "ACCEPTED").map((p) => names.get(p.participantId) ?? "?");
  const chosen = req.chosen as Suggestion | null;
  if (!chosen || !req.approvedAt || waiting.length || req.status !== "REQUESTED")
    return { made: false, waiting: [...waiting, ...(req.approvedAt ? [] : ["a group administrator"])] };
  const r = await makeSwap(req.scheduleId, chosen.transfers, { userId: req.approvedById ?? s.userId, note: req.decisionNote ?? "" }, async (tx) => {
    await tx.swapRequest.update({ where: { id: requestId }, data: { status: "APPLIED", decidedById: req.approvedById, decidedAt: new Date() } });
    await tx.auditLog.create({ data: { programId: req.programId, userId: s.userId, entity: "SwapRequest", entityId: requestId, action: "apply", changes: { scheduleId: req.scheduleId, transfers: chosen.transfers.length } } });
    await notify(await swapNotes(tx, { ...s, programId: req.programId }, chosen.transfers, req.participantId, true), tx);
    // the administrators hear that it went live (the one whose click made it knows already)
    const admins = (await groupPeople(req.programId, ["ADMIN"])).filter((m) => m.userId !== s.userId);
    await notify(admins.map((m) => ({ userId: m.userId, programId: req.programId, kind: "swap-made", title: "A swap was made",
      body: `Everyone accepted ${names.get(req.participantId)}'s swap; it is on the published schedule now. ${chosen.transfers.map((t) => transferText(t, names)).join("; ")}.`, link: "/swaps" })), tx);
  }, {
    allowBreaches: true,
    gate: async (tx: Tx) => {
      const [cur] = await tx.$queryRaw<{ status: string; approvedAt: Date | null }[]>`SELECT status::text AS status, "approvedAt" FROM "SwapRequest" WHERE id = ${requestId} FOR UPDATE`;
      if (!cur || cur.status !== "REQUESTED" || !cur.approvedAt) return false;
      return (await tx.swapParty.count({ where: { swapRequestId: requestId, decision: { not: "ACCEPTED" } } })) === 0;
    },
  });
  sendSoon();
  return { made: r.made, waiting: [] as string[], broken: r.broken };
}

/** Someone in a swap another participant sent accepts or declines it. */
export async function answerSwap(requestId: string, accept: boolean, note = "") {
  const s = await requireSession();
  if (!s.participantId) return { error: "Only participants answer swap requests." };
  const party = await db.swapParty.findFirst({ where: { swapRequestId: requestId, participantId: s.participantId }, include: { swapRequest: true } });
  if (!party || party.swapRequest.programId !== s.programId || party.swapRequest.status !== "REQUESTED") return { error: "That request is no longer waiting." };
  if (party.decision !== "PENDING") return { error: "You have already answered this request." };
  const done = await db.swapParty.updateMany({ where: { id: party.id, decision: "PENDING" }, data: { decision: accept ? "ACCEPTED" : "DECLINED", decidedAt: new Date(), note: note.trim().slice(0, 1000) || null } });
  if (done.count !== 1) return { error: "You have already answered this request." };
  const req = party.swapRequest;
  const names = await nameMap(s.programId);
  const me = names.get(s.participantId) ?? s.userName;
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "SwapRequest", entityId: requestId, action: accept ? "accept" : "decline", changes: { by: "participant" } } });
  if (!accept) {
    await db.swapRequest.updateMany({ where: { id: requestId, status: "REQUESTED" }, data: { status: "DECLINED", decidedAt: new Date(), decisionNote: `Declined by ${me}${note.trim() ? `: ${note.trim().slice(0, 500)}` : ""}` } });
    await notifyClosed(requestId, s, `${me} declined`, note);
    revalidatePath("/", "layout");
    return { ok: true, made: false };
  }
  try {
    const r = await tryMake(requestId, s);
    revalidatePath("/", "layout");
    return { ok: true, made: r.made, waiting: r.waiting };
  } catch (e) {
    if (e instanceof SwapRefused) return { ok: true, made: false, error: `You accepted, but it could not be made: ${e.message}` };
    throw e;
  }
}

/** Tell the asker, the others in it and the administrators that a request is closed without a swap. */
async function notifyClosed(requestId: string, s: { programId: string; userId: string }, what: string, note: string) {
  const req = await db.swapRequest.findUniqueOrThrow({ where: { id: requestId }, include: { parties: true } });
  const ids = [req.participantId, ...req.parties.map((p) => p.participantId)];
  const ms = await db.membership.findMany({ where: { participantId: { in: ids } }, select: { participantId: true, userId: true } });
  const t = req.target as Any;
  const users = new Set([...ms.map((m) => m.userId), ...(await groupPeople(s.programId, ["ADMIN"])).map((m) => m.userId)]);
  users.delete(s.userId);
  await notify([...users].map((userId) => ({ userId, programId: s.programId, kind: "swap-decided", title: `Swap request ${what.split(" ").slice(-1)[0]}`,
    body: `${what} the swap request for ${t?.name ?? "a shift"} on ${t?.label ?? "?"}.${note.trim() ? ` Note: ${note.trim().slice(0, 300)}` : ""} No shifts changed.`,
    link: ms.some((m) => m.userId === userId) ? "/me/swaps" : "/swaps" })));
  sendSoon();
}

/** A group administrator approves a request (it is made once everyone in it has accepted, at once if they have), makes
 *  a swap picked on the find page, or makes a different swap for a request (find cover). Breaking rules is allowed:
 *  the administrator has seen them, and `anyway` must be set for a swap that breaks a hard rule. */
export async function applySwap(input: { requestId?: string; rowId?: string; rowIds?: string[]; choice?: Any; note?: string; anyway?: boolean }) {
  const s = await requireAdmin();
  const req = input.requestId ? await db.swapRequest.findFirst({ where: { id: input.requestId, programId: s.programId }, include: { parties: true } }) : null;
  if (input.requestId && (!req || req.status !== "REQUESTED")) return { error: "That request is no longer waiting." };
  const people = new Set((await db.participant.findMany({ where: { programId: s.programId }, select: { id: true } })).map((p) => p.id));

  // a request's own swap: the administrator's approval; made when everyone has accepted
  if (req && !input.choice) {
    if (!req.chosen) return { error: "Choose a swap first (Find options lists them)." };
    const { breaches } = await checkTransfers(req.scheduleId, (req.chosen as Any).transfers).catch(() => ({ breaches: [] as string[] }));
    if (breaches.length && !input.anyway) return { error: "This swap breaks hard rules (listed above). Choose Approve anyway to approve it regardless.", breaches };
    await db.swapRequest.updateMany({ where: { id: req.id, status: "REQUESTED", approvedAt: null }, data: { approvedById: s.userId, approvedAt: new Date(), decisionNote: input.note?.trim() || null } });
    await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "SwapRequest", entityId: req.id, action: "approve", changes: { breaksHardRules: breaches.length } } });
    try {
      const r = await tryMake(req.id, s);
      revalidatePath("/", "layout");
      return r.made ? { ok: true, made: true } : { ok: true, made: false, waiting: r.waiting };
    } catch (e) {
      if (e instanceof SwapRefused) return { error: `Approved, but not made: ${e.message} Search again for other options.` };
      throw e;
    }
  }

  // a swap chosen by the administrator: made now
  let scheduleId: string, chosen: Suggestion | null, owner: string, several: Any[] | undefined;
  if (req) {
    scheduleId = req.scheduleId; owner = req.participantId;
    chosen = cleanChoice(input.choice, req.participantId, people);
  } else {
    const { rows, error } = await ownRows(input.rowIds ?? [input.rowId ?? ""]);
    if (error || !rows) return { error };
    scheduleId = rows[0].scheduleId; owner = rows[0].participantId!;
    chosen = cleanChoice(input.choice, owner, people);
    if (rows.length > 1) {
      // a package for several: it must take the person off every one of them
      several = rows.map((r) => itemOf(r, rows[0].schedule.interval.startDate));
      const given = new Set(chosen?.transfers.filter((t) => t.from === owner).map((t) => `${t.item.day}|${t.item.name}`) ?? []);
      if (chosen && several.some((it) => !given.has(`${it.day}|${it.name}`))) return { error: "That swap does not take them off every shift chosen. Search again." };
    }
  }
  if (!chosen) return { error: "Choose a swap first (Find swaps lists them)." };
  const pre = await checkTransfers(scheduleId, chosen.transfers).catch(() => null);
  if (pre && !pre.ok && !input.anyway) return { error: "This swap breaks hard rules. Choose Make anyway to make it regardless.", breaches: pre.breaches };
  const decided = { decidedById: s.userId, decidedAt: new Date(), decisionNote: input.note?.trim() || null };
  try {
    await makeSwap(scheduleId, chosen.transfers, { userId: s.userId, note: input.note ?? "" }, async (tx) => {
      let id: string;
      if (req) {
        // made once only: a second click, or a second administrator, finds it no longer waiting and nothing is saved
        const done = await tx.swapRequest.updateMany({ where: { id: req.id, status: "REQUESTED" }, data: { status: "APPLIED", chosen: chosen as Any, approvedById: s.userId, approvedAt: new Date(), ...decided } });
        if (done.count !== 1) throw new SwapRefused("this request was already made, declined or withdrawn.");
        id = req.id;
      } else {
        const p = chosen!.transfers[0];
        id = (await tx.swapRequest.create({ data: {
          programId: s.programId, scheduleId, participantId: p.from, target: (several?.[0] ?? p.item) as Any, targets: several as Any, chosen: chosen as Any, status: "APPLIED", createdById: s.userId,
          approvedById: s.userId, approvedAt: new Date(), ...decided,
        } })).id;
      }
      await tx.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "SwapRequest", entityId: id, action: "apply", changes: { scheduleId, transfers: chosen!.transfers.length } } });
      await notify(await swapNotes(tx, s, chosen!.transfers, req?.participantId ?? null, false), tx);
    }, { allowBreaches: !!input.anyway });
    sendSoon();
  } catch (e) {
    if (e instanceof SwapRefused) return { error: `Not made: ${e.message} Search again for other options.` };
    throw e;
  }
  revalidatePath("/", "layout");
  return { ok: true, made: true };
}

export async function declineSwap(requestId: string, note: string) {
  const s = await requireAdmin();
  const req = await db.swapRequest.findFirst({ where: { id: requestId, programId: s.programId, status: "REQUESTED" } });
  if (!req) return { error: "That request is no longer waiting." };
  await db.swapRequest.update({ where: { id: requestId }, data: { status: "DECLINED", decidedById: s.userId, decidedAt: new Date(), decisionNote: note.trim().slice(0, 1000) || null } });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "SwapRequest", entityId: requestId, action: "decline", changes: {} } });
  await notifyClosed(requestId, s, `${s.userName} declined`, note);
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function cancelSwap(requestId: string) {
  const s = await requireSession();
  const req = await db.swapRequest.findFirst({ where: { id: requestId, programId: s.programId, status: "REQUESTED" } });
  if (!req || (s.access === "RESIDENT" && req.participantId !== s.participantId)) return { error: "That request is no longer waiting." };
  const done = await db.swapRequest.updateMany({ where: { id: requestId, status: "REQUESTED" }, data: { status: "CANCELLED", decidedAt: new Date() } });
  if (done.count !== 1) return { error: "That request is no longer waiting." };
  const names = await nameMap(s.programId);
  await notifyClosed(requestId, s, `${names.get(req.participantId) ?? s.userName} withdrew`, "");
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Everyone whose shifts a swap changed (and the person who asked for it) hears about it, each in their own words. */
async function swapNotes(tx: Tx, s: { programId: string; userId: string; userName: string }, transfers: Transfer[], askedBy: string | null, byEveryone: boolean): Promise<Note[]> {
  const ids = [...new Set(transfers.flatMap((t) => [t.from, t.to]).filter((x): x is string => !!x).concat(askedBy ? [askedBy] : []))];
  const [people, members] = await Promise.all([
    tx.participant.findMany({ where: { id: { in: ids } }, select: { id: true, firstName: true, lastName: true } }),
    tx.membership.findMany({ where: { participantId: { in: ids } }, select: { participantId: true, userId: true } }),
  ]);
  const names = new Map(people.map((p) => [p.id, fullName(p)]));
  return members.filter((m) => m.userId !== s.userId).map((m) => {
    const mine = transfers.filter((t) => t.from === m.participantId || t.to === m.participantId);
    return { userId: m.userId, programId: s.programId, kind: "shifts-changed",
      title: m.participantId === askedBy ? "Your swap was made" : "Your shifts changed",
      body: `${byEveryone ? "Everyone accepted the swap and it is on the published schedule now." : `${s.userName} made a swap.`} ${(mine.length ? mine : transfers).map((t) => transferText(t, names, m.participantId ?? undefined)).join("; ")}.`,
      link: "/me/swaps" };
  });
}
