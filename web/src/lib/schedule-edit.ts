// Editing a schedule by hand: the rows the editor works on, the independent rule check after every move (the engine's
// own checker, check.py, run on the inputs the schedule was built from), and saving the result as a new draft.
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { db } from "./db";
import { addDays } from "./util";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

/** One place on one shift: a person, or nobody (an open place). Times are minutes from 00:00 on the interval's first day. */
export type EditRow = {
  key: string; participantId: string | null; shiftId: string | null; specialStaffingShiftId: string | null; name: string;
  day: number; start: number; end: number; categoryId: string; institutionId: string; backup: boolean;
};
import { placeOf, type EditSlot } from "./edit-place";
export { placeOf, type EditSlot };

export type CheckIssue = { resident: string | null; name?: string; text: string };
export type CheckResult = {
  violations: CheckIssue[]; backup: CheckIssue[]; over: { text: string }[]; short: CheckIssue[];
  open: { day: number; name: string; missing: number }[]; unmatched: number; goals: Record<string, number>;
};

const engineDir = () => resolve(/*turbopackIgnore: true*/ process.cwd(), process.env.ENGINE_DIR || "..");
const python = () => process.env.ENGINE_PYTHON || "python3";

export async function editorRows(sid: string): Promise<{ rows: EditRow[]; start: Date }> {
  const sch = await db.schedule.findUniqueOrThrow({ where: { id: sid }, include: { interval: true } });
  const start = sch.interval.startDate;
  const rows = await db.scheduledShift.findMany({ where: { scheduleId: sid }, orderBy: [{ startsAt: "asc" }, { name: "asc" }, { id: "asc" }] });
  const min = (d: Date) => Math.round((d.getTime() - start.getTime()) / 60000);
  return {
    start,
    rows: rows.map((r) => ({
      key: r.id, participantId: r.participantId, shiftId: r.shiftId, specialStaffingShiftId: r.specialStaffingShiftId, name: r.name,
      day: Math.round((r.dutyDate.getTime() - start.getTime()) / 86400000), start: min(r.startsAt), end: min(r.endsAt),
      categoryId: r.categoryId, institutionId: r.institutionId, backup: r.backup,
    })),
  };
}

/** Every clinical shift on every day of a schedule, from its stored report (the engine lists each one with its headcount
 *  limits), with the category and institution each place is stored with. Empty for an old report without that list. */
export async function editorSlots(report: Any, rows: EditRow[], snapshot?: Any): Promise<EditSlot[]> {
  let list = (report?.slots ?? []) as Any[];
  // an engine run's stored report leaves the list out: the rule check's full report has it, from the same inputs
  if (!list.length && snapshot) list = ((await checkRows(snapshot, rows, true)).report?.slots ?? []) as Any[];
  if (!list.length) return [];
  const known = new Map(rows.filter((r) => !r.backup).map((r) => [placeOf(r), r]));
  const refs = [...new Set(list.map((x) => x.ref).filter((x: unknown): x is string => typeof x === "string"))];
  const lines = [...new Set(list.map((x) => x.special_ref).filter(Boolean))] as string[];
  const [shifts, special] = await Promise.all([
    db.shift.findMany({ where: { id: { in: refs } }, select: { id: true, categoryId: true, institutionId: true } }),
    lines.length ? db.specialStaffingShift.findMany({ where: { id: { in: lines } }, select: { id: true, categoryId: true, shift: { select: { categoryId: true } }, day: { select: { institutionId: true } } } }) : [],
  ]);
  const sh = new Map(shifts.map((x) => [x.id, x])), sp = new Map(special.map((x) => [x.id, x]));
  const out: EditSlot[] = [];
  for (const x of list) {
    const shiftId = typeof x.ref === "string" && sh.has(x.ref) ? x.ref : null, line = x.special_ref ? sp.get(x.special_ref) : undefined;
    const base = { shiftId, specialStaffingShiftId: line ? line.id : null, name: x.name as string, day: x.day as number, start: x.start as number, end: x.end as number };
    const row = known.get(placeOf(base));
    const categoryId = row?.categoryId ?? line?.categoryId ?? line?.shift?.categoryId ?? (shiftId ? sh.get(shiftId)!.categoryId : null);
    const institutionId = row?.institutionId ?? line?.day.institutionId ?? (shiftId ? sh.get(shiftId)!.institutionId : null);
    if (!categoryId || !institutionId) continue;
    out.push({ ...base, categoryId, institutionId, need: x.need ?? 0, max: Math.max(x.max ?? 0, x.need ?? 0, 1) });
  }
  return out;
}

/** The inputs a hand edit is checked with (14 Dec 2026): the interval's current setup when it still describes every
 *  shift on the schedule (so shifts added since, such as a new 0-1 shift, can be chosen), otherwise the inputs the
 *  schedule was made from. Kept for two minutes per schedule, so each move does not compile the setup again. */
const inputsCache = new Map<string, { at: number; config: Any; current: boolean; slots: Any[] }>();
export async function editInputs(sch: { id: string; intervalId: string; inputSnapshot: unknown }, rows: EditRow[]): Promise<{ config: Any; current: boolean; slots: Any[] }> {
  const hit = inputsCache.get(sch.id);
  if (hit && Date.now() - hit.at < 120_000) return hit;
  let out = { config: sch.inputSnapshot as Any, current: false, slots: [] as Any[] };
  try {
    const { compileInterval } = await import("./compile");
    const cur = (await compileInterval(sch.intervalId)).config;
    const r = await checkRows(cur, rows, true);
    // the current setup's shifts are offered either way (a shift added since publishing, say)
    out = r.unmatched ? { ...out, slots: r.report?.slots ?? [] } : { config: cur, current: true, slots: r.report?.slots ?? [] };
  } catch { /* the inputs it was made from */ }
  inputsCache.set(sch.id, { at: Date.now(), ...out });
  return out;
}
export const forgetEditInputs = (sid: string) => inputsCache.delete(sid);

/** Every shift on every day the editor offers: the schedule's own (from its report) and the current setup's. */
export async function editorSlotsFor(sch: { id: string; intervalId: string; report: unknown; inputSnapshot: unknown }, rows: EditRow[], check: { report?: Any } | null): Promise<EditSlot[]> {
  const own = ((sch.report as Any)?.slots ?? []) as Any[];
  const now = [...((check?.report?.slots) ?? []), ...(await editInputs(sch, rows)).slots] as Any[];
  const seen = new Set<string>(), list: Any[] = [];
  for (const x of [...now, ...own]) {
    const k = [x.ref ?? "", x.special_ref ?? "", x.name, x.day, x.start, x.end].join("|");
    if (!seen.has(k)) { seen.add(k); list.push(x); }
  }
  return editorSlots({ slots: list }, rows, list.length ? undefined : sch.inputSnapshot);
}

/** Run the engine's independent checker on a schedule given as rows. `report` also returns the full stored report. */
export async function checkRows(config: Any, rows: EditRow[], report = false, examples?: string): Promise<CheckResult & { report?: Any; examples?: Any[]; covered?: string[] }> {
  const dir = mkdtempSync(join(tmpdir(), "cadence-check-"));
  try {
    const clinical = rows.filter((r) => !r.backup && r.participantId);
    writeFileSync(join(dir, "config.json"), JSON.stringify(config));
    writeFileSync(join(dir, "schedule.json"), JSON.stringify(clinical.map((r) => ({ resident: r.participantId, ref: r.shiftId ?? undefined, day: r.day, name: r.name, start: r.start, end: r.end }))));
    writeFileSync(join(dir, "backup.json"), JSON.stringify(rows.filter((r) => r.backup && r.participantId).map((r) => ({ resident: r.participantId, day: r.day, ref: r.shiftId ?? r.name }))));
    const args = ["-u", "check.py", join(dir, "config.json"), "--schedule", join(dir, "schedule.json"), "--backup", join(dir, "backup.json"), "--result", join(dir, "out.json")];
    if (report) args.push("--report");
    if (examples) args.push("--examples", examples);
    await new Promise<void>((ok, bad) => {
      const child = spawn(/*turbopackIgnore: true*/ python(), args, { cwd: engineDir(), stdio: ["ignore", "ignore", "pipe"] });
      let e = "";
      child.stderr.on("data", (c) => (e += c));
      const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
      child.once("error", (x) => { clearTimeout(timer); bad(x); });
      child.once("exit", (code) => { clearTimeout(timer); if (code === 0) ok(); else bad(new Error(e.split("\n").filter(Boolean).slice(-1)[0] || `the rule check stopped (${code})`)); });
    });
    return JSON.parse(readFileSync(join(dir, "out.json"), "utf8"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Rows as ScheduledShift data for a schedule. */
export function toShiftData(scheduleId: string, start: Date, rows: EditRow[]) {
  const at = (m: number) => new Date(start.getTime() + m * 60000);
  return rows.map((r) => ({
    scheduleId, participantId: r.participantId, institutionId: r.institutionId, categoryId: r.categoryId, shiftId: r.shiftId,
    specialStaffingShiftId: r.specialStaffingShiftId, name: r.name, dutyDate: addDays(start, r.day), startsAt: at(r.start), endsAt: at(r.end), backup: r.backup,
  }));
}

/** Keep only rows that are places of the schedule (same shift, day and times), whoever is on them: the original's, and
 *  any other shift its inputs define that day (`slots`), up to that shift's maximum. A move can hand a place to someone
 *  else or leave it open, an extra person can be added to a shift that has room, and an unneeded open place can go. */
export function sanitize(original: EditRow[], edited: EditRow[], people: Set<string>, slots: EditSlot[] = []): EditRow[] | string {
  const place = (r: EditRow) => [r.backup, r.shiftId ?? "", r.specialStaffingShiftId ?? "", r.name, r.day, r.start, r.end, r.categoryId, r.institutionId].join("|");
  const known = new Set([...original.map(place), ...slots.map((x) => place({ ...x, key: "", participantId: null, backup: false }))]);
  const cap = new Map(slots.map((x) => [placeOf(x), x.max]));
  const count = new Map<string, number>();
  for (const r of edited) {
    if (!known.has(place(r))) return `"${r.name}" on day ${r.day + 1} is not a shift of this schedule.`;
    if (r.participantId && !people.has(r.participantId)) return "One of the people is not in this program.";
    if (!r.backup && r.participantId) count.set(placeOf(r), (count.get(placeOf(r)) ?? 0) + 1);
  }
  const before = new Map<string, number>();
  for (const r of original) if (!r.backup && r.participantId) before.set(placeOf(r), (before.get(placeOf(r)) ?? 0) + 1);
  for (const [k, c] of count) {
    const max = Math.max(cap.get(k) ?? 0, before.get(k) ?? 0);
    if (max && c > max) return `More people on "${k.split("|")[2]}" on day ${Number(k.split("|")[3]) + 1} than it can take (${max}).`;
  }
  return edited.map((r) => ({ ...r }));
}
