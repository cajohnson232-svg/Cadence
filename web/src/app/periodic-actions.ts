"use server";
// (19 Dec 2026) A periodic participant's availability, set on their page: dates and date ranges (each with a minimum and
// maximum number of shifts), recurring days (with a minimum and maximum per interval), the institutions and shifts
// they may work, and shifts on or off by date. Every change puts them on (or takes them off) the intervals it touches.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin, withMessage } from "@/lib/auth";
import { db } from "@/lib/db";
import { syncPeriodic } from "@/lib/periodic";
import { instOf } from "@/lib/scope";
import { dayDiff, parseYmd } from "@/lib/util";

const back = (pid: string, kind: "notice" | "error", words: string): never => redirect(`${withMessage(`/participants/${pid}`, kind, words)}#periodic`);
const date = (fd: FormData, k: string) => { const v = String(fd.get(k) ?? "").trim(); return /^\d{4}-\d{2}-\d{2}$/.test(v) ? parseYmd(v) : null; };
const int = (fd: FormData, k: string) => { const v = String(fd.get(k) ?? "").trim(); return v === "" ? null : Number(v); };

async function scope(pid: string) {
  const s = await requireAdmin();
  const p = await db.participant.findFirst({ where: { id: pid, programId: s.programId } });
  if (!p) redirect("/participants?error=" + encodeURIComponent("That participant does not exist."));
  if (!p.periodic) back(pid, "error", "Tick \"This person is a periodic participant\" and save first.");
  return { s, p };
}
async function finish(pid: string, programId: string, words: string) {
  const said = await syncPeriodic(programId, { participantId: pid });
  revalidatePath("/", "layout");
  back(pid, "notice", `${words}${said.length ? ` ${said.join("; ")}.` : ""}`);
}
function counts(pid: string, fd: FormData, days: number | null) {
  const mn = int(fd, "minShifts"), mx = int(fd, "maxShifts");
  if (mn === null || mx === null || !Number.isInteger(mn) || !Number.isInteger(mx) || mn < 0 || mx < 0) back(pid, "error", "Enter a minimum and a maximum number of shifts (whole numbers, 0 or more).");
  if (mn! > mx!) back(pid, "error", "The minimum number of shifts cannot be more than the maximum.");
  if (days !== null && mx! > days) back(pid, "error", `At most one shift a day: the maximum cannot be more than ${days} for ${days} day${days === 1 ? "" : "s"}.`);
  return { minShifts: mn!, maxShifts: mx! };
}

/** Dates or a date range (a single date: leave the last day empty), with its own minimum and maximum. */
export async function addPeriodicRange(pid: string, fd: FormData) {
  const { s } = await scope(pid);
  const a = date(fd, "startDate"), b = date(fd, "endDate") ?? a;
  if (!a || !b) back(pid, "error", "Choose the first day (and the last day, for a range).");
  if (b! < a!) back(pid, "error", "The last day must be on or after the first.");
  if (dayDiff(a!, b!) > 366) back(pid, "error", "A range can be at most a year long.");
  const c = counts(pid, fd, dayDiff(a!, b!) + 1);
  await db.periodicAvailability.create({ data: { participantId: pid, kind: "RANGE", startDate: a, endDate: b, ...c, note: String(fd.get("note") ?? "").trim().slice(0, 200) || null } });
  await finish(pid, s.programId, "Dates added.");
}

/** Recurring days: weekdays, every week or the nth of the month, optionally from / until, with a minimum and maximum per interval. */
export async function addPeriodicRecurring(pid: string, fd: FormData) {
  const { s } = await scope(pid);
  const weekdays = fd.getAll("weekdays").map(Number).filter((w) => Number.isInteger(w) && w >= 0 && w <= 6).sort();
  if (!weekdays.length) back(pid, "error", "Choose at least one day of the week.");
  const nthRaw = String(fd.get("nth") ?? "");
  const nth = nthRaw === "" ? null : Number(nthRaw);
  if (nth !== null && ![1, 2, 3, 4, 5, -1].includes(nth)) back(pid, "error", "Choose how often.");
  const from = date(fd, "startDate"), until = date(fd, "endDate");
  if (from && until && until < from) back(pid, "error", "\"Until\" must be on or after \"from\".");
  const c = counts(pid, fd, null);
  await db.periodicAvailability.create({ data: { participantId: pid, kind: "RECURRING", weekdays: [...new Set(weekdays)], nth, startDate: from, endDate: until, ...c,
    note: String(fd.get("note") ?? "").trim().slice(0, 200) || null } });
  await finish(pid, s.programId, "Recurring days added.");
}

export async function removePeriodicAvailability(pid: string, id: string) {
  const { s } = await scope(pid);
  await db.periodicAvailability.deleteMany({ where: { id, participantId: pid } });
  await finish(pid, s.programId, "Removed.");
}

/** Only these institutions / only these shifts (none ticked: any). */
export async function savePeriodicLimits(pid: string, fd: FormData) {
  const { s } = await scope(pid);
  const [insts, shifts] = await Promise.all([
    db.institution.findMany({ where: { ...instOf(s.programId) }, select: { id: true } }),
    db.shift.findMany({ where: { programId: s.programId }, select: { id: true } }),
  ]);
  const okI = new Set(insts.map((i) => i.id)), okS = new Set(shifts.map((x) => x.id));
  const institutionIds = [...new Set(fd.getAll("institutionIds").map(String))].filter((i) => okI.has(i)).sort();
  const shiftIds = [...new Set(fd.getAll("shiftIds").map(String))].filter((i) => okS.has(i)).sort();
  await db.participant.update({ where: { id: pid }, data: { periodicInstitutionIds: institutionIds, periodicShiftIds: shiftIds } });
  await finish(pid, s.programId, "Institutions and shifts saved.");
}

/** A shift they must work, or must not work, on a date. */
export async function addPeriodicOnOff(pid: string, fd: FormData) {
  const { s } = await scope(pid);
  const d = date(fd, "date"), shiftId = String(fd.get("shiftId") ?? "");
  if (!d) back(pid, "error", "Choose the date.");
  const shift = await db.shift.findFirst({ where: { id: shiftId, programId: s.programId } });
  if (!shift) back(pid, "error", "Choose the shift.");
  const works = fd.get("works") === "on";
  const reason = String(fd.get("reason") ?? "").trim().slice(0, 200) || null;
  await db.periodicShiftOnOff.upsert({ where: { participantId_date_shiftId: { participantId: pid, date: d!, shiftId } },
    create: { participantId: pid, date: d!, shiftId, works, reason }, update: { works, reason } });
  await finish(pid, s.programId, works ? "They will be scheduled on that shift." : "They will not be scheduled on that shift.");
}

export async function removePeriodicOnOff(pid: string, id: string) {
  const { s } = await scope(pid);
  await db.periodicShiftOnOff.deleteMany({ where: { id, participantId: pid } });
  await finish(pid, s.programId, "Removed.");
}
