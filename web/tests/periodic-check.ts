// Periodic participants (19 Dec 2026): put on the intervals their availability falls in, with the Periodic
// Participant role; compiled as "can't work" outside their days, a minimum and maximum per date range (shared when a
// range crosses into another interval) and per interval for recurring days; scheduled within all of it by the engine;
// taken off again when it no longer applies.
//   npm run db:reset && npx tsx tests/periodic-check.ts
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "../src/lib/db";
import { compileInterval } from "../src/lib/compile";
import { availText, ensurePeriodicRole, syncPeriodic } from "../src/lib/periodic";

let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const D = (s: string) => new Date(s + "T00:00:00Z");
const PID = "prog_demo";

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  const role = await ensurePeriodicRole(db, PID);
  ok(role.periodic && role.name === "Periodic Participant" && role.id === "role_periodic", "every group has a Periodic Participant role");
  const p = await db.participant.create({ data: { programId: PID, firstName: "Pat", lastName: "Periodic", email: "pat.periodic@example.org", periodic: true,
    periodicInstitutionIds: ["inst_mhh"] } });
  const mhhShifts = (await db.shift.findMany({ where: { programId: PID, institutionId: "inst_mhh" } })).map((s) => s.id);
  // Block 7 is 4-31 Jan 2027. A range inside it; a range crossing into February; every Saturday; a shift on and one off
  await db.periodicAvailability.createMany({ data: [
    { participantId: p.id, kind: "RANGE", startDate: D("2027-01-10"), endDate: D("2027-01-16"), minShifts: 2, maxShifts: 3 },
    { participantId: p.id, kind: "RANGE", startDate: D("2027-01-28"), endDate: D("2027-02-03"), minShifts: 2, maxShifts: 4 },
    { participantId: p.id, kind: "RECURRING", weekdays: [5], nth: null, minShifts: 1, maxShifts: 2 },
    { participantId: p.id, kind: "RECURRING", weekdays: [3], nth: 3, minShifts: 0, maxShifts: 1 },              // the 3rd Thursday
  ] });
  const offShift = mhhShifts[0];
  await db.periodicShiftOnOff.create({ data: { participantId: p.id, date: D("2027-01-12"), shiftId: offShift, works: false, reason: "dentist" } });
  const av = await db.periodicAvailability.findMany({ where: { participantId: p.id }, orderBy: { createdAt: "asc" } });
  ok(availText(av[2]) === "Every Saturday: 1–2 shifts in each interval" && availText(av[3]).startsWith("The 3rd Thursday of each month"), `in words: "${availText(av[2])}", "${availText(av[3])}"`);

  let said = await syncPeriodic(PID, { participantId: p.id });
  const a7 = await db.assignment.findFirst({ where: { participantId: p.id, intervalId: "iv_7" }, include: { institutions: true } });
  ok(a7 && a7.roleId === role.id && a7.periodic && a7.institutions.map((i) => i.institutionId).join() === "inst_mhh", `put on Block 7 with the Periodic Participant role, at MHH only (${said.join("; ")})`);
  ok(!(await db.assignment.findFirst({ where: { participantId: p.id, intervalId: "iv_6" } })), "not put on Block 6 (no availability in it, and it is published)");
  ok(await db.shiftOnOff.count({ where: { participantId: p.id, intervalId: "iv_7", periodic: true, works: false, shiftId: offShift } }) === 1, "the shift off on 12 Jan is copied into Block 7");

  // a later interval made afterwards: they are put on it too (the crossing range reaches it)
  const iv8 = await db.interval.create({ data: { programId: PID, name: "Block 8 (test)", startDate: D("2027-02-01"), endDate: D("2027-02-28") } });
  said = await syncPeriodic(PID, { intervalId: iv8.id });
  ok(await db.assignment.count({ where: { participantId: p.id, intervalId: iv8.id, periodic: true } }) === 1, `a new interval covering their days: put on it (${said.join("; ")})`);

  // compile Block 7
  const c = await compileInterval("iv_7");
  const cfg = c.config as Any, n = cfg.n_days;
  const r = cfg.residents.find((x: Any) => x.id === p.id);
  const dayOf = (s: string) => Math.round((D(s).getTime() - D("2027-01-04").getTime()) / 86400000);
  const free = new Set<number>();
  for (let d = dayOf("2027-01-10"); d <= dayOf("2027-01-16"); d++) free.add(d);
  for (let d = dayOf("2027-01-28"); d < n; d++) free.add(d);
  for (let d = 0; d < n; d++) if ((d + 0) % 7 === 5) free.add(d);                  // 4 Jan 2027 is a Monday: Saturdays are day 5, 12, ...
  free.add(dayOf("2027-01-21"));                                                    // the 3rd Thursday of January
  const blocked = new Set<number>();
  for (const u of r.unavailable.filter((u: Any) => /periodic/.test(u.label))) for (let d = u.from_day; d <= u.to_day; d++) blocked.add(d);
  ok([...Array(n).keys()].every((d) => free.has(d) !== blocked.has(d)), `unavailable on exactly the ${blocked.size} days they are not available (${free.size} free)`);
  const counts = (r.rules ?? []).filter((q: Any) => q.kind === "count" && /periodic/.test(q.label));
  const rule = (lbl: RegExp, op: string) => counts.find((q: Any) => lbl.test(q.label) && q.op === op);
  ok(rule(/2027-01-10 to 2027-01-16/, "min")?.n === 2 && rule(/2027-01-10 to 2027-01-16/, "max")?.n === 3, "10-16 Jan: at least 2, at most 3 shifts");
  // 28 Jan - 3 Feb: 4 days here, 3 in Block 8 (not published): min floor(2 x 4/7) = 1, max ceil(4 x 4/7) = 3
  ok(rule(/2027-01-28 to 2027-02-03/, "min")?.n === 1 && rule(/2027-01-28 to 2027-02-03/, "max")?.n === 3, "28 Jan - 3 Feb crosses into Block 8: 1 to 3 here (shared by days)");
  const sat = rule(/Every Saturday/, "max");
  ok(sat?.n === 2 && rule(/Every Saturday/, "min")?.n === 1 && sat.match.days.join() === "5,19", `Saturdays not in a range (${sat?.match.days}): 1 to 2`);
  ok(r.shifts_min === 4 && r.shifts_max === 9 && r.hours_min === undefined, `their number of shifts: ${r.shifts_min}-${r.shifts_max} (2+1+1+0 to 3+3+2+1)`);
  ok(r.only_shifts.every((id: string) => mhhShifts.includes(id) || cfg.shifts?.find?.((s: Any) => s.id === id)?.any_site !== false), "only MHH shifts open to them");

  // a real run
  const dir = mkdtempSync(join(tmpdir(), "cad-per-"));
  writeFileSync(join(dir, "cfg.json"), JSON.stringify(cfg));
  execFileSync(process.env.ENGINE_PYTHON || "python3", ["run.py", join(dir, "cfg.json"), "--out", dir, "--result", join(dir, "r.json"), "--seconds", "40", "--polish-seconds", "8"], { cwd: join(process.cwd(), ".."), stdio: "ignore", timeout: 300000 });
  const res = JSON.parse(readFileSync(join(dir, "r.json"), "utf8"));
  ok(res.validator.hard_violations.length === 0, `scheduled with no hard rule broken (${res.validator.hard_violations.slice(0, 2).join("; ")})`);
  const mine = (res.slots as Any[]).filter((x) => (x.assigned ?? []).includes(p.id) && x.counts !== false);
  const inR = (a: string, b: string) => mine.filter((x) => x.day >= dayOf(a) && x.day <= dayOf(b)).length;
  ok(mine.every((x) => free.has(x.cal ?? x.day)), `${mine.length} shifts, all on days they are available`);
  ok(inR("2027-01-10", "2027-01-16") >= 2 && inR("2027-01-10", "2027-01-16") <= 3, `10-16 Jan: ${inR("2027-01-10", "2027-01-16")} shifts (2-3)`);
  ok(inR("2027-01-28", "2027-01-31") <= 3, `28-31 Jan: ${inR("2027-01-28", "2027-01-31")} shifts (at most 3)`);
  ok(!mine.some((x) => x.day === dayOf("2027-01-12") && x.ref === offShift), "not on the shift they asked off on 12 Jan");
  ok(mine.every((x) => x.site === "MHH"), "all at MHH");

  // no longer periodic: taken off the draft intervals they were put on automatically
  await db.participant.update({ where: { id: p.id }, data: { periodic: false } });
  said = await syncPeriodic(PID, { participantId: p.id });
  ok(await db.assignment.count({ where: { participantId: p.id, periodic: true } }) === 0 && await db.shiftOnOff.count({ where: { participantId: p.id, periodic: true } }) === 0,
    `no longer periodic: taken off (${said.join("; ")})`);
  console.log(failed ? `\n${failed} FAILED` : "\nall ok");
  process.exitCode = failed ? 1 : 0;
}
main().finally(() => db.$disconnect());
