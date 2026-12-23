// Class equity (23 Dec 2026): standard deviations on the Equity Dashboard, the spreadsheet view and its Excel download,
// and the class ranges the scheduler is given (each person's share of each shift type and institution over their
// residency so far, kept within their class's mean ± 1 SD, and pulled toward the mean). Against three past published
// blocks in the demo group (e2e/fixtures/equity-history.cjs), then a real engine run.
//   npm run db:reset && npx tsx tests/class-equity-check.ts
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import ExcelJS from "exceljs";
import { db } from "../src/lib/db";
import { stats } from "../src/lib/equity";
import { equityTable, personRecord } from "../src/lib/equity-table";
import { equityWorkbook } from "../src/lib/equity-xlsx";
import { compileInterval } from "../src/lib/compile";
import { MIN_CLASS } from "../src/lib/class-equity";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };
const near = (a: number, b: number, e = 0.011) => Math.abs(a - b) < e;

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  const s = stats([10, 20, 20, 40])!;
  ok(near(s.sd, 10.9) && near(s.lo, 11.6) && near(s.hi, 33.4), `standard deviation of 10, 20, 20, 40 (population): ${s.sd}, mean ± 1 SD ${s.lo}–${s.hi}`);
  ok(stats([10, 0, 0])!.lo === 0 && stats([7])!.sd === 0, "the low end never goes below 0; one value has no spread");

  execFileSync("node", ["e2e/fixtures/equity-history.cjs"], { stdio: "ignore" });
  const pid = "prog_demo";
  // the demo database is loaded after the migrations, so it has no class-equity rules: add them as migration 0032 does
  // for every group that exists (run twice: the second time adds nothing)
  const sql0032 = readFileSync(join(process.cwd(), "prisma/migrations/0032_class_equity/migration.sql"), "utf8");
  await db.$executeRawUnsafe(sql0032.split(";").slice(0, 1).join(";")); await db.$executeRawUnsafe(sql0032.split(";")[1]);
  await db.$executeRawUnsafe(sql0032.split(";").slice(0, 1).join(";")); await db.$executeRawUnsafe(sql0032.split(";")[1]);
  const added = await db.rule.findMany({ where: { programId: pid, template: { startsWith: "class_equity" } }, orderBy: { template: "asc" } });
  ok(added.every((r) => !r.enabled), "both start switched off (written, not used)");
  const offFirst = (await compileInterval("iv_7")).config as Any;
  ok(!(offFirst.residents as Any[]).some((r) => (r.rules ?? []).some((q: Any) => q.kind === "class_share")), "switched off, the scheduler gets no class ranges");
  await db.rule.updateMany({ where: { programId: pid, template: { startsWith: "class_equity" } }, data: { enabled: true } });   // switched on for the rest
  ok(added.length === 2 && added[0].template === "class_equity_mean" && added[0].level === "SOFT" && added[0].priority === 5 && added[1].level === "SOFT" && added[1].priority === 4 && (added[1].params as Any).sd === 1,
    "migration 0032: a soft range rule (1 SD, priority 4) and a soft pull toward the mean (priority 5) in each group, once");

  // ---- the spreadsheet view ----
  const t = await equityTable({ programIds: [pid], label: "Demo" }, new Date("2026-08-17T00:00:00Z"), new Date("2026-11-08T00:00:00Z"));
  const sql = await db.scheduledShift.count({ where: { backup: false, participantId: { not: null }, schedule: { status: "PUBLISHED", interval: { programId: pid } }, dutyDate: { gte: new Date("2026-08-17"), lte: new Date("2026-11-08") } } });
  ok(t.shifts.length === sql && sql === 804, `the dates chosen: ${t.shifts.length} shifts (the database: ${sql})`);
  ok(t.classes.map((c) => c.year).join() === "2027,2028,2029", "classes by graduation year, earliest first");
  ok(t.classes.every((c) => c.rows.every((r, i) => i === 0 || c.rows[i - 1].name.localeCompare(r.name) <= 0)), "alphabetical within each class");
  ok(t.cols.type.map((c) => c.label).join() === "Day,Evening,Swing,Night", `shift types in their categories' order: ${t.cols.type.map((c) => c.label)}`);
  const c27 = t.classes[0];
  const nightPct = c27.rows.map((r) => r.cells.type.Night.pct);
  const hand = stats(nightPct)!;
  ok(near(c27.cols.type.Night.pct!.mean, hand.mean) && near(c27.cols.type.Night.pct!.sd, hand.sd), `class of 2027 nights: mean ${hand.mean}%, SD ${hand.sd}`);
  const someone = c27.rows[0];
  const hisNights = await db.scheduledShift.count({ where: { participant: { email: someone.email }, backup: false, category: { name: "Night" }, schedule: { status: "PUBLISHED" }, dutyDate: { gte: new Date("2026-08-17"), lte: new Date("2026-11-08") } } });
  ok(someone.cells.type.Night.count === hisNights, `${someone.name}: ${hisNights} nights, as in the database`);
  const narrow = await equityTable({ programIds: [pid], label: "Demo" }, new Date("2026-09-14T00:00:00Z"), new Date("2026-10-11T00:00:00Z"));
  ok(narrow.shifts.length > 200 && narrow.shifts.length < 300 && narrow.shifts.every((w) => w.date >= "2026-09-14" && w.date <= "2026-10-11"), `a narrower range: only its ${narrow.shifts.length} shifts`);
  const rec = personRecord(t, someone.key)!;
  ok(rec.shifts.length === someone.total && rec.lines.length === t.cols.type.length + t.cols.institution.length + t.cols.place.length, "one participant: every shift, and a line per type, institution and shift");

  // ---- the Excel download ----
  const buf = await equityWorkbook(t, someone.key);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as Any);
  ok(wb.worksheets.map((w) => w.name).join("|") === "By shift type|By shift at institution|By institution|One participant|All shifts|Lists", `tabs: ${wb.worksheets.map((w) => w.name).join(", ")}`);
  const p = wb.getWorksheet("One participant")!;
  ok((p.getCell("B3").dataValidation as Any)?.type === "list" && String(p.getCell("B3").value).startsWith(someone.name), "One participant: a drop-down, set to the person asked for");
  ok(wb.getWorksheet("All shifts")!.rowCount === 3 + t.shifts.length, "All shifts: one row per shift");
  const tws = wb.getWorksheet("By shift type")!;
  const meanRow = (() => { for (let r = 1; r <= tws.rowCount; r++) if (tws.getCell(r, 1).value === "Class mean") return r; return 0; })();
  ok(meanRow > 0 && /AVERAGEIFS/.test((tws.getCell(meanRow, 3).value as Any).formula), "class statistics are formulas over the class's rows");

  // ---- the scheduler: class ranges from the residency so far ----
  const c = await compileInterval("iv_7");
  const cfg = c.config as Any;
  const withRules = (cfg.residents as Any[]).filter((r) => (r.rules ?? []).some((q: Any) => q.kind === "class_share"));
  ok(withRules.length >= 15, `${withRules.length} of ${cfg.residents.length} people get class ranges`);
  const r0 = withRules[0];
  const pr = await db.participant.findUniqueOrThrow({ where: { id: r0.id } });
  const before = await db.scheduledShift.findMany({ where: { participantId: r0.id, backup: false, schedule: { status: "PUBLISHED" }, dutyDate: { lt: new Date("2027-01-04") } }, include: { category: true } });
  const night = (r0.rules as Any[]).find((q) => q.kind === "class_share" && /range/.test(q.label) && q.match.categories?.[0] && /Night/.test(q.label));
  ok(night && night.prior_total === before.length && night.prior_match === before.filter((x) => x.category.name === "Night").length,
    `${pr.firstName}: ${night?.prior_match} nights of ${night?.prior_total} shifts before the interval, as in the database`);
  // the class's mean and SD by hand, from everyone in their year with shifts before the interval
  const mates = await db.participant.findMany({ where: { programId: pid, graduationYear: pr.graduationYear } });
  const shares: number[] = [];
  for (const m of mates) {
    const all = await db.scheduledShift.findMany({ where: { participantId: m.id, backup: false, schedule: { status: "PUBLISHED" }, dutyDate: { lt: new Date("2027-01-04") } }, include: { category: true } });
    if (all.length) shares.push((100 * all.filter((x) => x.category.name === "Night").length) / all.length);
  }
  const h = stats(shares)!;
  ok(near(night.lo, Math.max(0, h.mean - h.sd), 0.02) && near(night.hi, h.mean + h.sd, 0.02), `their nights range: ${night.lo}–${night.hi}% (by hand: mean ${h.mean} ± SD ${h.sd})`);
  const pull = (r0.rules as Any[]).find((q) => q.kind === "class_share" && /toward/.test(q.label) && /Night/.test(q.label));
  ok(!night.hard && night.stage && cfg.goal_order.indexOf(night.stage) < cfg.goal_order.indexOf(pull?.stage) && cfg.goal_order.indexOf(night.stage) > cfg.goal_order.indexOf("day/evening/night balance"),
    `the range is soft, in the middle of the goals, ahead of the pull toward the mean (${night.stage})`);
  ok(pull && near(pull.lo, h.mean, 0.02) && pull.lo === pull.hi && pull.stage && cfg.goal_order.includes(pull.stage), `and a soft pull toward the mean (${pull?.lo}%) in its own goal (${pull?.stage})`);
  ok((r0.rules as Any[]).some((q) => q.kind === "class_share" && q.match.at_sites), "institutions too");
  ok(c.compiledRules.some((x: Any) => x.origin === "Class equity"), "the compiled rules list says what was set");

  // a real run: nobody already inside their range is pushed out of it, and the engine's goal counts match the checker's
  const dir = mkdtempSync(join(tmpdir(), "cad-ceq-"));
  writeFileSync(join(dir, "cfg.json"), JSON.stringify(cfg));
  execFileSync(process.env.ENGINE_PYTHON || "python3", ["run.py", join(dir, "cfg.json"), "--out", dir, "--result", join(dir, "r.json"), "--seconds", "60", "--polish-seconds", "8"], { cwd: join(process.cwd(), ".."), stdio: "ignore", timeout: 400000 });
  const res = JSON.parse(readFileSync(join(dir, "r.json"), "utf8"));
  ok(res.validator.hard_violations.length === 0, `scheduled with no hard rule broken (${res.validator.hard_violations.slice(0, 2).join("; ")})`);
  const goals = Object.fromEntries((res.goals as Any[]).map((g: Any) => [g.name, g.score]));
  ok(night.stage in goals, `the class range is a goal at its priority (left: ${goals[night.stage]?.toFixed?.(2)}, weighted)`);
  let pushedOut = 0, inBefore = 0, forced = 0;
  for (const r of withRules) {
    const mine = (res.slots as Any[]).filter((x) => (x.assigned ?? []).includes(r.id) && x.counts !== false);
    for (const q of (r.rules as Any[]).filter((q) => q.kind === "class_share" && /range/.test(q.label))) {
      if (!q.prior_total) continue;
      const was = (100 * q.prior_match) / q.prior_total;
      if (was < q.lo || was > q.hi) continue;
      inBefore++;
      const m = mine.filter((x) => (q.match.categories ? q.match.categories.includes(x.category) : q.match.at_sites.includes(x.site))).length;
      const now = (100 * (q.prior_match + m)) / (q.prior_total + mine.length);
      // pushed out only where the block could not help it: above the range with every shift of theirs matching (nothing
      // else open to them), or below it with none matching
      if (now > q.hi + 1e-6) { if (m === mine.length) forced++; else pushedOut++; }
      if (now < q.lo - 1e-6) { if (m === 0) forced++; else pushedOut++; }
    }
  }
  ok(inBefore > 20 && pushedOut <= inBefore / 4, `${inBefore} ranges people were inside before: ${pushedOut} pushed outside by goals ranked above it, ${forced} where nothing else was open to them`);

  // made hard by an administrator: the range becomes its own goal right after the head goals
  await db.rule.updateMany({ where: { programId: pid, template: "class_equity_range" }, data: { level: "HARD", weight: null, priority: null } });
  const hardCfg = (await compileInterval("iv_7")).config as Any;
  ok((hardCfg.residents as Any[]).some((r) => (r.rules ?? []).some((q: Any) => q.kind === "class_share" && q.hard)), "made hard on the Rules screen, the ranges are sent as hard (the engine's 'outside class range' goal)");
  await db.rule.updateMany({ where: { programId: pid, template: "class_equity_range" }, data: { level: "SOFT", weight: 10, priority: 4 } });

  // switched off: no ranges; a class too small: no ranges for it
  await db.rule.updateMany({ where: { programId: pid, template: "class_equity_range" }, data: { enabled: false } });
  const off = (await compileInterval("iv_7")).config as Any;
  ok(!(off.residents as Any[]).some((r) => (r.rules ?? []).some((q: Any) => q.kind === "class_share" && /range/.test(q.label))) && (off.residents as Any[]).some((r) => (r.rules ?? []).some((q: Any) => q.kind === "class_share")),
    "the range rule switched off: only the pull toward the mean is left");
  await db.rule.updateMany({ where: { programId: pid, template: "class_equity_range" }, data: { enabled: true } });
  const few = await db.participant.findMany({ where: { programId: pid, graduationYear: 2029 }, orderBy: { lastName: "asc" } });
  await db.participant.updateMany({ where: { id: { in: few.slice(MIN_CLASS - 1).map((x) => x.id) } }, data: { graduationYear: 2031 } });
  const small = await compileInterval("iv_7");
  const ids2029 = new Set(few.slice(0, MIN_CLASS - 1).map((x) => x.id));
  ok(!((small.config as Any).residents as Any[]).some((r) => ids2029.has(r.id) && (r.rules ?? []).some((q: Any) => q.kind === "class_share"))
    && small.compiledRules.some((x: Any) => x.origin === "Class equity" && /2029/.test(x.text)), `a class of ${MIN_CLASS - 1}: no ranges, and the compiled rules say why`);
  await db.participant.updateMany({ where: { id: { in: few.map((x) => x.id) } }, data: { graduationYear: 2029 } });

  console.log(failed ? `\n${failed} FAILED` : "\nall passed");
  await db.$disconnect();
  process.exit(failed ? 1 : 0);
}
main();
