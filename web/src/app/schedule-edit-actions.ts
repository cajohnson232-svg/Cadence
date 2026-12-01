"use server";

// The schedule editor's server side: check a hand-edited schedule after every move, explain a broken rule, and save the
// edited schedule as a new draft (the one it came from is never changed).
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { checkRows, editorRows, sanitize, toShiftData, type CheckResult, type EditRow } from "@/lib/schedule-edit";
import { explainMove } from "@/lib/schedule-ai";

async function load(sid: string) {
  const s = await requireAdmin();
  const sch = await db.schedule.findFirst({ where: { id: sid, interval: { programId: s.programId } }, include: { interval: true } });
  if (!sch || sch.runStatus !== "DONE" || !sch.inputSnapshot) return { s, sch: null };
  return { s, sch };
}

export async function checkEdit(sid: string, rows: EditRow[]): Promise<CheckResult | { error: string }> {
  const { s, sch } = await load(sid);
  if (!sch) return { error: "That schedule cannot be edited." };
  const { rows: original } = await editorRows(sid);
  const people = new Set((await db.participant.findMany({ where: { programId: s.programId }, select: { id: true } })).map((p) => p.id));
  const clean = sanitize(original, rows, people);
  if (typeof clean === "string") return { error: clean };
  try {
    const r = await checkRows(sch.inputSnapshot, clean);
    return { violations: r.violations, backup: r.backup, over: r.over, short: r.short, open: r.open, unmatched: r.unmatched, goals: r.goals };
  } catch (e) {
    return { error: `The rule check could not run: ${(e as Error).message}` };
  }
}

/** A short explanation from the AI of why a move breaks a rule, with a way out. null when no AI key is set. */
export async function explainEdit(sid: string, move: string, issues: { who: string; text: string; rule: string; asks: string }[]): Promise<{ text: string; by: string } | null> {
  const { sch } = await load(sid);
  if (!sch || !issues.length) return null;
  return explainMove(move.slice(0, 500), issues.slice(0, 8));
}

export async function saveEdit(sid: string, rows: EditRow[], changes: string[]): Promise<{ id: string; url: string } | { error: string }> {
  const { s, sch } = await load(sid);
  if (!sch) return { error: "That schedule cannot be edited." };
  const { rows: original, start } = await editorRows(sid);
  const people = new Set((await db.participant.findMany({ where: { programId: s.programId }, select: { id: true } })).map((p) => p.id));
  const clean = sanitize(original, rows, people);
  if (typeof clean === "string") return { error: clean };
  let checked;
  try { checked = await checkRows(sch.inputSnapshot, clean, true); } catch (e) { return { error: `The rule check could not run: ${(e as Error).message}` }; }
  const base = (sch.label ?? "Schedule").replace(/ \((edited|optimized|AI fix)[^)]*\)$/, "");
  const taken = new Set((await db.schedule.findMany({ where: { intervalId: sch.intervalId }, select: { label: true } })).map((x) => x.label));
  let label = `${base} (edited)`;
  for (let i = 2; taken.has(label); i++) label = `${base} (edited ${i})`;
  const created = await db.$transaction(async (tx) => {
    const n = await tx.schedule.create({ data: {
      intervalId: sch.intervalId, source: "MANUAL", status: "DRAFT", runStatus: "DONE", label, createdById: s.userId,
      inputSnapshot: sch.inputSnapshot as object, inputHash: sch.inputHash, report: { ...(checked.report ?? {}), edited_from: sid, changes: changes.slice(0, 200) },
      startedAt: new Date(), finishedAt: new Date(),
    } });
    await tx.scheduledShift.createMany({ data: toShiftData(n.id, start, clean) });
    await tx.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Schedule", entityId: n.id, action: "edit", changes: { from: sid, moves: changes.length } } });
    return n;
  });
  revalidatePath("/", "layout");
  return { id: created.id, url: `/intervals/${sch.intervalId}/schedules/${created.id}?notice=${encodeURIComponent(`Saved as ${label}, a new draft. ${sch.label ?? "The original"} is unchanged.`)}` };
}
