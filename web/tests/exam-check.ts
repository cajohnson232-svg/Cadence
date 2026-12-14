// An exam shift (14 Dec 2026, UT Houston's ITE): a shift that does not count toward anyone's total and is open to
// people at every institution, added on four special staffing days, with "exactly one each" and "nothing late the day
// before" rules and a conference cancelled that week. The demo program, compiled, run by the engine, saved, checked.
//   npm run db:reset && npx tsx tests/exam-check.ts
import "dotenv/config";
import { db } from "../src/lib/db";
import { compileInterval } from "../src/lib/compile";
import { eligibilityMismatches, settleRun, startRun } from "../src/lib/engine";
import { eligibilityProblems } from "../src/lib/schedules";

let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (id: string, seconds: number) => {
  for (let i = 0; i < seconds * 2; i++) { const st = await settleRun(id); if (st !== "RUNNING" && st !== "QUEUED") return st; await sleep(500); }
  return "TIMEOUT";
};
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400000);

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  const iv = await db.interval.findFirstOrThrow({ where: { status: "DRAFT" }, orderBy: { startDate: "asc" } });
  const pid = iv.programId;
  const [lbj, mhh] = await Promise.all(["LBJ", "MHH"].map((c) => db.institution.findFirstOrThrow({ where: { programId: pid, shortCode: c } })));
  const day = await db.shiftCategory.findFirstOrThrow({ where: { programId: pid, isNight: false }, orderBy: { sortOrder: "asc" } });
  const night = await db.shiftCategory.findFirstOrThrow({ where: { programId: pid, isNight: true } });
  const asg = await db.assignment.findMany({ where: { intervalId: iv.id }, include: { participant: true, institutions: true }, orderBy: { participantId: "asc" } });
  const n = asg.length;
  // one person works only at MHH this interval: may still take an exam that belongs to LBJ
  const mhhOnly = asg[1];
  await db.assignmentInstitution.deleteMany({ where: { assignmentId: mhhOnly.id } });
  await db.assignmentInstitution.create({ data: { assignmentId: mhhOnly.id, institutionId: mhh.id } as Any });
  // nobody on vacation across the exam days, so "exactly one each" can be met by everyone
  const first = addDays(iv.startDate, 8), dates = [0, 1, 2, 3].map((k) => addDays(first, k));
  await db.timeOff.deleteMany({ where: { programId: pid, startDate: { lte: dates[3] }, endDate: { gte: dates[0] } } });

  const lo = Math.floor(n / 4) - 1, hi = Math.ceil(n / 4) + 2;
  const exam = await db.shift.create({ data: { programId: pid, institutionId: lbj.id, categoryId: day.id, name: "ITE Exam", startMinute: 480, durationMinutes: 300,
    daysOfWeek: [1, 2, 3, 4], minParticipants: lo, maxParticipants: hi, active: false, countsTowardTotal: false, anyInstitution: true } });
  for (const d of dates)
    await db.specialStaffingDay.create({ data: { programId: pid, institutionId: lbj.id, date: d, name: "ITE exam", mode: "MODIFY",
      shifts: { create: [{ action: "ADD", shiftId: exam.id, name: "ITE Exam", minParticipants: lo, maxParticipants: hi }] } } });
  const conf = await db.academicDay.findFirst({ where: { programId: pid, participantId: null, name: { contains: "conference" } } });
  const confDay = conf ? dates.find((d) => ((d.getUTCDay() + 6) % 7) === conf.dayOfWeek) : undefined;
  if (conf && confDay) await db.academicDayOccurrence.upsert({ where: { academicDayId_date: { academicDayId: conf.id, date: confDay } }, create: { academicDayId: conf.id, date: confDay, cancelled: true }, update: { cancelled: true } });
  const rule = (template: string, params: Any, level: "HARD" | "SOFT", priority: number | null = null) =>
    db.rule.create({ data: { programId: pid, template, params, level, priority, weight: level === "SOFT" ? 10 : null, scope: "PROGRAM", status: "PUBLISHED", source: "AI_ASSISTED",
      activeFrom: dates[0], activeTo: dates[3] } });
  await rule("count", { match: { shift_ids: [exam.id] }, op: "max", n: 1, unit: "shifts", per: "window" }, "HARD");
  await rule("count", { match: { shift_ids: [exam.id] }, op: "min", n: 1, unit: "shifts", per: "window" }, "HARD");
  await rule("sequence", { first: { match: { shift_ids: [exam.id] } }, direction: "before", within: 1, then: { category_ids: [night.id] } }, "HARD");
  const eve = await db.shiftCategory.findFirst({ where: { programId: pid, name: { contains: "Evening" } } });
  if (eve) await rule("sequence", { first: { match: { shift_ids: [exam.id] } }, direction: "before", within: 1, then: { category_ids: [eve.id] } }, "SOFT", 1);

  // ---- what the engine is told ----
  const c = await compileInterval(iv.id);
  const cfg = c.config as Any;
  const ex = (cfg.shift_templates as Any[]).filter((t) => t.ref === exam.id);
  ok(ex.length === 4 && ex.every((t) => t.counts === false && t.any_site === true && t.only_days?.length === 1 && t.start === "08:00" && t.hours === 5 && t.headcount === lo && t.max_headcount === hi),
    `four exam days sent as shifts that do not count, open to every institution, ${lo}-${hi} people (${ex.map((t) => t.only_days[0]).join(",")})`);
  ok(!(cfg.shift_templates as Any[]).some((t) => t.ref === exam.id && t.weekdays), "the exam shift (inactive) runs only on its special days");
  const r1 = (cfg.residents as Any[]).find((r) => r.id === mhhOnly.participantId);
  ok(JSON.stringify(r1.sites) === '["MHH"]' && r1.only_shifts.includes(exam.id), "someone assigned only to MHH may still take the exam (at LBJ)");
  ok((cfg.residents as Any[]).every((r) => (r.rules ?? []).filter((q: Any) => q.kind === "count" && q.hard && JSON.stringify(q.match.refs) === JSON.stringify([exam.id])).length === 2),
    "everyone gets at most one and at least one exam");
  ok((cfg.residents as Any[]).every((r) => (r.rules ?? []).some((q: Any) => q.kind === "sequence" && q.hard && q.direction === "before" && q.within === 1)),
    "everyone gets no night the day before their exam");
  if (conf && confDay) {
    const di = Math.round((confDay.getTime() - iv.startDate.getTime()) / 86400000);
    ok(!(cfg.academic_time as Any[]).some((a) => a.day === di && a.name === conf.name), `no ${conf.name} on the exam day it was cancelled for`);
  }
  ok((await eligibilityMismatches(iv.id, cfg)).length === 0, "the independent pre-run check agrees (the exam is open to every institution)");

  // ---- the engine, through the app ----
  const run = await startRun(iv.id, null, { seconds: 70, polish: 8 });
  if (!run.ok) throw new Error(run.error);
  ok((await until(run.scheduleId, 400)) === "DONE", "the run finishes and is saved");
  const sch = await db.schedule.findUniqueOrThrow({ where: { id: run.scheduleId } });
  const rep = sch.report as Any;
  ok(rep.validator.hard_violations.length === 0, `no hard rule broken (${rep.validator.hard_violations.length}: ${rep.validator.hard_violations.slice(0, 2).join("; ")})`);
  ok(rep.goals[0].name === "required shifts missed" && rep.goals[0].score === 0, "first goal: nobody misses their exam");
  const rows = await db.scheduledShift.findMany({ where: { scheduleId: sch.id, participantId: { not: null }, backup: false } });
  const exams = rows.filter((r) => r.shiftId === exam.id);
  const per = new Map<string, number>();
  for (const r of exams) per.set(r.participantId!, (per.get(r.participantId!) ?? 0) + 1);
  ok(per.size === n && [...per.values()].every((v) => v === 1), `all ${n} people take exactly one exam (${exams.length} exam rows)`);
  ok(exams.every((r) => r.institutionId === lbj.id && r.specialStaffingShiftId && r.startsAt.getUTCHours() === 8 && r.endsAt.getUTCHours() === 13), "stored at LBJ, 8am to 1pm, from the special days");
  const byDay = dates.map((d) => exams.filter((r) => r.dutyDate.getTime() === d.getTime()).length);
  ok(byDay.every((k) => k >= lo && k <= hi), `between ${lo} and ${hi} a day: ${byDay.join(", ")}`);
  const cats = new Map((await db.shiftCategory.findMany({ where: { programId: pid } })).map((x) => [x.id, x]));
  let before = 0, same = 0;
  for (const e of exams) {
    const mine = rows.filter((r) => r.participantId === e.participantId && r.id !== e.id);
    before += mine.filter((r) => r.dutyDate.getTime() === addDays(e.dutyDate, -1).getTime() && cats.get(r.categoryId)?.isNight).length;
    same += mine.filter((r) => r.dutyDate.getTime() === e.dutyDate.getTime()).length;
  }
  ok(before === 0, "nobody works a night the evening before their exam");
  ok(rows.filter((r) => r.participantId === mhhOnly.participantId && r.shiftId === exam.id).length === 1, `${mhhOnly.participant.firstName} (MHH only) took the exam`);
  const people = new Map((rep.residents as Any[]).map((p) => [p.id, p]));
  ok([...per.keys()].every((p) => people.get(p).shifts === rows.filter((r) => r.participantId === p && r.shiftId !== exam.id).length && JSON.stringify(people.get(p).not_counted) === '["ITE Exam"]'),
    "each person's shift count leaves the exam out, and the report names it as not counted");
  const prob = await eligibilityProblems(sch.id);
  ok(!prob.some((x) => x.includes("ITE Exam")), `the publish check finds nothing wrong with the exam rows (${prob.filter((x) => x.includes("ITE")).slice(0, 2).join("; ")})`);
  console.log(`     ${same} exam(s) with a later shift the same day`);
}
main().then(async () => { await db.$disconnect(); console.log(failed ? `\n${failed} FAILED` : "\nall checks passed"); process.exit(failed ? 1 : 0); })
  .catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
