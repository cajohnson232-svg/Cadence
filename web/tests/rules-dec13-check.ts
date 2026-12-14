// Rules asked for on 13 Dec 2026, from words to the engine: a Wednesday-night limit only for people with vacation in
// the interval; a whole weekend off per interval (soft); staffing an optional ("surplus") shift whenever possible (soft).
// The demo program, compiled and then scheduled by the engine.
//   npm run db:reset && npx tsx tests/rules-dec13-check.ts
import "dotenv/config";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { db } from "../src/lib/db";
import { compileInterval } from "../src/lib/compile";
import { MockRuleInterpreter } from "../src/lib/rule-interpreter";
import { interpreterContext } from "../src/lib/rules";

let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  const iv = await db.interval.findFirstOrThrow({ where: { status: "DRAFT" }, orderBy: { startDate: "asc" } });
  const pid = iv.programId;
  // an optional shift: the demo's Fast track gets one place above its minimum
  const fast = await db.shift.findFirstOrThrow({ where: { programId: pid, isBackup: false, name: { contains: "Fast" } } });
  await db.shift.update({ where: { id: fast.id }, data: { maxParticipants: fast.minParticipants + 1 } });
  const ctx = await interpreterContext(pid);
  const m = new MockRuleInterpreter();
  const vac = await m.interpret("If someone has assigned vacation during a block (different from other \"Required days off\"), then they can only work one wednesday night maximum that block, hard constraint.", ctx);
  ok(vac.template === "count" && vac.level === "HARD" && (vac.params as Any).n === 1 && (vac.params as Any).only_with_vacation === true && JSON.stringify((vac.params as Any).match.weekdays) === "[2]",
    `vacation sentence: a hard limit of 1 Wednesday night, only for people with vacation (${JSON.stringify(vac.params)})`);
  const wk = await m.interpret("At least one full calendar weekend (Saturday and Sunday) off per interval with no scheduled work time on the calendar day (soft constraint, high priority)", ctx);
  ok(wk.template === "calendar_weekend_off" && wk.level === "SOFT" && (wk.params as Any).n === 1, "weekend sentence: a whole weekend off per interval, soft");
  const fill = await m.interpret(`Try to staff ${fast.name} shifts as often as possible. Soft constraint, moderate priority; it is a surplus shift but staff it when you can.`, ctx);
  ok(fill.template === "fill_optional_places" && fill.level === "SOFT" && JSON.stringify((fill.params as Any).shift_ids) === JSON.stringify([fast.id]), `surplus sentence: fill ${fast.name}'s optional places when possible, soft`);

  for (const [p, prio, w] of [[vac, null, null], [wk, 1, 10], [fill, 5, 10]] as const)
    await db.rule.create({ data: { programId: pid, template: p.template, params: p.params as Any, level: p.level, priority: prio, weight: w, scope: "PROGRAM", status: "PUBLISHED", source: "AI_ASSISTED" } });

  // vacation: one person gets an approved vacation in this interval, another a required day off (which does not count)
  const vacIds = (await db.timeOff.findMany({ where: { programId: pid, kind: "VACATION" }, select: { participantId: true } })).map((t) => t.participantId);
  const people = await db.assignment.findMany({ where: { intervalId: iv.id, participantId: { notIn: vacIds } }, include: { participant: true }, take: 2, orderBy: { participantId: "asc" } });
  const d = new Date(iv.startDate.getTime() + 10 * 86400000);
  await db.timeOff.create({ data: { programId: pid, participantId: people[0].participantId, kind: "VACATION", status: "APPROVED", startDate: d, endDate: d } as Any });
  await db.timeOff.create({ data: { programId: pid, participantId: people[1].participantId, kind: "REQUIRED_OFF", status: "APPROVED", mandatory: true, intervalId: iv.id, startDate: d, endDate: d } as Any });
  const c = await compileInterval(iv.id);
  const cfg = c.config as Any;
  const rulesOf = (pid2: string) => (cfg.residents.find((r: Any) => r.id === pid2)?.rules ?? []) as Any[];
  const wed1 = (q: Any) => q.kind === "count" && q.n === 1 && q.hard && JSON.stringify(q.match.weekdays) === "[2]";
  ok(rulesOf(people[0].participantId).some(wed1), `${people[0].participant.firstName} (vacation this interval) gets the 1-Wednesday-night limit`);
  ok(!rulesOf(people[1].participantId).some(wed1), `${people[1].participant.firstName} (a required day off, no vacation) does not`);
  ok(cfg.residents.every((r: Any) => (r.rules ?? []).some((q: Any) => q.kind === "calendar_weekend_off" && !q.hard)), "everyone gets the whole-weekend goal");
  const st = cfg.wanted_places?.[0]?.stage;
  ok(cfg.wanted_places?.length === 1 && cfg.wanted_places[0].ref === fast.id && /^P5: Staff/.test(st), `the engine is told to fill ${fast.name} when possible, as its own goal (${st})`);
  ok(cfg.goal_order.indexOf(st) > cfg.goal_order.findIndex((g: string) => /^P1/.test(g)), "... after the priority 1 goals");
  ok(c.compiledRules.some((x: Any) => x.template === "count" && /for anyone with vacation during the interval/.test(x.text)), "the compiled list says the limit is for people with vacation");

  // the engine with all three
  const dir = mkdtempSync(join(tmpdir(), "cad-"));
  writeFileSync(join(dir, "cfg.json"), JSON.stringify(cfg));
  execFileSync("python3", ["run.py", join(dir, "cfg.json"), "--out", dir, "--result", join(dir, "r.json"), "--seconds", "45", "--polish-seconds", "8"], { cwd: join(process.cwd(), ".."), stdio: "ignore", timeout: 300000 });
  const r = JSON.parse(readFileSync(join(dir, "r.json"), "utf8"));
  ok(r.validator.hard_violations.length === 0, `scheduled with no hard rule broken (${r.validator.hard_violations.length})`);
  const g = (r.goals as Any[]).find((x) => x.name === st);
  ok(g && g.score <= g.start, `the fill goal is reported with the others, never made worse (${g?.start} -> ${g?.score} of its places empty)`);
}
main().then(async () => { await db.$disconnect(); console.log(failed ? `\n${failed} FAILED` : "\nall checks passed"); process.exit(failed ? 1 : 0); })
  .catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
