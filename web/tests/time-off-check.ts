// Required time off as one span, and specific shifts on/off for a day (12 Dec 2026): what the engine is told, what a
// real run does with it, the rule check's words, and the migration's conversion of older single-day windows.
//   npm run db:reset && npx tsx tests/time-off-check.ts        (one quick engine run; about 1 minute)
import "dotenv/config";
import { readFileSync } from "node:fs";
import { db } from "../src/lib/db";
import { compileInterval } from "../src/lib/compile";
import { settleRun, startRun } from "../src/lib/engine";
import { checkRows, editorRows } from "../src/lib/schedule-edit";
import { explainIssue } from "../src/lib/rule-explain";
import { addDays } from "../src/lib/util";

const IV = "iv_7";
let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  await db.schedule.deleteMany({ where: { intervalId: IV } });
  const iv = await db.interval.findUniqueOrThrow({ where: { id: IV } });
  const c0 = await compileInterval(IV);
  const me = (c0.config as any).residents.find((r: any) => r.shifts_min > 0 && !r.vacation.length);
  const pid = me.id as string;
  const p = await db.participant.findUniqueOrThrow({ where: { id: pid } });
  // a span from day 3 at 18:00 to day 5 at 07:00
  await db.timeOff.create({ data: { programId: iv.programId, participantId: pid, intervalId: IV, kind: "REQUIRED_OFF", startDate: addDays(iv.startDate, 3), endDate: addDays(iv.startDate, 5),
    startMinute: 18 * 60, endMinute: 7 * 60, continuous: true, mandatory: true, status: "APPROVED", reason: "Wedding" } });
  // must work an eligible shift on day 10, and cannot work another on day 12
  const elig = new Set(me.only_shifts as string[]);
  const tmpl = (c0.config as any).shift_templates as any[];
  const runsOn = (t: any, d: number) => { const wd = (addDays(iv.startDate, d).getUTCDay() + 6) % 7; return (!t.weekdays || t.weekdays.includes(wd)) && !(t.except_days ?? []).includes(d) && (!t.only_days || t.only_days.includes(d)); };
  const must = tmpl.find((t) => elig.has(t.ref) && runsOn(t, 10) && !t.backup && !/night/i.test(t.category));
  const not = tmpl.find((t) => elig.has(t.ref) && runsOn(t, 12) && !t.backup);
  await db.shiftOnOff.createMany({ data: [
    { programId: iv.programId, participantId: pid, intervalId: IV, date: addDays(iv.startDate, 10), shiftId: must.ref, works: true, reason: "Teaching" },
    { programId: iv.programId, participantId: pid, intervalId: IV, date: addDays(iv.startDate, 12), shiftId: not.ref, works: false },
  ] });

  const c = await compileInterval(IV);
  const r = (c.config as any).residents.find((x: any) => x.id === pid);
  const span = r.unavailable.filter((u: any) => u.label === "Wedding");
  ok(span.length === 3, `the span becomes 3 windows: the first evening, the whole day between, the last morning (${span.length})`);
  ok(span[0].from_day === 3 && span[0].start === "18:00" && span[0].hours === 6, "day 3 from 18:00 to midnight");
  ok(span[1].from_day === 4 && span[1].to_day === 4 && span[1].hours === 24, "day 4 all day");
  ok(span[2].from_day === 5 && span[2].start === "00:00" && span[2].hours === 7, "day 5 until 07:00");
  ok(r.require?.length === 1 && r.require[0].day === 10 && r.require[0].ref === must.ref, `must work ${must.name} on day 10`);
  ok(r.forbid?.length === 1 && r.forbid[0].day === 12 && r.forbid[0].ref === not.ref, `cannot work ${not.name} on day 12`);
  ok(c.compiledRules.some((x: any) => x.text === `Must work ${must.name} on ${addDays(iv.startDate, 10).toISOString().slice(0, 10)} (Teaching)`), "listed in the compiled rules");

  const run = await startRun(IV, null, { seconds: 15, polish: 3 });
  if (!run.ok) throw new Error(run.error);
  let st: string | null = "RUNNING";
  for (let i = 0; i < 300 && (st === "RUNNING" || st === "QUEUED"); i++) { await sleep(500); st = await settleRun(run.scheduleId); }
  ok(st === "DONE", "a run with them finishes");
  const sch = await db.schedule.findUniqueOrThrow({ where: { id: run.scheduleId }, include: { shifts: true } });
  ok((sch.report as any).validator.hard_violations.length === 0, "no hard rule broken");
  const mine = sch.shifts.filter((s) => s.participantId === pid && !s.backup);
  const day = (d: Date) => Math.round((d.getTime() - iv.startDate.getTime()) / 86400000);
  ok(mine.some((s) => day(s.dutyDate) === 10 && s.shiftId === must.ref), `${p.firstName} works ${must.name} on day 10`);
  ok(!mine.some((s) => day(s.dutyDate) === 12 && s.shiftId === not.ref), `${p.firstName} does not work ${not.name} on day 12`);
  const a = addDays(iv.startDate, 3).getTime() + 18 * 3600000, b = addDays(iv.startDate, 5).getTime() + 7 * 3600000;
  ok(mine.every((s) => s.endsAt.getTime() <= a || s.startsAt.getTime() >= b), "no shift overlaps the time off, even by a minute");

  // the rule check names the setting
  const { rows } = await editorRows(run.scheduleId);
  const onIt = rows.find((x) => !x.backup && x.day === 12 && x.shiftId === not.ref && x.participantId && x.participantId !== pid);
  if (onIt) {
    const chk = await checkRows(sch.inputSnapshot, rows.map((x) => (x.key === onIt.key ? { ...x, participantId: pid } : x)));
    const v = chk.violations.find((x) => x.resident === pid && /specific shifts on\/off/.test(x.text));
    ok(v && explainIssue(v.text).rule === "Specific shifts on/off", `putting them on ${not.name} on day 12 is flagged: "${v?.text}"`);
  }
  const off10 = rows.filter((x) => !(x.participantId === pid && x.day === 10 && x.shiftId === must.ref));
  const chk2 = await checkRows(sch.inputSnapshot, off10);
  const v2 = chk2.violations.find((x) => x.resident === pid && /set to work it that day/.test(x.text));
  ok(v2 && explainIssue(v2.text).rule === "Specific shifts on/off", `taking them off ${must.name} on day 10 is flagged: "${v2?.text}"`);

  // the migration: an older single-day window passing midnight becomes a span ending the next day
  const legacy = await db.timeOff.create({ data: { programId: iv.programId, participantId: pid, intervalId: IV, kind: "REQUIRED_OFF", startDate: addDays(iv.startDate, 20), endDate: addDays(iv.startDate, 20),
    startMinute: 22 * 60, endMinute: 6 * 60, mandatory: true, status: "APPROVED" } });
  const whole = await db.timeOff.create({ data: { programId: iv.programId, participantId: pid, intervalId: IV, kind: "REQUIRED_OFF", startDate: addDays(iv.startDate, 22), endDate: addDays(iv.startDate, 23), mandatory: true, status: "APPROVED" } });
  const sql = readFileSync("prisma/migrations/0013_time_off_spans_shift_on_off/migration.sql", "utf8");
  const update = sql.slice(sql.indexOf("UPDATE \"TimeOff\""), sql.indexOf(";", sql.indexOf("UPDATE \"TimeOff\"")) + 1);
  await db.timeOff.update({ where: { id: legacy.id }, data: { continuous: false } });
  await db.$executeRawUnsafe(update);
  const l2 = await db.timeOff.findUniqueOrThrow({ where: { id: legacy.id } }), w2 = await db.timeOff.findUniqueOrThrow({ where: { id: whole.id } });
  ok(l2.continuous && l2.endDate.getTime() === addDays(iv.startDate, 21).getTime() && l2.endMinute === 360, "migration: a 22:00-06:00 window becomes a span to 06:00 the next day");
  ok(!w2.continuous && w2.startMinute === null, "migration: a whole-day entry keeps its day-based meaning");

  await db.schedule.deleteMany({ where: { intervalId: IV } });
  console.log(failed ? `\n${failed} FAILED` : "\nTIME-OFF CHECKS PASSED");
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
