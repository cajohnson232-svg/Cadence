// Roles counted in hours (14 Dec 2026), from the role to the engine: the compile step sends hours instead of shift
// counts (adjustments in hours), and the engine keeps everyone within their hours.
//   npm run db:reset && npx tsx tests/hours-check.ts
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "../src/lib/db";
import { compileInterval } from "../src/lib/compile";

let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  const iv = await db.interval.findFirstOrThrow({ where: { status: "DRAFT" }, orderBy: { startDate: "asc" } });
  const before = await compileInterval(iv.id);
  const counts = (before.config as Any).residents.map((r: Any) => r.shifts_max);
  // the role most people in this interval have, counted in hours: about what its shifts come to
  const ids = (before.config as Any).residents.map((r: Any) => r.id);
  const roles = await db.assignment.groupBy({ by: ["roleId"], where: { participantId: { in: ids }, intervalId: iv.id }, _count: true, orderBy: { _count: { roleId: "desc" } } });
  const role = await db.role.update({ where: { id: roles[0].roleId }, data: { contractUnit: "HOURS", defaultMinHours: 120, defaultMaxHours: 170 } });
  const people = (await db.assignment.findMany({ where: { participantId: { in: ids }, intervalId: iv.id, roleId: role.id } })).map((a) => a.participantId);
  await db.shiftAdjustment.create({ data: { programId: iv.programId, participantId: people[0], intervalId: iv.id, delta: -20, unit: "HOURS", reason: "Chief duties" } });
  const c = await compileInterval(iv.id);
  const res = (c.config as Any).residents as Any[];
  const mine = res.filter((r) => people.includes(r.id));
  ok(mine.length > 0 && mine.every((r) => r.hours_max != null && r.shifts_min == null), `${role.name} (${mine.length} people) is sent as hours, not shifts`);
  const first = mine.find((r) => r.id === people[0]);
  const partial = (c.warnings as string[]).some((w) => w.includes("pro-rated"));
  ok(partial || (first.hours_min === 100 && first.hours_max === 150), `an adjustment of -20 is in hours: ${first.hours_min}-${first.hours_max} (role 120-170)`);
  ok(res.filter((r) => !people.includes(r.id)).every((r) => r.shifts_max != null && r.hours_max == null), "other roles stay in shifts");
  ok(c.compiledRules.some((x: Any) => x.template === "shift_count" && /hours at/.test(x.text)), "the compiled list says hours");
  void counts;

  const dir = mkdtempSync(join(tmpdir(), "cad-h-"));
  writeFileSync(join(dir, "cfg.json"), JSON.stringify(c.config));
  execFileSync("python3", ["run.py", join(dir, "cfg.json"), "--out", dir, "--result", join(dir, "r.json"), "--seconds", "40", "--polish-seconds", "8"], { cwd: join(process.cwd(), ".."), stdio: "ignore", timeout: 300000 });
  const r = JSON.parse(readFileSync(join(dir, "r.json"), "utf8"));
  ok(r.validator.hard_violations.length === 0, `scheduled with no hard rule broken (${r.validator.hard_violations.length})`);
  const over = (r.residents as Any[]).filter((x) => people.includes(x.id) && x.hours > mine.find((m) => m.id === x.id).hours_max + 1e-9);
  ok(!over.length, `nobody counted in hours goes over their hours (${(r.residents as Any[]).filter((x) => people.includes(x.id)).map((x) => `${x.hours}/${x.hours_max}`).slice(0, 6).join(", ")})`);
}
main().then(async () => { await db.$disconnect(); console.log(failed ? `\n${failed} FAILED` : "\nall checks passed"); process.exit(failed ? 1 : 0); })
  .catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
