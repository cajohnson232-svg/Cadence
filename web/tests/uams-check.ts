// UAMS launch (20 Dec 2026, migration 0029): the setup as made, and a real run with made-up residents.
// Runs against a copy of the UT Houston stand-in with 0029 applied (0029 adds UAMS only where UT Houston's group is):
//   DATABASE_URL=postgresql://postgres@localhost:5433/uth3 ENGINE_PYTHON=/tmp/v311/bin/python npx tsx tests/uams-check.ts
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "../src/lib/db";
import { compileInterval } from "../src/lib/compile";
import { paramErrors, ruleText } from "../src/lib/rule-templates";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
let failed = 0;
const ok = (c: unknown, what: string) => { if (c) console.log("ok  ", what); else { failed++; console.log("FAIL", what); } };
const D = (s: string) => new Date(s + "T00:00:00Z");
const RES = "uams_residents";

async function main() {
  // ---- the setup ----
  const sys = await db.system.findUniqueOrThrow({ where: { id: "uams_system" }, include: { programs: { orderBy: { name: "asc" } } } });
  ok(sys.name === "UAMS Residency Program", "the system is UAMS Residency Program");
  ok(sys.programs.map((p) => p.name).join("|") === "UAMS APPs|UAMS Attendings|UAMS Residents", `three groups (${sys.programs.map((p) => p.name).join(", ")})`);
  ok((await db.role.count({ where: { programId: { in: sys.programs.map((p) => p.id) }, periodic: true } })) === 3, "each group has its Periodic Participant role");
  const insts = await db.institution.findMany({ where: { programId: RES }, orderBy: { name: "asc" } });
  ok(insts.map((i) => `${i.name}/${i.shortCode}/${i.timezone}`).join(" ") === "ACH/ACH/America/Chicago UAMS/UAMS/America/Chicago", "institutions UAMS and ACH, America/Chicago");
  const cats = await db.shiftCategory.findMany({ where: { programId: RES }, orderBy: [{ sortOrder: "asc" }, { name: "asc" }] });
  ok(cats.map((c) => `${c.name}:${c.sortOrder}${c.isNight ? "N" : ""}`).join(" ") === "Day:0 Evening:1 MID:1 Night:2N", `shift types (${cats.map((c) => c.name).join(", ")})`);
  const shifts = await db.shift.findMany({ where: { programId: RES }, include: { institution: true, category: true, roleSettings: true } });
  ok(shifts.length === 18 && !shifts.some((s) => / 12$/.test(s.name)), "18 shifts, none of the four '12' shifts");
  ok(shifts.every((s) => s.minParticipants === 1 && s.maxParticipants === 1), "1 person on every shift");
  const S = (n: string) => shifts.find((s) => s.name === n)!;
  ok(S("Night South").startMinute === 23 * 60 && S("Night South").durationMinutes === 480 && S("Night South").daysOfWeek.join() === "0,1,2,3,4", "Night South: 11 PM, 8 h, Mon-Fri");
  ok(S("Eve North Int").startMinute === 14 * 60 && S("Eve North Int").durationMinutes === 600 && S("Eve North Int").daysOfWeek.length === 7, "Eve North Int: 2 PM, 10 h, every day");
  ok(S("Day South WE").daysOfWeek.join() === "5,6" && S("Day South WE").durationMinutes === 720, "Day South WE: Sat and Sun, 12 h");
  ok(S("ACH night").institution.name === "ACH" && S("ACH night").daysOfWeek.join() === "1,2" && S("ACH night").category.name === "Night", "ACH night: ACH, Tue and Wed, a night");
  ok(S("ACH MID").category.name === "MID" && S("ACH MID").startMinute === 13 * 60, "ACH MID: a MID shift at 1 PM");
  const roles = await db.role.findMany({ where: { programId: RES, periodic: false }, include: { institutions: true } });
  ok(roles.length === 27, `27 roles (${roles.length})`);
  ok(roles.every((r) => r.contractUnit === "SHIFTS" && r.defaultMinShifts === r.defaultMaxShifts), "every role counts shifts, minimum = maximum");
  const R = (n: string) => roles.find((r) => r.name === n)!;
  ok(R("P1 - UAMS ED").defaultMinShifts === 19 && R("CP3 - UAMS ED-V").defaultMinShifts === 11 && R("P3 - UAMS ED-V").defaultMinShifts === 13, "shift numbers (P1 ED 19, P3 ED-V 13, CP3 ED-V 11)");
  const works = (role: string) => shifts.filter((s) => s.roleSettings.find((x) => x.roleId === R(role).id)?.eligible).map((s) => s.name).sort();
  ok(works("P1 - UAMS ED").join("|") === "Day North Int|Day South Int|Eve North Int|Eve South Int|Night North Int|Night South Int", "P1 department roles: the six UAMS intern shifts");
  ok(works("P2 - UAMS ED").length === 12 && works("P2 - UAMS ED").filter((n) => /^ACH/.test(n)).length === 2 && !works("P2 - UAMS ED").some((n) => /Int$/.test(n)), "upper-level UAMS ED: the ten UAMS upper-level shifts and the two ACH shifts");
  ok(["P2 - UAMS ED-V", "P3 - UAMS ED", "P3 - UAMS ED-V", "CP3 - UAMS ED", "CP3 - UAMS ED-V"].every((r) => works(r).includes("ACH MID") && works(r).includes("ACH night")), "every upper-level UAMS ED and ED-V role works the ACH shifts");
  ok(!works("P3 - Admin").some((n) => /^ACH/.test(n)) && !works("P1 - UAMS ED").some((n) => /^ACH/.test(n)) && !works("P1 - UAMS ED-V").some((n) => /^ACH/.test(n)), "no ACH shifts for the PGY-1 roles or Admin");
  ok(shifts.filter((s) => s.anyInstitution).map((s) => s.name).sort().join("|") === "ACH MID|ACH night", "the ACH shifts are open by role wherever a person is assigned");
  ok(works("P1 - VA MICU").length === 0 && R("P1 - VA MICU").institutions.length === 0, "off-service roles: no shifts, no institution");
  ok(R("P1 - UAMS ED").institutions.length === 1 && R("P1 - UAMS ED").institutions[0].institutionId === "uams_inst_uams", "department roles at UAMS");
  const rules = await db.rule.findMany({ where: { programId: RES }, include: { targets: true } });
  ok(rules.every((r) => r.status === "PUBLISHED" && r.enabled), "every rule published and on");
  ok(rules.every((r) => !paramErrors(r.template, r.params)), `every rule's settings are valid (${rules.filter((r) => paramErrors(r.template, r.params)).map((r) => r.id).join(", ")})`);
  const prog = rules.filter((r) => r.scope === "PROGRAM");
  ok(prog.length === 18 && prog.filter((r) => r.level === "HARD").length === 8, `18 whole-program rules from UT Houston (8 hard, 10 soft) (${prog.length})`);
  ok(!prog.some((r) => JSON.stringify(r.params).includes('"weekdays"') || /wednesday/i.test(r.originalText ?? "")), "no Wednesday-night rules");
  ok(!prog.some((r) => JSON.stringify(r.params).includes("uth_")), "none naming UT Houston's shifts");
  const role = rules.filter((r) => r.scope === "ROLE");
  const wed = role.find((r) => r.id === "uams_res_wed_day_periodic_only");
  const others = role.filter((r) => r !== wed);
  ok(others.length === 45 && others.every((r) => r.targets.length === 1 && r.targets[0].roleId), `45 rotation-role rules, each on its role (${others.length})`);
  ok(!!wed && wed.level === "HARD" && wed.template === "unavailable" && JSON.stringify(wed.params) === JSON.stringify({ weekdays: [2], category_ids: ["uams_cat_day"] })
    && wed.targets.length === 27 && !wed.targets.some((t) => t.roleId === "periodic_uams_residents"), "Wednesday day shifts: every role but Periodic Participant is kept off them (0030)");
  const peds = role.find((r) => r.template === "interval_days_off")!;
  ok(ruleText(peds.template, peds.params, {}) === "Off for the first 50% of the calendar days of the interval and the day after it", `the Peds rule in words: "${ruleText(peds.template, peds.params, {})}"`);

  // ---- made-up residents, one interval ----
  await db.timeOff.deleteMany({ where: { programId: RES } });
  await db.assignment.deleteMany({ where: { programId: RES } });
  await db.interval.deleteMany({ where: { programId: RES } });
  await db.participant.deleteMany({ where: { programId: RES } });
  const mix: [string, number, number][] = [            // role, how many, graduation year
    ["P1 - UAMS ED", 4, 2029], ["P1 - UAMS ED-V", 2, 2029], ["P1 - Peds ED/UAMS ED", 1, 2029], ["P1 - VA MICU", 1, 2029], ["P1 - Baptist ED", 1, 2029], ["P1 - UAMS Trauma", 1, 2029], ["P1 - Intro to EM", 1, 2029],
    ["P2 - UAMS ED", 2, 2028], ["P2 - UAMS ED-V", 1, 2028], ["P2 - VA MICU", 2, 2028], ["P2 - UAMS SICU", 2, 2028], ["P2 - ACH PICU", 1, 2028], ["P2 - Tox/Ultrasound", 2, 2028],
    ["P3 - UAMS ED", 2, 2027], ["P3 - UAMS ED-V", 1, 2027], ["P3 - Admin", 1, 2027], ["P3 - Teach", 1, 2027], ["P3 - Elective", 2, 2027],
    ["CP3 - UAMS ED", 1, 2027], ["CP3 - UAMS ED-V", 1, 2027], ["CP3 - Admin", 1, 2027],
  ];
  const iv = await db.interval.create({ data: { programId: RES, name: "Test block", startDate: D("2027-01-04"), endDate: D("2027-01-31") } });
  const next = await db.interval.create({ data: { programId: RES, name: "Next block", startDate: D("2027-02-01"), endDate: D("2027-02-28") } });
  const who: Record<string, string[]> = {};
  let k = 0;
  for (const [rn, count, grad] of mix) for (let i = 0; i < count; i++) {
    k++;
    const p = await db.participant.create({ data: { programId: RES, firstName: `Test${k}`, lastName: "Resident", email: `test${k}@example.org`, graduationYear: grad } });
    const a = await db.assignment.create({ data: { programId: RES, participantId: p.id, intervalId: iv.id, roleId: R(rn).id, startDate: iv.startDate, endDate: iv.endDate } });
    for (const ri of R(rn).institutions) await db.assignmentInstitution.create({ data: { assignmentId: a.id, institutionId: ri.institutionId } as Any });   // as the app copies the role's
    (who[rn] ??= []).push(p.id);
  }
  const edv = who["P1 - UAMS ED-V"][0];
  await db.timeOff.create({ data: { programId: RES, participantId: edv, startDate: D("2027-01-15"), endDate: D("2027-01-21"), kind: "VACATION" } as Any });
  const toBaptist = who["P1 - UAMS ED"][0];                 // next block: Baptist ED, so nothing late on Jan 31
  await db.assignment.create({ data: { programId: RES, participantId: toBaptist, intervalId: next.id, roleId: R("P1 - Baptist ED").id, startDate: next.startDate, endDate: next.endDate } });

  const c = await compileInterval(iv.id);
  const cfg = c.config as Any, n = cfg.n_days;
  const P = (id: string) => cfg.residents.find((r: Any) => r.id === id);
  ok(n === 28 && cfg.residents.length === k, `a 28-day interval with ${k} residents`);
  const warns = (c.warnings ?? []).filter((w: string) => !/no academic day is called "Conference"|No published schedule for the previous interval/.test(w));
  ok(!warns.length, `no compile warnings but the expected two (${warns.slice(0, 3).join("; ")})`);
  const pedsId = who["P1 - Peds ED/UAMS ED"][0];
  ok((P(pedsId).unavailable ?? []).some((x: Any) => x.from_day === 0 && x.to_day === 14), "Peds ED/UAMS ED: off days 0-14 (14 days and the day after)");
  ok((P(edv).rules ?? []).some((q: Any) => q.kind === "sequence" && q.hard && q.direction === "before" && q.first?.event === "vacation"), "ED-V: no evening/MID/night before vacation reaches the engine, hard");
  ok((P(edv).rules ?? []).some((q: Any) => q.kind === "sequence" && !q.hard && q.direction === "after"), "ED-V: no day shift after vacation, as a goal");
  ok((P(toBaptist).unavailable ?? []).some((x: Any) => x.from_day === n - 1 && x.by === "day" && x.categories?.length === 2), "next block Baptist: no MID or night on the last day");

  const dir = mkdtempSync(join(tmpdir(), "cad-uams-"));
  writeFileSync(join(dir, "cfg.json"), JSON.stringify(cfg));
  execFileSync(process.env.ENGINE_PYTHON || "python3", ["run.py", join(dir, "cfg.json"), "--out", dir, "--result", join(dir, "r.json"), "--seconds", "60", "--polish-seconds", "10"], { cwd: join(process.cwd(), ".."), stdio: "ignore", timeout: 400000 });
  const r = JSON.parse(readFileSync(join(dir, "r.json"), "utf8"));
  ok(r.validator.hard_violations.length === 0, `scheduled with no hard rule broken (${r.validator.hard_violations.slice(0, 3).join("; ")})`);
  const sched = (r.slots as Any[]).flatMap((x) => (x.assigned ?? []).map((pid: string) => ({ ...x, resident: pid })));
  const nameOf = (ref: string) => shifts.find((s) => s.id === ref)?.name ?? ref;
  const count = (pid: string) => sched.filter((x) => x.resident === pid).length;
  ok(who["P1 - UAMS ED"].every((p) => count(p) === 19), `P1 UAMS ED: 19 shifts each (${who["P1 - UAMS ED"].map(count).join(", ")})`);
  ok(sched.filter((x) => who["P1 - UAMS ED"].includes(x.resident)).every((x) => / Int$/.test(nameOf(x.ref))), "P1s only on intern shifts");
  ok(!sched.some((x) => x.resident === pedsId && x.cal <= 14), `Peds ED/UAMS ED: nothing before day 15 (${count(pedsId)} shifts)`);
  ok(!sched.some((x) => x.resident === edv && x.cal === 10 && /Eve|Night/.test(nameOf(x.ref))), "ED-V: no evening or night the day before vacation");
  ok(!sched.some((x) => x.resident === toBaptist && x.day === n - 1 && /Night/.test(nameOf(x.ref))), "next block Baptist: no night on the last day");
  ok(!sched.some((x) => x.category === "Day" && x.cal % 7 === 2), "nobody (no periodic participants here) works a Wednesday day shift");
  const offService = mix.filter(([rn]) => R(rn).defaultMinShifts === 0).flatMap(([rn]) => who[rn]);
  ok(offService.every((p) => count(p) === 0), "off-service roles never scheduled");
  const open = (r.slots as Any[]).filter((x) => (x.assigned ?? []).length < (x.need ?? 1));
  const ach = open.filter((x) => /^ACH/.test(nameOf(x.ref))).length;
  const upperEd = ["P2 - UAMS ED", "P2 - UAMS ED-V", "P3 - UAMS ED", "P3 - UAMS ED-V", "CP3 - UAMS ED", "CP3 - UAMS ED-V"].flatMap((rn) => who[rn] ?? []);
  const achWorked = sched.filter((x) => /^ACH/.test(nameOf(x.ref)));
  ok(achWorked.length > 0 && achWorked.every((x) => upperEd.includes(x.resident)), `ACH shifts worked (${achWorked.length}), all by upper-level UAMS ED / ED-V residents`);
  console.log(`     open shifts: ${open.length} (ACH ${ach}, UAMS ${open.length - ach}: ${[...new Set(open.filter((x) => !/^ACH/.test(nameOf(x.ref))).map((x) => nameOf(x.ref)))].join(", ")})`);
  console.log(failed ? `\n${failed} FAILED` : "\nall ok");
  process.exitCode = failed ? 1 : 0;
}
main().finally(() => db.$disconnect());
