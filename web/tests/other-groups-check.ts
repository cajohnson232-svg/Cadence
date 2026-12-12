// People in more than one group (12 Dec 2026): a participant with the same email in another group of the system, who
// already has published shifts there for the same dates, is offered to the administrator to account for (or not), and
// when accounted for the engine keeps them off those days and away from them, without counting them as this group's.
//
//   npm run db:reset && npx tsx tests/other-groups-check.ts        (about 2 minutes: two quick engine runs)
import "dotenv/config";
import { db } from "../src/lib/db";
import { settleRun, startRun, fingerprint } from "../src/lib/engine";
import { compileInterval } from "../src/lib/compile";
import { otherGroupShifts, sameOtherGroups } from "../src/lib/cross-group";
import { addDays } from "../src/lib/util";
import { checkRows, editorRows } from "../src/lib/schedule-edit";

const IV = "iv_7";
let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (id: string, seconds: number) => {
  for (let i = 0; i < seconds * 2; i++) { const st = await settleRun(id); if (st !== "RUNNING" && st !== "QUEUED") return st; await sleep(500); }
  return "TIMEOUT";
};
const at = (d: Date, hhmm: string) => new Date(`${d.toISOString().slice(0, 10)}T${hhmm}:00.000Z`);

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  await db.schedule.deleteMany({ where: { intervalId: IV } });
  const iv = await db.interval.findUniqueOrThrow({ where: { id: IV }, include: { program: true } });
  ok((await otherGroupShifts(IV)).external.length === 0, "nobody is in another group yet: nothing to ask");

  // Group A: same system, one person with the same email as a demo participant who is in this interval (other case)
  const c0 = await compileInterval(IV);
  const pid = (c0.config as any).residents[0].id as string;
  const me = await db.participant.findUniqueOrThrow({ where: { id: pid }, include: { role: true } });
  const ga = await db.program.create({ data: { systemId: iv.program.systemId, name: "Group A", shortCode: "GRPA_TEST", timezone: iv.program.timezone } });
  const inst = await db.institution.create({ data: { programId: ga.id, name: "A Hospital", shortCode: "AH", timezone: iv.program.timezone } });
  const [dayCat, nightCat] = await Promise.all([
    db.shiftCategory.create({ data: { programId: ga.id, name: "Day", sortOrder: 0 } }),
    db.shiftCategory.create({ data: { programId: ga.id, name: "Night", sortOrder: 1, isNight: true } }),
  ]);
  const role = await db.role.create({ data: { programId: ga.id, name: "PGY-1", level: 1 } });
  const twin = await db.participant.create({ data: { programId: ga.id, firstName: me.firstName, lastName: me.lastName, email: me.email.toUpperCase(), roleId: role.id } });
  const ivA = await db.interval.create({ data: { programId: ga.id, name: "A block", startDate: addDays(iv.startDate, -3), endDate: addDays(iv.endDate, 3) } });
  const schA = await db.schedule.create({ data: { intervalId: ivA.id, source: "SOLVER", status: "PUBLISHED", runStatus: "DONE", label: "Run 1", publishedAt: new Date() } });
  // a 12h day on day 2, a night on day 5 into day 6, and a day the week before the interval (day -2)
  const d2 = addDays(iv.startDate, 2), d5 = addDays(iv.startDate, 5), dm2 = addDays(iv.startDate, -2);
  await db.scheduledShift.createMany({ data: [
    { scheduleId: schA.id, participantId: twin.id, institutionId: inst.id, categoryId: dayCat.id, name: "A Day", dutyDate: d2, startsAt: at(d2, "07:00"), endsAt: at(d2, "19:00") },
    { scheduleId: schA.id, participantId: twin.id, institutionId: inst.id, categoryId: nightCat.id, name: "A Night", dutyDate: d5, startsAt: at(d5, "22:00"), endsAt: at(addDays(d5, 1), "08:00") },
    { scheduleId: schA.id, participantId: twin.id, institutionId: inst.id, categoryId: dayCat.id, name: "A Day", dutyDate: dm2, startsAt: at(dm2, "07:00"), endsAt: at(dm2, "19:00") },
    { scheduleId: schA.id, participantId: null, institutionId: inst.id, categoryId: dayCat.id, name: "A Day", dutyDate: d2, startsAt: at(d2, "07:00"), endsAt: at(d2, "19:00") },
  ] });
  // a draft in a third group with the same person is mentioned, not used
  const gb = await db.program.create({ data: { systemId: iv.program.systemId, name: "Group C", shortCode: "GRPC_TEST", timezone: iv.program.timezone } });
  const roleB = await db.role.create({ data: { programId: gb.id, name: "PGY-1", level: 1 } });
  const instB = await db.institution.create({ data: { programId: gb.id, name: "C Hospital", shortCode: "CH", timezone: iv.program.timezone } });
  const catB = await db.shiftCategory.create({ data: { programId: gb.id, name: "Day", sortOrder: 0 } });
  const twinB = await db.participant.create({ data: { programId: gb.id, firstName: me.firstName, lastName: me.lastName, email: me.email, roleId: roleB.id } });
  const ivB = await db.interval.create({ data: { programId: gb.id, name: "C block", startDate: iv.startDate, endDate: iv.endDate } });
  const schB = await db.schedule.create({ data: { intervalId: ivB.id, source: "SOLVER", status: "DRAFT", runStatus: "DONE", label: "Run 1" } });
  await db.scheduledShift.create({ data: { scheduleId: schB.id, participantId: twinB.id, institutionId: instB.id, categoryId: catB.id, name: "C Day", dutyDate: d2, startsAt: at(d2, "07:00"), endsAt: at(d2, "15:00") } });
  // a group in another time zone is named, not used
  await db.program.create({ data: { systemId: iv.program.systemId, name: "Group West", shortCode: "GRPW_TEST", timezone: "America/Los_Angeles" } });

  const o = await otherGroupShifts(IV);
  ok(o.external.length === 3 && o.external.every((e) => e.resident === pid && e.group === "Group A"), `3 published shifts found for ${me.firstName} ${me.lastName}, matched by email whatever its case (${o.external.length})`);
  const night = o.external.find((e) => e.name === "A Night");
  ok(night && night.day === 5 && night.start === "22:00" && night.hours === 10 && night.night, "the night: day 5, 22:00 for 10 hours, a night");
  ok(o.external.some((e) => e.day === -2), "a shift in the week before the interval is included (for rest and the 7-day limits)");
  ok(o.people.length === 1 && o.people[0].groups[0].shifts === 3 && o.groups[0].people === 1, "listed by person and by group");
  ok(o.drafts.join() === "Group C", "Group C's unpublished draft is named, not used");
  ok(o.otherZone.join() === "Group West", "a group in another time zone is named, not used");
  const fp = fingerprint((await compileInterval(IV)).config);
  ok(fp === fingerprint(c0.config), "another group's shifts never change this group's inputs (no false 'inputs have changed')");

  // 1. accounted for
  const a = await startRun(IV, null, { seconds: 12, polish: 3 }, undefined, undefined, true);
  ok(a.ok, "a run that accounts for them starts");
  if (!a.ok) throw new Error(a.error);
  ok((await until(a.scheduleId, 150)) === "DONE", "and finishes");
  const sa = await db.schedule.findUniqueOrThrow({ where: { id: a.scheduleId }, include: { shifts: true } });
  const snap = sa.inputSnapshot as any;
  ok(snap.external?.length === 3 && snap._other_groups?.used === true && snap._other_groups.groups[0].name === "Group A", "the run's inputs keep the 3 shifts and the choice");
  ok(sa.inputHash === fp, "its fingerprint is this group's inputs alone");
  ok((sa.report as any).validator.hard_violations.length === 0, "no hard rule broken");
  const mineA = sa.shifts.filter((s) => s.participantId === pid && !s.backup);
  const day = (d: Date) => Math.round((Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - iv.startDate.getTime()) / 86400000);
  ok(mineA.length > 0 && mineA.every((s) => ![2, 5].includes(day(s.dutyDate))), `${me.firstName} works ${mineA.length} shifts here, none on day 2 or day 5`);
  const ns = at(d5, "22:00").getTime(), ne = at(addDays(d5, 1), "08:00").getTime(), ds = at(d2, "07:00").getTime(), de = at(d2, "19:00").getTime();
  const clear = (s: { startsAt: Date; endsAt: Date }, start: number, end: number, rest: number) =>
    s.startsAt.getTime() >= start ? s.startsAt.getTime() >= end + rest : s.endsAt.getTime() <= start;
  ok(mineA.every((s) => clear(s, ns, ne, 10 * 3600000)), "nothing overlaps the night in Group A, and nothing starts within 10 hours of it ending");
  ok(mineA.every((s) => clear(s, ds, de, 12 * 3600000)), "nothing overlaps the 12h day in Group A, and nothing starts within 12 hours of it ending");
  const repMe = (sa.report as any).residents.find((r: any) => r.id === pid);
  ok(repMe.shifts === mineA.length, "the report counts only this group's shifts for them");
  ok(sameOtherGroups(sa.inputSnapshot) === true, "Optimize and AI fixes of this run make the same choice");
  // a hand edit that puts them on a shift on day 2 is caught by the rule check, which runs on the run's own inputs
  const { rows } = await editorRows(a.scheduleId);
  const target = rows.find((r) => !r.backup && r.day === 2 && r.participantId && r.participantId !== pid);
  if (target) {
    const moved = rows.map((r) => (r.key === target.key ? { ...r, participantId: pid } : r));
    const chk = await checkRows(sa.inputSnapshot, moved);
    ok(chk.violations.some((v) => v.resident === pid && /Group A|two shifts|rest/.test(v.text)), `a hand edit onto day 2 is flagged: "${chk.violations.find((v) => v.resident === pid)?.text}"`);
    const clean = await checkRows(sa.inputSnapshot, rows);
    ok(!clean.violations.length, "the schedule as made passes the same check");
  }

  // 2. ignored
  await db.schedule.delete({ where: { id: a.scheduleId } });
  const b = await startRun(IV, null, { seconds: 12, polish: 3 }, undefined, undefined, false);
  if (!b.ok) throw new Error(b.error);
  ok((await until(b.scheduleId, 150)) === "DONE", "a run that ignores them finishes");
  const sb = await db.schedule.findUniqueOrThrow({ where: { id: b.scheduleId } });
  ok(!(sb.inputSnapshot as any).external && (sb.inputSnapshot as any)._other_groups?.used === false, "its inputs say they were ignored, and hold no external shifts");
  ok(sameOtherGroups(sb.inputSnapshot) === false && sameOtherGroups({}) === undefined, "and a run from it ignores them too");

  // 3. nobody in another group: nothing stored
  await db.participant.update({ where: { id: twin.id }, data: { email: "someone.else@example.org" } });
  await db.participant.update({ where: { id: twinB.id }, data: { email: "someone.else2@example.org" } });
  ok((await otherGroupShifts(IV)).external.length === 0, "a different email is a different person");

  await db.schedule.deleteMany({ where: { intervalId: IV } });
  console.log(failed ? `\n${failed} FAILED` : "\nOTHER-GROUP CHECKS PASSED");
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
