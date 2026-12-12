// Swaps on a published schedule: finding suggestions, checking one again, and making it. The search and every check are
// the engine's (swaps.py, which uses the same independent checker as everything else); this file feeds it the published
// schedule and the program's current inputs, and writes an applied swap into the published schedule.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { db, type Tx } from "./db";
import { compileInterval } from "./compile";
import { otherGroupShifts, sameOtherGroups } from "./cross-group";
import { checkRows, editorRows, type EditRow } from "./schedule-edit";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export type SwapItem = { kind: "shift" | "backup"; day: number; name: string; start: number; end: number; ref: string; label: string };
export type Transfer = { item: SwapItem; from: string; to: string | null };
export type Suggestion = {
  kind: "give away" | "2-way swap" | "3-way chain" | "3-way cover"; score: number; tags: string[];
  factors: Record<string, number>; net: Record<string, { shifts: number; hours: number; now: number; min: number; max: number }>;
  transfers: Transfer[];
};

const engineDir = () => resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.ENGINE_DIR || "..");
const python = () => process.env.ENGINE_PYTHON || "python3";

async function runSwaps(config: Any, rows: EditRow[], extra: Record<string, unknown>, args: string[]): Promise<Any> {
  const dir = mkdtempSync(join(tmpdir(), "cadence-swaps-"));
  try {
    writeFileSync(join(dir, "config.json"), JSON.stringify(config));
    writeFileSync(join(dir, "schedule.json"), JSON.stringify(rows.filter((r) => !r.backup && r.participantId)
      .map((r) => ({ resident: r.participantId, ref: r.shiftId ?? undefined, day: r.day, name: r.name, start: r.start, end: r.end }))));
    writeFileSync(join(dir, "backup.json"), JSON.stringify(rows.filter((r) => r.backup && r.participantId).map((r) => ({ resident: r.participantId, day: r.day, ref: r.shiftId ?? r.name }))));
    const files: string[] = [];
    for (const [k, v] of Object.entries(extra)) { writeFileSync(join(dir, `${k}.json`), JSON.stringify(v)); files.push(`--${k}`, join(dir, `${k}.json`)); }
    const out = await new Promise<string>((ok, bad) => {
      const child = spawn(/*turbopackIgnore: true*/ python(), ["-u", "swaps.py", join(dir, "config.json"), "--schedule", join(dir, "schedule.json"), "--backup", join(dir, "backup.json"), ...files, ...args],
        { cwd: engineDir(), stdio: ["ignore", "pipe", "pipe"] });
      let o = "", e = "";
      child.stdout.on("data", (c) => (o += c));
      child.stderr.on("data", (c) => (e += c));
      const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
      child.once("error", (x) => { clearTimeout(timer); bad(x); });
      child.once("exit", (code) => { clearTimeout(timer); if (code === 0) ok(o); else bad(new Error(e.split("\n").filter(Boolean).slice(-1)[0] || `the swap search stopped (${code})`)); });
    });
    return JSON.parse(out);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** The published schedule, and the inputs to check it with: the program's inputs as they are now (vacation approved since
 *  publishing, a rule changed), or, when the schedule no longer fits them (a shift's times were changed, say), the inputs
 *  it was built from. */
export async function swapContext(scheduleId: string) {
  const sch = await db.schedule.findUniqueOrThrow({ where: { id: scheduleId }, include: { interval: true } });
  const { rows, start } = await editorRows(scheduleId);
  let config: Any = sch.inputSnapshot, current = false;
  try {
    const c = await compileInterval(sch.intervalId);
    config = c.config; current = true;
    // the schedule was built around these people's shifts in other groups: check swaps against what is published there now
    if (sameOtherGroups(sch.inputSnapshot)) config = { ...config, external: (await otherGroupShifts(sch.intervalId)).external };
  } catch { /* the inputs it was built from */ }
  return { sch, rows, start, config, current, snapshot: sch.inputSnapshot };
}

const targetOf = (r: EditRow, label: string): SwapItem =>
  ({ kind: r.backup ? "backup" : "shift", day: r.day, name: r.name, start: r.start, end: r.end, ref: r.backup ? (r.shiftId ?? r.name) : (r.shiftId ?? ""), label });

async function history(programId: string) {
  const done = await db.swapRequest.findMany({ where: { programId, status: "APPLIED" }, select: { chosen: true } });
  const h: Record<string, number> = {};
  for (const d of done) for (const t of ((d.chosen as Any)?.transfers ?? []) as Transfer[]) if (t.to) { const k = [t.from, t.to].sort().join("|"); h[k] = (h[k] ?? 0) + 1; }
  return h;
}

/** Suggestions for taking the owner of a published row off it. */
export async function suggestFor(rowId: string, opts: { seconds?: number } = {}) {
  const row = await db.scheduledShift.findUniqueOrThrow({ where: { id: rowId }, include: { schedule: { include: { interval: true } } } });
  if (row.schedule.status !== "PUBLISHED") return { error: "Swaps are made on a published schedule; this one is not published." };
  if (!row.participantId) return { error: "Nobody is on that shift." };
  const ctx = await swapContext(row.scheduleId);
  const mine = ctx.rows.find((r) => r.key === rowId)!;
  const label = new Date(ctx.start.getTime() + mine.day * 86400000).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  const target = { resident: row.participantId, ...targetOf(mine, label) };
  const args = ["--seconds", String(opts.seconds ?? 4), "--top", "10"];
  const hist = await history(row.schedule.interval.programId);
  let out = await runSwaps(ctx.config, ctx.rows, { target, history: hist }, args);
  let current = ctx.current;
  if ((out.unmatched ?? 0) > 0 && ctx.snapshot) { out = await runSwaps(ctx.snapshot, ctx.rows, { target, history: hist }, args); current = false; }
  if (out.error) return { error: /not in this schedule/.test(out.error)
    ? `Swaps cannot be worked out for this shift: this person is not among ${row.schedule.interval.name}'s assigned participants in the inputs the schedule is checked with (an imported schedule, say). A chief can still change it with Edit by hand.`
    : out.error as string };
  const dayLabel = (d: number) => new Date(ctx.start.getTime() + d * 86400000).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
  for (const sg of out.suggestions as Suggestion[]) for (const tr of sg.transfers) tr.item.label = dayLabel(tr.item.day);
  return { target: { ...target, ...out.target, label } as SwapItem & { resident: string }, suggestions: out.suggestions as Suggestion[], complete: !!out.complete,
    considered: out.considered as number, current, scheduleId: row.scheduleId, intervalId: row.schedule.intervalId };
}

/** Check a swap again on the schedule as it is now. */
export async function checkTransfers(scheduleId: string, transfers: Transfer[]) {
  const ctx = await swapContext(scheduleId);
  let out = await runSwaps(ctx.config, ctx.rows, { moves: transfers.map((t) => ({ item: t.item, from: t.from, to: t.to })) }, []);
  if ((out.unmatched ?? 0) > 0 && ctx.snapshot) out = await runSwaps(ctx.snapshot, ctx.rows, { moves: transfers }, []);
  return { ok: !!out.ok, breaches: (out.breaches ?? []) as string[], ctx };
}

/** Which stored row a transfer moves: the giver's row for that item. */
function rowFor(rows: EditRow[], t: Transfer) {
  return rows.find((r) => r.participantId === t.from && r.day === t.item.day && r.backup === (t.item.kind === "backup") &&
    (t.item.kind === "backup" ? (r.shiftId ?? r.name) === t.item.ref : r.start === t.item.start && r.name === t.item.name));
}

export class SwapRefused extends Error {}

/** Make a swap on the published schedule, safely when two people make swaps at the same moment.
 *
 *  Swaps on one schedule are made one at a time (a database lock held for the whole step), and the rules are checked
 *  inside that step, on the schedule as it is once any earlier swap is saved: two swaps that are each fine alone but break
 *  a rule together (two shifts handed to one person at the same hour, say) can no longer both be made. Each row changes
 *  hands only if it still belongs to the person giving it, and only while the schedule is still published; otherwise
 *  nothing is saved. `also` runs in the same transaction (marking the request made, the audit log).
 *  Throws SwapRefused with a reason the chief can read. */
export async function makeSwap(scheduleId: string, transfers: Transfer[], by: { userId: string; note: string },
  also: (tx: Tx) => Promise<void>) {
  await db.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"cadence-swap:" + scheduleId}))`;
    const sch = await tx.schedule.findUnique({ where: { id: scheduleId }, select: { status: true } });
    if (sch?.status !== "PUBLISHED") throw new SwapRefused("That schedule is no longer published.");
    const { ok, breaches, ctx } = await checkTransfers(scheduleId, transfers);
    if (!ok) throw new SwapRefused(`on the schedule as it is now, this swap would break ${breaches.length === 1 ? "a hard rule" : "hard rules"}: ${breaches.slice(0, 5).join("; ")}.`);
    const rows = ctx.rows.map((r) => ({ ...r }));
    const changes: { id: string; from: string; to: string | null }[] = [];
    for (const t of transfers) {
      const r = rowFor(rows, t);
      if (!r) throw new SwapRefused(`${t.item.name} on ${t.item.label} is no longer that person's.`);
      r.participantId = t.to;
      changes.push({ id: r.key, from: t.from, to: t.to });
    }
    for (const c of changes) {
      const done = await tx.scheduledShift.updateMany({ where: { id: c.id, scheduleId, participantId: c.from }, data: { participantId: c.to } });
      if (done.count !== 1) throw new SwapRefused("someone else changed one of these shifts a moment ago.");
    }
    const checked = await checkRows(ctx.current ? ctx.config : ctx.snapshot, rows, true).catch(() => null);
    const old = (ctx.sch.report ?? {}) as Any;
    const report = { ...(checked?.report ?? old), swaps: [...(old.swaps ?? []), { at: new Date().toISOString(), by: by.userId, note: by.note, transfers }] };
    const kept = await tx.schedule.updateMany({ where: { id: scheduleId, status: "PUBLISHED" }, data: { report } });
    if (kept.count !== 1) throw new SwapRefused("That schedule was unpublished a moment ago.");
    await also(tx);
  }, { maxWait: 30_000, timeout: 120_000 });
}

export { transferText } from "./swap-words";
