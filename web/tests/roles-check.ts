// Roles on interval assignments (16 Dec 2026): each person's role comes from their assignment for the interval; a role's
// institutions (one = defined by role) shape assignments; and the roles a person has in the intervals before and after,
// with the next interval's published shifts, reach across the boundary when a schedule is generated.
//   npm run db:reset && npx tsx tests/roles-check.ts
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "../src/lib/db";
import { compileInterval } from "../src/lib/compile";
import { fingerprint, ownInputs } from "../src/lib/engine";
import { currentRoleIds, roleOnDate, rolesInSpan } from "../src/lib/roles";
import { defaultRows, siteProblem } from "../src/lib/role-institutions";

let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const D = (s: string) => new Date(s + "T00:00:00Z");

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  const IV = "iv_7";
  const res = async () => (await compileInterval(IV)).config.residents as Any[];

  // ── the role comes from the assignment ──
  ok((await db.$queryRaw<{ n: bigint }[]>`SELECT count(*) n FROM "Participant" WHERE "roleId" IS NOT NULL`)[0].n === BigInt(0), "no participant has a role on their profile");
  const a01 = await db.assignment.findFirstOrThrow({ where: { participantId: "p01", intervalId: IV } });
  const before = (await res()).find((r) => r.id === "p01");
  await db.assignment.update({ where: { id: a01.id }, data: { roleId: "role_pgy3" } });
  const after = (await res()).find((r) => r.id === "p01");
  ok(before.pgy === 1 && after.pgy === 3, `changing their role on the assignment changes their level for the interval (${before.pgy} -> ${after.pgy})`);
  const grid = await db.shiftRole.findMany({ where: { eligible: false } });
  const noPgy1 = grid.filter((g) => g.roleId === "role_pgy1").map((g) => g.shiftId);
  const opened = noPgy1.filter((x) => after.only_shifts.includes(x));
  ok(noPgy1.every((x) => !before.only_shifts.includes(x)) && opened.length > 0, `and the shifts they can work follow the new role's grid (${opened.length} shift(s) closed to PGY-1 open to them as PGY-3)`);
  await db.assignment.update({ where: { id: a01.id }, data: { roleId: a01.roleId } });

  // ── the helpers ──
  const asg = [{ participantId: "x", roleId: "A", startDate: D("2027-01-01"), endDate: D("2027-01-10") }, { participantId: "x", roleId: "B", startDate: D("2027-01-11"), endDate: D("2027-01-31") }];
  ok(rolesInSpan(asg, D("2027-01-01"), D("2027-01-31")).get("x") === "B", "a person's role for an interval is the one covering most of it");
  ok(roleOnDate(asg, "x", D("2027-01-05")) === "A" && roleOnDate(asg, "x", D("2027-01-20")) === "B", "and on a date, the one covering that date");
  ok(currentRoleIds(asg, D("2027-02-15")).get("x") === "B" && currentRoleIds(asg, D("2026-12-01")).get("x") === "A", "now: today's, else the most recent, else the next");

  // ── a role's institutions ──
  const insts = await db.institution.findMany({ where: { programId: "prog_demo" } });
  const name = (id: string) => insts.find((i) => i.id === id)?.name ?? id;
  ok(siteProblem([], ["inst_mhh"], name, "R") === null, "a role with no institutions of its own allows any");
  ok(!!siteProblem([{ institutionId: "inst_lbj", sharePercent: null }], ["inst_mhh"], name, "R")?.includes("defined by role"), "a role defined at one institution refuses another");
  ok(!!siteProblem([{ institutionId: "inst_lbj", sharePercent: 50 }, { institutionId: "inst_mhh", sharePercent: 50 }], ["inst_lbj"], name, "R") === false, "a split role allows working at only some of its institutions");
  ok(JSON.stringify(defaultRows([{ institutionId: "inst_lbj", sharePercent: 30 }, { institutionId: "inst_mhh", sharePercent: 70 }], [])) === JSON.stringify([{ institutionId: "inst_lbj", sharePercent: 30 }, { institutionId: "inst_mhh", sharePercent: 70 }]), "new assignments start with the role's shares");
  await db.roleInstitution.create({ data: { roleId: "role_pgy1", institutionId: "inst_lbj" } });
  const c1 = await compileInterval(IV);
  ok(c1.warnings.some((w) => /outside the PGY-1 role's institutions/.test(w)), "an assignment outside its role's institutions is reported when compiling");
  await db.roleInstitution.deleteMany({ where: { roleId: "role_pgy1" } });

  // ── the interval before: a different role, with its own rules, and its last week worked ──
  const iv6 = await db.interval.findUniqueOrThrow({ where: { id: "iv_6" } });
  await db.assignment.create({ data: { programId: "prog_demo", participantId: "p01", roleId: "role_pgy3", intervalId: "iv_6", startDate: iv6.startDate, endDate: iv6.endDate } });
  await db.rule.create({ data: { programId: "prog_demo", scope: "ROLE", template: "max_days_in_a_row", params: { n: 3 }, level: "HARD", status: "PUBLISHED", targets: { create: [{ roleId: "role_pgy3" }] } } });
  await db.rule.create({ data: { programId: "prog_demo", scope: "ROLE", template: "no_night_then_day", params: {}, level: "SOFT", priority: 4, weight: 5, status: "PUBLISHED", targets: { create: [{ roleId: "role_pgy3" }] } } });
  // ── the interval after: published, with a different role for p03 ──
  const iv8 = await db.interval.create({ data: { programId: "prog_demo", name: "Block 8", startDate: D("2027-02-01"), endDate: D("2027-02-28"), status: "PUBLISHED" } });
  await db.assignment.create({ data: { programId: "prog_demo", participantId: "p03", roleId: "role_pgy2", intervalId: iv8.id, startDate: iv8.startDate, endDate: iv8.endDate } });
  await db.rule.create({ data: { programId: "prog_demo", scope: "ROLE", template: "max_nights_in_a_row", params: { n: 1 }, level: "HARD", status: "PUBLISHED", targets: { create: [{ roleId: "role_pgy2" }] } } });
  const sch8 = await db.schedule.create({ data: { intervalId: iv8.id, source: "IMPORT", status: "PUBLISHED", runStatus: "DONE", label: "Block 8", publishedAt: new Date() } });
  const night = await db.shiftCategory.findFirstOrThrow({ where: { programId: "prog_demo", isNight: true } });
  await db.scheduledShift.createMany({ data: [1, 2, 3].map((d) => ({ scheduleId: sch8.id, participantId: "p03", institutionId: "inst_mhh", categoryId: night.id, name: "Night (Block 8)",
    dutyDate: D(`2027-02-0${d}`), startsAt: new Date(`2027-02-0${d}T19:00:00Z`), endsAt: new Date(`2027-02-0${d + 1}T07:00:00Z`) })) });

  const c = await compileInterval(IV);
  const cfg = c.config as Any;
  const p01 = cfg.residents.find((r: Any) => r.id === "p01"), p03 = cfg.residents.find((r: Any) => r.id === "p03");
  ok(p01.edge?.before?.limits?.max_consecutive_days === 3, `p01 was PGY-3 before: its 3-days-in-a-row limit is sent for the days reaching back (${JSON.stringify(p01.edge?.before?.limits)})`);
  ok(p01.edge.before.rules.some((q: Any) => q.kind === "no_night_then_day" && !q.hard), "with its soft rule that reaches across");
  ok(!p01.edge.after, "the same role after (none known): nothing extra");
  ok(cfg.following?.filter((f: Any) => f.resident === "p03").length === 3 && cfg.following.every((f: Any) => f.day >= cfg.n_days), `the next interval's 3 published nights for p03 are sent as following shifts (${cfg.following?.length})`);
  ok(p03.edge?.after?.rules?.some((q: Any) => q.kind === "max_nights_in_a_row" && q.hard), "p03 is PGY-2 next: its 1-night-in-a-row rule reaches back");
  ok(c.compiledRules.some((r: Any) => r.origin === "Next interval") && c.compiledRules.some((r: Any) => r.origin === "Roles before and after"), "the compiled rules list both");
  const plain = { ...cfg, following: undefined, residents: cfg.residents.map(({ edge: _e, ...r }: Any) => r) };
  delete plain.following;
  ok(fingerprint(ownInputs(cfg)) === fingerprint(plain), "the neighbouring intervals are left out of the fingerprint (publishing them does not make this schedule look out of date)");

  // ── a real run: nothing broken across either boundary ──
  const dir = mkdtempSync(join(tmpdir(), "cad-roles-"));
  writeFileSync(join(dir, "cfg.json"), JSON.stringify(cfg));
  execFileSync("python3", ["run.py", join(dir, "cfg.json"), "--out", dir, "--result", join(dir, "r.json"), "--seconds", "40", "--polish-seconds", "8"], { cwd: join(process.cwd(), ".."), stdio: "ignore", timeout: 300000 });
  const r = JSON.parse(readFileSync(join(dir, "r.json"), "utf8"));
  ok(r.validator.hard_violations.length === 0, `scheduled with no hard rule broken, across both boundaries (${r.validator.hard_violations.slice(0, 2).join("; ")})`);
  // who works what, from the result's slots
  const sched = (r.slots as Any[]).flatMap((x) => (x.assigned ?? []).map((pid: string) => ({ ...x, resident: pid })));
  const n = cfg.n_days;
  const nightCat = (cfg.night_categories as string[]);
  const lastNight = sched.filter((x: Any) => x.resident === "p03" && x.day === n - 1 && nightCat.includes(x.category));
  ok(!lastNight.length, "p03 works no night on the last day: with the next interval's first night that would be 2 nights in a row, over PGY-2's limit of 1");
  const p01first = sched.filter((x: Any) => x.resident === "p01" && x.day < 4).map((x: Any) => x.day);
  const hist = (cfg.history as Any[]).filter((h: Any) => h.resident === "p01").map((h: Any) => h.day - (h.counts_as_previous_day ? 1 : 0));
  const days = new Set<number>([...hist, ...p01first]);
  let run = 0, worst = 0;
  for (let d = -7; d < 6; d++) { run = days.has(d) ? run + 1 : 0; if (run && d >= 0 && d - run + 1 < 0) worst = Math.max(worst, run); }
  ok(worst <= 3, `p01's first days never make more than 3 in a row with Block 6's last days (PGY-3's limit), longest such run ${worst}`);
}
main().then(async () => { await db.$disconnect(); console.log(failed ? `\n${failed} FAILED` : "\nall checks passed"); process.exit(failed ? 1 : 0); })
  .catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
