// Rotation roles (17 Dec 2026): the role rules about days of the interval and the share of shifts, from the database to
// the engine and through a real run.
//   - site_by_days        first at one institution for a share of the interval's days, then at the other
//   - interval_days_off   days off counted from the start or end of the interval (first N, last N but the last day, a %)
//   - rotation_boundary   the day before a role's interval begins / after it ends, held in the neighbouring interval
//   - share_of_shifts     at least / at most a percentage of a person's shifts match
//   - a 0-hour role with no shifts: accepted, never scheduled, never named as a reason for an open shift
//   - min_nights_in_a_row (19 Dec 2026): the open end only when the next interval's role can carry a run of nights on
//   npm run db:reset && npx tsx tests/rotation-roles-check.ts
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "../src/lib/db";
import { compileInterval } from "../src/lib/compile";
import { engineStatus, paramErrors, ruleText } from "../src/lib/rule-templates";

let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const D = (s: string) => new Date(s + "T00:00:00Z");
const PID = "prog_demo", IV = "iv_7";

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  const role = (id: string, name: string, min: number, max: number) => db.role.create({ data: { id, programId: PID, name, level: 1, contractUnit: "HOURS", defaultMinHours: min, defaultMaxHours: max } });
  await role("role_split", "R LBJ/MHH", 120, 128);
  await role("role_ems", "R EMS", 64, 72);
  await role("role_micu", "R MICU", 0, 0);
  const shifts = await db.shift.findMany({ where: { programId: PID } });
  // the 0-hour role works no shift (the role grid all unticked); the others copy PGY-1's
  const pgy1 = new Map((await db.shiftRole.findMany({ where: { roleId: "role_pgy1" } })).map((x) => [x.shiftId, x.eligible]));
  await db.shiftRole.createMany({ data: shifts.flatMap((s) => [
    { shiftId: s.id, roleId: "role_micu", eligible: false, requiredCount: 0 },
    { shiftId: s.id, roleId: "role_split", eligible: pgy1.get(s.id) ?? true, requiredCount: 0 },
    { shiftId: s.id, roleId: "role_ems", eligible: pgy1.get(s.id) ?? true, requiredCount: 0 }]) });
  const nights = shifts.filter((s) => s.categoryId === "cat_night").map((s) => s.id);
  const rules: [string, string, Any, "HARD" | "SOFT", number?, number?][] = [
    ["role_split", "site_by_days", { first_institution_id: "inst_lbj", first_pct: 50, then_institution_id: "inst_mhh" }, "HARD"],
    ["role_split", "share_of_shifts", { match: { shift_ids: nights }, op: "max", pct: 25 }, "HARD"],
    ["role_ems", "interval_days_off", { part: "first", days: 6 }, "HARD"],
    ["role_ems", "interval_days_off", { part: "last", days: 8, except_last_day: true }, "HARD"],
    ["role_micu", "rotation_boundary", { when: "day_before_start" }, "HARD"],
    ["role_micu", "rotation_boundary", { when: "day_after_end" }, "HARD"],
    ["role_micu", "rotation_boundary", { when: "day_before_start", category_ids: ["cat_eve"] }, "SOFT", 1, 10],
  ];
  for (const [r, template, params, level, priority, weight] of rules) {
    ok(!paramErrors(template, params) && engineStatus({ template, params, level, scope: "ROLE", needsReview: false, status: "PUBLISHED" }).status === "enforced", `${template} ${JSON.stringify(params).slice(0, 60)}: valid and enforced`);
    await db.rule.create({ data: { programId: PID, scope: "ROLE", template, params, level, priority: priority ?? null, weight: weight ?? null, status: "PUBLISHED", targets: { create: [{ roleId: r }] } } });
  }
  const names = { inst_lbj: "LBJ Hospital", inst_mhh: "Memorial Hermann Hospital", cat_eve: "Evening" };
  ok(ruleText("site_by_days", rules[0][2], names) === "Works at LBJ Hospital for the first 50% of the interval's calendar days, then at Memorial Hermann Hospital", "reads as a sentence: " + ruleText("site_by_days", rules[0][2], names));
  ok(ruleText("interval_days_off", rules[3][2], names).includes("last 8 calendar days of the interval, except its last day"), "reads as a sentence: " + ruleText("interval_days_off", rules[3][2], names));
  ok(ruleText("rotation_boundary", rules[6][2], names) === "No Evening shift on the day before this role's interval begins", "reads as a sentence: " + ruleText("rotation_boundary", rules[6][2], names));

  // p01: split; p02: EMS days off; p05: 0 hours in this interval; p03: MICU next interval; p04: MICU the interval before
  const setRole = async (pid: string, roleId: string) => {
    const a = await db.assignment.findFirstOrThrow({ where: { participantId: pid, intervalId: IV } });
    await db.assignment.update({ where: { id: a.id }, data: { roleId } });
    await db.assignmentInstitution.deleteMany({ where: { assignmentId: a.id } });
    if (roleId === "role_split") await db.assignmentInstitution.createMany({ data: [{ assignmentId: a.id, institutionId: "inst_lbj", sharePercent: 50 }, { assignmentId: a.id, institutionId: "inst_mhh", sharePercent: 50 }] });
  };
  await setRole("p01", "role_split"); await setRole("p02", "role_ems"); await setRole("p05", "role_micu");
  const iv8 = await db.interval.create({ data: { programId: PID, name: "Block 8 (test)", startDate: D("2027-02-01"), endDate: D("2027-02-28") } });
  await db.assignment.create({ data: { programId: PID, participantId: "p03", intervalId: iv8.id, roleId: "role_micu", startDate: iv8.startDate, endDate: iv8.endDate } });
  await db.assignment.create({ data: { programId: PID, participantId: "p04", intervalId: "iv_6", roleId: "role_micu", startDate: D("2026-12-07"), endDate: D("2027-01-03") } });
  // (19 Dec 2026) no solo nights: a run may stop at the end only when the next interval's role can carry it on
  const p06 = await db.assignment.findFirstOrThrow({ where: { participantId: "p06", intervalId: IV } });
  await db.assignment.create({ data: { programId: PID, participantId: "p06", intervalId: iv8.id, roleId: p06.roleId, startDate: iv8.startDate, endDate: iv8.endDate } });
  await db.rule.create({ data: { programId: PID, scope: "PROGRAM", template: "min_nights_in_a_row", params: { n: 2 }, level: "HARD", status: "PUBLISHED" } });

  const c = await compileInterval(IV);
  const cfg = c.config as Any, n = cfg.n_days;
  const R = (id: string) => cfg.residents.find((r: Any) => r.id === id);
  const u = (id: string) => (R(id).unavailable ?? []) as Any[];
  ok(n === 28, "a 28-day interval");
  ok(u("p01").some((x) => x.sites?.[0] === "MHH" && x.to_day === 13) && u("p01").some((x) => x.sites?.[0] === "LBJ" && x.from_day === 14), "split: LBJ for days 0-13, MHH from day 14 (50% of 28 days)");
  ok(R("p01").site_share?.LBJ === 50, "split: the 50/50 share of shifts is still a goal");
  ok((R("p01").rules ?? []).some((q: Any) => q.kind === "share" && q.op === "max" && q.pct === 25 && q.hard && q.match.refs?.length === nights.length), "share of shifts reaches the engine with its shifts");
  ok(u("p02").some((x) => x.from_day === 0 && x.to_day === 5) && u("p02").some((x) => x.from_day === 20 && x.to_day === 26), "EMS: off days 0-5, and days 20-26 (the last 8 but the very last)");
  ok(u("p03").some((x) => x.from_day === n - 1 && x.to_day === n - 1 && x.by === "day" && !x.categories), "MICU next interval: no shift on the last day, by the day a shift belongs to");
  ok((R("p03").rules ?? []).some((q: Any) => q.kind === "unavailable" && !q.hard && q.weight === 10 && q.from_day === n - 1 && q.categories?.length === 1), "MICU next interval: the soft 'no evening' too, as a goal");
  ok(u("p04").some((x) => x.from_day === 0 && x.to_day === 0 && x.by === "day"), "MICU the interval before: no shift on the first day");
  ok(!u("p01").some((x) => x.by === "day"), "no boundary rule for someone whose neighbouring roles have none");
  ok(R("p05").hours_max === 0 && R("p05").only_shifts.every((s: string) => shifts.find((x) => x.id === s)?.countsTowardTotal === false), "0-hour role: no shift that counts open to them");
  ok(c.compiledRules.some((r: Any) => r.template === "rotation_boundary" && r.engine === "enforced"), "the compiled rules list the new kinds as enforced");
  const mn = (id: string) => (R(id).rules ?? []).find((q: Any) => q.kind === "min_nights_in_a_row");
  ok(mn("p06")?.hard && mn("p06")?.n === 2 && mn("p06")?.open_end === true, "no solo nights: open end for someone whose next role can work nights");
  ok(mn("p03")?.open_end === false, "no solo nights: no open end when the next role is a 0-hour rotation");
  ok(mn("p07")?.open_end === false, "no solo nights: no open end with no next interval assignment");

  // ---- a real run ----
  const dir = mkdtempSync(join(tmpdir(), "cad-rot-"));
  writeFileSync(join(dir, "cfg.json"), JSON.stringify(cfg));
  execFileSync(process.env.ENGINE_PYTHON || "python3", ["run.py", join(dir, "cfg.json"), "--out", dir, "--result", join(dir, "r.json"), "--seconds", "40", "--polish-seconds", "8"], { cwd: join(process.cwd(), ".."), stdio: "ignore", timeout: 300000 });
  const r = JSON.parse(readFileSync(join(dir, "r.json"), "utf8"));
  ok(r.validator.hard_violations.length === 0, `scheduled with no hard rule broken (${r.validator.hard_violations.slice(0, 2).join("; ")})`);
  const sched = (r.slots as Any[]).flatMap((x) => (x.assigned ?? []).map((pid: string) => ({ ...x, resident: pid })));
  const site = (x: Any) => x.site;
  const p01 = sched.filter((x) => x.resident === "p01");
  ok(p01.length > 0 && p01.every((x) => (site(x) === "LBJ") === (x.cal < 14)), `split: ${p01.length} shifts, LBJ before day 14 and MHH from it`);
  ok(5 * p01.filter((x) => nights.includes(x.ref)).length <= 5 * p01.length * 0.25 + 1e-9, "split: at most 25% nights");
  ok(!sched.some((x) => x.resident === "p02" && ((x.cal >= 0 && x.cal <= 5) || (x.cal >= 20 && x.cal <= 26))), "EMS: nothing on the days off");
  ok(!sched.some((x) => x.resident === "p03" && x.day === n - 1), "MICU next: nothing on the last day");
  ok(!sched.some((x) => x.resident === "p04" && x.day === 0), "MICU before: nothing on the first day");
  ok(!sched.some((x) => x.resident === "p05"), "0-hour role: never scheduled");
  ok(!JSON.stringify(r.open_shifts ?? []).includes(R("p05").name), "0-hour role: never named as a reason for an open shift");
  console.log(failed ? `\n${failed} FAILED` : "\nall ok");
  process.exitCode = failed ? 1 : 0;
}
main().finally(() => db.$disconnect());
