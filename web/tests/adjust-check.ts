// Adjustments in shifts or hours (20 Dec 2026): each is in the unit the administrator chose; one in the role's unit is
// exact, one in the other unit is converted at the average length of the shifts the person can work, and says so.
//   npm run db:reset && npx tsx tests/adjust-check.ts
import "dotenv/config";
import { db } from "../src/lib/db";
import { compileInterval } from "../src/lib/compile";
import { avgShiftHours, netAdjustment, netText } from "../src/lib/adjust";

let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const D = (s: string) => new Date(s + "T00:00:00Z");

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");

  // ---- the arithmetic ----
  const week = [0, 1, 2, 3, 4, 5, 6].map((i) => new Date(Date.UTC(2027, 0, 4 + i)));     // Mon 4 Jan - Sun 10 Jan 2027
  const avg = avgShiftHours([{ durationMinutes: 540, daysOfWeek: [0, 1, 2, 3, 4] }, { durationMinutes: 720, daysOfWeek: [5, 6] },
    { durationMinutes: 600, daysOfWeek: [0], isBackup: true }, { durationMinutes: 240, daysOfWeek: [2], countsTowardTotal: false }], week);
  ok(Math.abs(avg! - (5 * 9 + 2 * 12) / 7) < 1e-9, `average shift length, weighted by the days each runs, without on-call or exam shifts (${avg!.toFixed(2)} h)`);
  ok(avgShiftHours([], week) === null, "no shifts: no average");
  const a = netAdjustment([{ delta: -2, unit: "SHIFTS" }], "SHIFTS", 9);
  ok(a.delta === -2 && !a.note && netText(a) === "−2 shifts", "shifts on a role counted in shifts: exact");
  const b = netAdjustment([{ delta: 12, unit: "HOURS" }], "HOURS", 9);
  ok(b.delta === 12 && !b.note, "hours on a role counted in hours: exact");
  const c = netAdjustment([{ delta: -18, unit: "HOURS" }], "SHIFTS", 9);
  ok(c.delta === -2 && c.converted === -2 && /−18 hours ≈ −2 shifts \(their shifts average 9 hours\)/.test(c.note!), `hours on a shift role are converted, and say so: "${c.note}"`);
  const d = netAdjustment([{ delta: -1, unit: "SHIFTS" }, { delta: 4, unit: "HOURS" }], "HOURS", 9.5);
  ok(d.delta === 4 - 10 && /−1 shift ≈ −10 hours/.test(netText(d)) && netText(d).startsWith("+4 hours"), `both kinds on an hours role: ${netText(d)} = ${d.delta}`);
  const e = netAdjustment([{ delta: 3, unit: "HOURS" }], "SHIFTS", 9);
  ok(e.delta === 0 && /too little to change/.test(e.note!), "a few hours on a shift role: too little to change the count, and it says so");
  const f = netAdjustment([{ delta: -1, unit: "SHIFTS" }], "HOURS", null);
  ok(f.delta === 0 && /not counted/.test(f.note!), "nothing to convert by: not counted, and it says so");
  ok(netAdjustment([{ delta: 2, unit: undefined }], "SHIFTS", 9).delta === 2, "an adjustment with no unit is in shifts (as before)");

  // ---- through the compile step ----
  const iv = await db.interval.findFirstOrThrow({ where: { status: "DRAFT" }, orderBy: { startDate: "asc" } });
  await db.shiftAdjustment.deleteMany({ where: { intervalId: iv.id } });
  const base = await compileInterval(iv.id);
  const r0 = (base.config as Any).residents as Any[];
  const shiftPerson = r0.find((r) => r.shifts_max != null && r.shifts_max >= 4)!;
  await db.shiftAdjustment.create({ data: { programId: iv.programId, participantId: shiftPerson.id, intervalId: iv.id, delta: -24, unit: "HOURS", reason: "Admin time" } });
  const c1 = await compileInterval(iv.id);
  const r1 = ((c1.config as Any).residents as Any[]).find((r) => r.id === shiftPerson.id);
  const line = (c1.compiledRules as Any[]).find((x) => x.template === "shift_count" && x.appliesTo === shiftPerson.name);
  const m = /−24 hours ≈ −(\d+) shifts? \(their shifts average ([\d.]+) hours\)/.exec(line?.text ?? "");
  // the same number of shifts entered as shifts gives the same result (a whole-interval cap may hold both below the role's number)
  await db.shiftAdjustment.deleteMany({ where: { intervalId: iv.id, participantId: shiftPerson.id } });
  await db.shiftAdjustment.create({ data: { programId: iv.programId, participantId: shiftPerson.id, intervalId: iv.id, delta: -Number(m?.[1] ?? 0), unit: "SHIFTS", reason: "Same, in shifts" } });
  const same = ((await compileInterval(iv.id)).config as Any).residents.find((r: Any) => r.id === shiftPerson.id);
  ok(!!m && r1.shifts_max < shiftPerson.shifts_max && r1.shifts_max === same.shifts_max && r1.shifts_min === same.shifts_min && r1.hours_max == null,
    `-24 hours on a shift role: ${shiftPerson.shifts_max} → ${r1.shifts_max} shifts, as -${m?.[1]} shifts would, still counted in shifts ("${line?.text?.slice(0, 120)}")`);
  ok(!!m && Number(m[1]) === Math.round(24 / Number(m[2])), "converted at that person's average shift length");
  ok(/−24 hours Admin time/.test(line?.text ?? ""), "the compiled rule lists each adjustment with its unit and reason");

  // an hours role: one shift less is about one of their shifts in hours
  const ids = r0.map((r) => r.id);
  const roles = await db.assignment.groupBy({ by: ["roleId"], where: { participantId: { in: ids }, intervalId: iv.id }, _count: true, orderBy: { _count: { roleId: "desc" } } });
  const role = await db.role.update({ where: { id: roles[0].roleId }, data: { contractUnit: "HOURS", defaultMinHours: 120, defaultMaxHours: 170 } });
  const hp = (await db.assignment.findFirstOrThrow({ where: { intervalId: iv.id, roleId: role.id, participantId: { not: shiftPerson.id }, startDate: { lte: iv.startDate }, endDate: { gte: iv.endDate } } })).participantId;
  await db.shiftAdjustment.create({ data: { programId: iv.programId, participantId: hp, intervalId: iv.id, delta: -1, unit: "SHIFTS", reason: "Conference" } });
  await db.shiftAdjustment.create({ data: { programId: iv.programId, participantId: hp, intervalId: iv.id, delta: 5, unit: "HOURS", reason: "Make-up" } });
  const c2 = await compileInterval(iv.id);
  const r2 = ((c2.config as Any).residents as Any[]).find((r) => r.id === hp);
  const line2 = (c2.compiledRules as Any[]).find((x) => x.template === "shift_count" && x.appliesTo === r2.name);
  const m2 = /\+5 hours, and −1 shift ≈ −(\d+) hours/.exec(line2?.text ?? "");
  ok(!!m2 && r2.hours_max === 170 + 5 - Number(m2[1]) && r2.hours_min === 120 + 5 - Number(m2[1]), `hours role, +5 hours and -1 shift: ${r2.hours_min}-${r2.hours_max} hours ("${line2?.text?.slice(0, 110)}")`);
  ok(!!m2 && Number(m2[1]) >= 4 && Number(m2[1]) <= 24, "one shift is a shift's worth of hours");
  void D;
}
main().then(async () => { await db.$disconnect(); console.log(failed ? `\n${failed} FAILED` : "\nall checks passed"); process.exit(failed ? 1 : 0); })
  .catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
