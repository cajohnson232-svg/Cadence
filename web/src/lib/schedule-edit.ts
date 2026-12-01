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

/** Keep only rows that are places of the original schedule (same shift, day and times), whoever is on them. A move can
 *  hand a place to someone else or leave it open, and an extra person can be added to a shift that has room. */
export function sanitize(original: EditRow[], edited: EditRow[], people: Set<string>): EditRow[] | string {
  const place = (r: EditRow) => [r.backup, r.shiftId ?? "", r.specialStaffingShiftId ?? "", r.name, r.day, r.start, r.end, r.categoryId, r.institutionId].join("|");
  const known = new Set(original.map(place));
  for (const r of edited) {
    if (!known.has(place(r))) return `"${r.name}" on day ${r.day + 1} is not a shift of this schedule.`;
    if (r.participantId && !people.has(r.participantId)) return "One of the people is not in this program.";
  }
  return edited.map((r) => ({ ...r }));
}
