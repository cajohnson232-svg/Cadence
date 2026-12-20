// Periodic participants (19 Dec 2026): someone around for a month or less, sporadically available, or on recurring but
// infrequent days. They belong to a group, but their availability is kept by date, so it can cross interval lines:
//   - date ranges (a single date is a range of one day), each with its own minimum and maximum number of shifts
//   - recurring days (every Saturday; the third Thursday of each month), optionally from / until dates, with a minimum and
//     maximum number of shifts on those days in each interval
//   - optionally only some institutions and some shifts; shifts on or off on given dates
// They are put on every interval their availability falls in automatically (an assignment with the group's
// "Periodic Participant" role, the only role they can have), and taken off again when it no longer does (while the
// interval is a draft with nothing published). Their shifts on / off by date are copied into each interval. Compiling
// an interval turns the rest into the engine's terms (see periodicTerms).
import { db, type Tx } from "./db";
import { addDays, dayDiff, ymd } from "./util";

type C = Tx | typeof db;
export const PERIODIC_ROLE = "Periodic Participant";
export const NTH = [{ v: "", label: "Every week" }, { v: "1", label: "The 1st of the month" }, { v: "2", label: "The 2nd of the month" }, { v: "3", label: "The 3rd of the month" },
  { v: "4", label: "The 4th of the month" }, { v: "5", label: "The 5th of the month" }, { v: "-1", label: "The last of the month" }];
export const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export type Avail = { id: string; kind: string; startDate: Date | null; endDate: Date | null; weekdays: number[]; nth: number | null; minShifts: number; maxShifts: number; note?: string | null };

/** The group's "Periodic Participant" role, made if missing (every group has one). */
export async function ensurePeriodicRole(c: C, programId: string) {
  const r = await c.role.findFirst({ where: { programId, periodic: true } });
  if (r) return r;
  const named = await c.role.findFirst({ where: { programId, name: PERIODIC_ROLE } });
  if (named) return c.role.update({ where: { id: named.id }, data: { periodic: true } });
  return c.role.create({ data: { programId, name: PERIODIC_ROLE, level: 0, contractUnit: "SHIFTS", defaultMinShifts: 0, defaultMaxShifts: 0, periodic: true } });
}

const weekday = (d: Date) => (d.getUTCDay() + 6) % 7;                  // 0 = Monday
/** Is d the nth (1-5, or -1 = last) of its weekday in its month? */
function nthOfMonth(d: Date, nth: number) {
  const k = Math.floor((d.getUTCDate() - 1) / 7) + 1;
  if (nth > 0) return k === nth;
  return addDays(d, 7).getUTCMonth() !== d.getUTCMonth();
}
/** Does a recurring entry fall on d? */
export function recursOn(a: Avail, d: Date) {
  if (a.kind !== "RECURRING") return false;
  if ((a.startDate && d < a.startDate) || (a.endDate && d > a.endDate)) return false;
  return a.weekdays.includes(weekday(d)) && (a.nth == null || nthOfMonth(d, a.nth));
}
export const inRange = (a: Avail, d: Date) => a.kind === "RANGE" && !!a.startDate && !!a.endDate && a.startDate <= d && d <= a.endDate;
/** Is the person available on d? */
export const availableOn = (list: Avail[], d: Date) => list.some((a) => inRange(a, d) || recursOn(a, d));
/** Is any day from..to available? */
export function availableIn(list: Avail[], from: Date, to: Date) {
  for (let d = from; d <= to; d = addDays(d, 1)) if (availableOn(list, d)) return true;
  return false;
}

/** In words, for lists. */
export function availText(a: Avail) {
  const shifts = `${a.minShifts === a.maxShifts ? a.minShifts : `${a.minShifts}–${a.maxShifts}`} shift${a.maxShifts === 1 ? "" : "s"}`;
  const fmt = (d: Date) => d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  if (a.kind === "RANGE") return `${a.startDate && a.endDate && ymd(a.startDate) === ymd(a.endDate) ? fmt(a.startDate) : `${fmt(a.startDate!)} – ${fmt(a.endDate!)}`}: ${shifts}`;
  const days = a.weekdays.map((w) => WEEKDAYS[w] + "s").join(", ");
  const which = a.nth == null ? `Every ${days.replace(/s(,|$)/g, "$1")}` : `The ${NTH.find((x) => x.v === String(a.nth))?.label.replace("The ", "").replace(" of the month", "")} ${days.replace(/s(,|$)/g, "$1")} of each month`;
  const bounds = a.startDate || a.endDate ? ` (${a.startDate ? `from ${fmt(a.startDate)}` : ""}${a.startDate && a.endDate ? " " : ""}${a.endDate ? `until ${fmt(a.endDate)}` : ""})` : "";
  return `${which}${bounds}: ${shifts} in each interval`;
}

/**
 * Keep periodic participants' interval assignments and shifts on / off in step with their availability. For one
 * person (participantId), one interval (intervalId), or the whole group. Returns what changed, in words.
 */
export async function syncPeriodic(programId: string, opts: { participantId?: string; intervalId?: string } = {}) {
  const role = await ensurePeriodicRole(db, programId);
  const people = await db.participant.findMany({ where: { programId, ...(opts.participantId ? { id: opts.participantId } : { periodic: true }), archivedAt: null },
    include: { periodicAvailability: true, periodicShiftOnOff: true } });
  const intervals = await db.interval.findMany({ where: { programId, archivedAt: null, ...(opts.intervalId ? { id: opts.intervalId } : {}) },
    include: { schedules: { where: { status: "PUBLISHED" }, select: { id: true } } } });
  const said: string[] = [];
  for (const p of people) {
    for (const iv of intervals) {
      const asg = await db.assignment.findMany({ where: { participantId: p.id, startDate: { lte: iv.endDate }, endDate: { gte: iv.startDate } } });
      const wanted = p.periodic && !p.archivedAt && p.active && availableIn(p.periodicAvailability, iv.startDate, iv.endDate);
      const editable = iv.status === "DRAFT" && !iv.schedules.length;
      if (wanted && (editable || asg.length)) {          // added only to a draft interval with nothing published
        let a = asg.find((x) => x.intervalId === iv.id) ?? asg[0];
        if (!a) {
          a = await db.assignment.create({ data: { programId, participantId: p.id, intervalId: iv.id, roleId: role.id, startDate: iv.startDate, endDate: iv.endDate, periodic: true,
            notes: "Made automatically from their periodic availability." } });
          said.push(`${p.firstName} ${p.lastName} added to ${iv.name}`);
        } else if (a.roleId !== role.id && editable) {
          await db.assignment.update({ where: { id: a.id }, data: { roleId: role.id } });            // the only role they can have
        }
        // their institutions, when restricted (one row: every shift at it; several: no shares, the engine chooses)
        if (editable) {
          const want = p.periodicInstitutionIds;
          const have = (await db.assignmentInstitution.findMany({ where: { assignmentId: a.id } })).map((x) => x.institutionId);
          if (want.join() !== [...have].sort().join() && (want.length || a.periodic)) {
            await db.assignmentInstitution.deleteMany({ where: { assignmentId: a.id } });
            if (want.length) await db.assignmentInstitution.createMany({ data: want.map((i) => ({ assignmentId: a!.id, institutionId: i })) });
          }
        }
      } else if (editable && !wanted) {
        const auto = asg.filter((x) => x.periodic && x.intervalId === iv.id);
        if (auto.length) {
          await db.assignment.deleteMany({ where: { id: { in: auto.map((x) => x.id) } } });
          said.push(`${p.firstName} ${p.lastName} taken off ${iv.name} (no availability in it)`);
        }
      }
      // shifts on / off by date, copied into the interval (only while it is a draft)
      if (editable) {
        await db.shiftOnOff.deleteMany({ where: { participantId: p.id, intervalId: iv.id, periodic: true } });
        if (wanted) {
          const rows = p.periodicShiftOnOff.filter((x) => x.date >= iv.startDate && x.date <= iv.endDate);
          for (const x of rows)
            await db.shiftOnOff.upsert({ where: { participantId_date_shiftId: { participantId: p.id, date: x.date, shiftId: x.shiftId } },
              create: { programId, participantId: p.id, intervalId: iv.id, date: x.date, shiftId: x.shiftId, works: x.works, reason: x.reason ?? "From their periodic availability", periodic: true },
              update: { works: x.works, reason: x.reason ?? "From their periodic availability", periodic: true } });
        }
      }
    }
  }
  return said;
}

/**
 * What compiling an interval needs for one periodic participant: the days they cannot work (not available), their
 * number of shifts, and count rules (a minimum and maximum for each date range, and for the recurring days).
 *
 * A date range that crosses into another interval keeps one minimum and maximum: shifts already published for it in
 * the other interval are taken off, and what is left is shared by the days in each interval not yet published (the
 * minimum rounded down, the maximum up). Recurring days count only where no date range covers the day.
 */
export async function periodicTerms(p: { id: string; periodicAvailability: Avail[] }, programId: string, start: Date, end: Date) {
  const n = dayDiff(start, end) + 1;
  const list = p.periodicAvailability;
  const days = Array.from({ length: n }, (_, i) => addDays(start, i));
  const free = days.map((d) => availableOn(list, d));
  const ranges = list.filter((a) => a.kind === "RANGE" && a.startDate && a.endDate && a.startDate <= end && a.endDate >= start);
  // published shifts of theirs outside this interval (for ranges that cross it), and the days already published
  const outside = ranges.filter((a) => a.startDate! < start || a.endDate! > end);
  let worked: Date[] = [], publishedDays = new Set<string>();
  if (outside.length) {
    const lo = new Date(Math.min(...outside.map((a) => a.startDate!.getTime()))), hi = new Date(Math.max(...outside.map((a) => a.endDate!.getTime())));
    const [rows, pubs] = await Promise.all([
      db.scheduledShift.findMany({ where: { participantId: p.id, backup: false, schedule: { status: "PUBLISHED" }, dutyDate: { gte: lo, lte: hi }, NOT: { shift: { countsTowardTotal: false } } },
        select: { dutyDate: true } }),
      db.interval.findMany({ where: { programId, schedules: { some: { status: "PUBLISHED" } }, startDate: { lte: hi }, endDate: { gte: lo } }, select: { startDate: true, endDate: true } }),
    ]);
    worked = rows.map((r) => r.dutyDate).filter((d) => d < start || d > end);
    for (const iv of pubs) for (let d = iv.startDate; d <= iv.endDate; d = addDays(d, 1)) if (d < start || d > end) publishedDays.add(ymd(d));
  }
  const counts: { label: string; from_day: number; to_day: number; days?: number[]; min: number; max: number }[] = [];
  let lo = 0, hi = 0;
  for (const a of ranges) {
    const f = Math.max(0, dayDiff(start, a.startDate!)), t = Math.min(n - 1, dayDiff(start, a.endDate!));
    const here = t - f + 1;
    const before = worked.filter((d) => d >= a.startDate! && d <= a.endDate!).length;
    let open = 0;                                        // days of the range in other intervals not yet published
    for (let d = a.startDate!; d <= a.endDate!; d = addDays(d, 1)) if ((d < start || d > end) && !publishedDays.has(ymd(d))) open++;
    const remMin = Math.max(0, a.minShifts - before), remMax = Math.max(0, a.maxShifts - before);
    const share = here / (here + open);
    const mn = Math.min(here, share >= 1 ? remMin : Math.floor(remMin * share)), mx = Math.min(here, share >= 1 ? remMax : Math.ceil(remMax * share));
    const label = `${ymd(a.startDate!)}${ymd(a.startDate!) === ymd(a.endDate!) ? "" : ` to ${ymd(a.endDate!)}`}`;
    counts.push({ label, from_day: f, to_day: t, min: Math.min(mn, mx), max: mx });
    lo += Math.min(mn, mx); hi += mx;
  }
  for (const a of list.filter((x) => x.kind === "RECURRING")) {
    const ds = days.map((d, i) => (recursOn(a, d) && !ranges.some((r) => inRange(r, d)) ? i : -1)).filter((i) => i >= 0);
    if (!ds.length) continue;
    const mx = Math.min(ds.length, a.maxShifts), mn = Math.min(mx, a.minShifts);
    counts.push({ label: availText(a).split(":")[0], from_day: 0, to_day: n - 1, days: ds, min: mn, max: mx });
    lo += mn; hi += mx;
  }
  // the days they cannot work, as runs
  const blocked: { from_day: number; to_day: number }[] = [];
  for (let i = 0; i < n; i++) {
    if (free[i]) continue;
    const last = blocked[blocked.length - 1];
    if (last && last.to_day === i - 1) last.to_day = i; else blocked.push({ from_day: i, to_day: i });
  }
  return { blocked, counts, shifts_min: lo, shifts_max: hi, any: free.some(Boolean) };
}
