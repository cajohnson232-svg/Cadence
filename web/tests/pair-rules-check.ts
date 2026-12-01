// Rules about two people, end to end through the app: a published hard "never on shift at the same time" rule and a
// soft "only works when the other is on" rule are compiled, the schedule is generated with both solvers, and every
// stored shift is checked from scratch (clock times in the database, no app or engine code).
//
//   npm run db:reset && npx tsx tests/pair-rules-check.ts        (about 2 minutes)
import "dotenv/config";
import { db } from "../src/lib/db";
import { settleRun, startRun } from "../src/lib/engine";
import { compileInterval } from "../src/lib/compile";

const IV = "iv_7";
let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (id: string, seconds: number) => {
  for (let i = 0; i < seconds * 2; i++) { const st = await settleRun(id); if (st !== "RUNNING" && st !== "QUEUED") return st; await sleep(500); }
  return "TIMEOUT";
};

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  await db.schedule.deleteMany({ where: { intervalId: IV } });
  const iv = await db.interval.findUniqueOrThrow({ where: { id: IV } });
  // two pairs of people who work at the same institution in this interval, so the rules bite
  const asg = await db.assignment.findMany({ where: { intervalId: IV }, include: { institutions: true, participant: true }, orderBy: { participantId: "asc" } });
  const at = (x: (typeof asg)[number]) => x.institutions.map((i) => i.institutionId).sort().join(",");
  const groups = new Map<string, typeof asg>();
  for (const x of asg) groups.set(at(x), [...(groups.get(at(x)) ?? []), x]);
  const big = [...groups.values()].sort((a, b) => b.length - a.length)[0];
  const [A, B, C, D] = big.map((x) => x.participant);
  const nm = (p: { firstName: string; lastName: string }) => `${p.firstName} ${p.lastName}`;

  await db.rule.deleteMany({ where: { template: "work_with" } });
  const mk = (a: string, b: string, together: boolean, hard: boolean) => db.rule.create({ data: {
    programId: iv.programId, scope: "PARTICIPANT", template: "work_with", params: { participant_id: b, together }, level: hard ? "HARD" : "SOFT",
    weight: hard ? null : 5, priority: hard ? null : 3, status: "PUBLISHED", publishedAt: new Date(), targets: { create: [{ participantId: a }] } } });
  await mk(A.id, B.id, false, true);
  await mk(C.id, D.id, true, false);

  const c = await compileInterval(IV);
  const pairs = (c.config as { pairs?: { a: string; b: string; together: boolean; hard: boolean; stage?: string; label: string }[] }).pairs ?? [];
  ok(pairs.length === 2 && pairs.some((q) => q.a === A.id && q.b === B.id && !q.together && q.hard) && pairs.some((q) => q.a === C.id && q.b === D.id && q.together && !q.hard && q.stage),
    `both rules reach the engine as two-person rules (${pairs.map((q) => q.label).join(" | ")})`);
  ok(c.compiledRules.filter((e) => e.template === "work_with").every((e) => e.engine === "enforced"), "they are listed as enforced");
  ok((c.config.goal_order as string[]).some((g) => /Only works when/.test(g)), "the soft one has its own place in the goal order");

  for (const backend of ["highs", "cpsat"]) {
    process.env.ENGINE_BACKEND = backend;
    const r = await startRun(IV, null, { seconds: 30, polish: 10 });
    if (!r.ok) throw new Error(r.error);
    const st = await until(r.scheduleId, 240);
    ok(st === "DONE", `${backend}: a schedule is generated (${st})`);
    const rows = await db.scheduledShift.findMany({ where: { scheduleId: r.scheduleId, backup: false, participantId: { in: [A.id, B.id, C.id, D.id] } } });
    const of = (id: string) => rows.filter((x) => x.participantId === id);
    const ov = (x: (typeof rows)[number], y: (typeof rows)[number]) => x.startsAt < y.endsAt && y.startsAt < x.endsAt;
    const clash = of(A.id).flatMap((x) => of(B.id).filter((y) => ov(x, y)));
    ok(of(A.id).length > 0 && of(B.id).length > 0 && clash.length === 0,
      `${backend}: ${nm(A)} (${of(A.id).length} shifts) and ${nm(B)} (${of(B.id).length}) are never on at the same time`);
    const alone = of(C.id).filter((x) => !of(D.id).some((y) => ov(x, y))).length;
    const sch = await db.schedule.findUniqueOrThrow({ where: { id: r.scheduleId } });
    const rep = sch.report as { validator?: { hard_violations?: string[] } };
    ok((rep?.validator?.hard_violations ?? []).length === 0, `${backend}: the engine's checker finds nothing broken`);
    console.log(`     ${backend}: soft rule: ${nm(C)} works ${of(C.id).length} shifts, ${alone} of them without ${nm(D)} on`);
  }
  delete process.env.ENGINE_BACKEND;
  await db.rule.deleteMany({ where: { template: "work_with" } });
  console.log(failed ? `${failed} FAILED` : "ALL TWO-PERSON RULE CHECKS PASSED");
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
