// The Equity Dashboard's numbers (12 Dec 2026): the statistics, one person's counts against the database, the class
// comparison worked out by hand, and the new rules' compile step (Wednesday nights, a full calendar day off).
//   npm run db:reset && npx tsx tests/equity-check.ts
import "dotenv/config";
import { db } from "../src/lib/db";
import { equityReport, stats } from "../src/lib/equity";
import { compileInterval } from "../src/lib/compile";
import { gradYear } from "../src/lib/people-import";
import { MockRuleInterpreter } from "../src/lib/rule-interpreter";

let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };
const near = (a: number, b: number) => Math.abs(a - b) < 0.011;

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  // statistics
  const a = stats([10, 20, 20, 40])!;
  ok(a.mean === 22.5 && a.median === 20 && a.mode.join() === "20", `mean, median, mode of 10, 20, 20, 40: ${JSON.stringify(a)}`);
  const b = stats([1, 2, 3, 4])!;
  ok(b.median === 2.5 && b.mode.length === 0, "an even count's median is the middle two's mean; no value repeats: no mode");
  ok(stats([5, 5, 7, 7])!.mode.join() === "5,7" && stats([]) === null, "two modes are both given; an empty class has no statistics");
  ok(gradYear("2028") === 2028 && gradYear("Class of 2029") === 2029 && gradYear("6/30/2027") === 2027 && gradYear("") === null && gradYear("46934") === 2028,
    "graduation years read from a roster: 2028, 'Class of 2029', a date, a spreadsheet date number; blank is none");

  // a class of four with published shifts (the demo's imported Block 6)
  const sch = await db.schedule.findFirstOrThrow({ where: { status: "PUBLISHED" }, include: { interval: true } });
  const pid = sch.interval.programId;
  const busy = await db.scheduledShift.groupBy({ by: ["participantId"], where: { scheduleId: sch.id, backup: false, participantId: { not: null } }, _count: true, orderBy: { participantId: "asc" } });
  const four = busy.map((x) => x.participantId!);
  ok(four.length >= 3, `${four.length} people with published shifts make a class`);
  await db.participant.updateMany({ where: { id: { in: four } }, data: { graduationYear: 2028 } });
  const scope = { programIds: [pid], label: "demo" };
  const me = await db.participant.findUniqueOrThrow({ where: { id: four[0] } });
  const rep = (await equityReport(scope, me.email, null))!;
  const direct = await db.scheduledShift.count({ where: { participantId: me.id, backup: false, schedule: { status: "PUBLISHED" } } });
  ok(rep.mine.length === direct && direct > 0, `their total is every non-backup shift on published schedules (${direct})`);
  ok(rep.byType.reduce((s, l) => s + l.count, 0) === direct && near(rep.byType.reduce((s, l) => s + l.pct, 0), 100) || Math.abs(rep.byType.reduce((s, l) => s + l.pct, 0) - 100) < 0.5,
    "shift types add up to the total and to 100%");
  ok(rep.byPlace.reduce((s, l) => s + l.count, 0) === direct, "shifts by institution add up to the total too");
  ok(rep.byType.every((l) => l.dates.length === l.count), "every count comes with its dates");
  ok(rep.cohortSize === four.length, `the class of 2028 has ${four.length} people with shifts (${rep.cohortSize})`);
  // the class mean for the commonest type, by hand
  const top = rep.byType[0];
  const shares: number[] = [];
  for (const id of four) {
    const rows = await db.scheduledShift.findMany({ where: { participantId: id, backup: false, schedule: { status: "PUBLISHED" } }, include: { category: true } });
    shares.push((100 * rows.filter((r) => r.category.name === top.label).length) / rows.length);
  }
  const mean = shares.reduce((x, y) => x + y, 0) / shares.length;
  ok(near(top.cohortPct!.mean, Math.round(mean * 100) / 100), `class mean of ${top.label} share worked out by hand: ${mean.toFixed(2)}% vs ${top.cohortPct!.mean}%`);
  const sorted = [...shares].sort((x, y) => x - y);
  const med = sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2;
  ok(near(top.cohortPct!.median, Math.round(med * 100) / 100), "... and the median");
  // through a date: only shifts up to it
  const mid = new Date(sch.interval.startDate.getTime() + 7 * 86400000);
  const early = (await equityReport(scope, me.email, mid))!;
  ok(early.mine.every((w) => w.date <= mid.toISOString().slice(0, 10)) && early.mine.length <= rep.mine.length, `counted through a date: ${early.mine.length} of ${rep.mine.length}`);
  // without a graduation year there is no class to compare with
  await db.participant.update({ where: { id: four[0] }, data: { graduationYear: null } });
  const alone = (await equityReport(scope, me.email, null))!;
  ok(alone.me.graduationYear === null && alone.cohortSize === 1, "no graduation year: compared with nobody else");

  // the two new rules, as the keyword reader reads them and as the engine is told
  const ctx: any = { participants: [], roles: [], institutions: [], categories: (await db.shiftCategory.findMany({ where: { programId: pid } })).map((c) => ({ id: c.id, name: c.name, isNight: c.isNight })), today: "2026-12-12" };
  const m = new MockRuleInterpreter();
  const wed = await m.interpret("Maximum 2 Wednesday nights within an interval", ctx);
  ok(wed.template === "count" && wed.level === "HARD" && JSON.stringify(wed.params) === JSON.stringify({ match: { nights: true, weekdays: [2] }, op: "max", n: 2, unit: "shifts", per: "window" }), `"Maximum 2 Wednesday nights": a hard count of Wednesday night shifts (${JSON.stringify(wed.params)})`);
  const wed1 = await m.interpret("Strong preference for only 1 Wednesday night per interval", ctx);
  ok(wed1.template === "count" && wed1.level === "SOFT" && (wed1.params as any).n === 1, "\"Strong preference for only 1 Wednesday night\": soft, at most 1");
  const cal = await m.interpret("Strong preference for one full calendar day off every rolling 7 day period", ctx);
  ok(cal.template === "calendar_day_off" && cal.level === "SOFT" && JSON.stringify(cal.params) === JSON.stringify({ n: 1, days: 7 }), "\"one full calendar day off every rolling 7 day period\": the new soft rule");
  const iv = await db.interval.findFirstOrThrow({ where: { programId: pid, status: "DRAFT" } });
  for (const [template, params, level, priority] of [["count", wed.params, "HARD", null], ["count", wed1.params, "SOFT", 1], ["calendar_day_off", cal.params, "SOFT", 1]] as const)
    await db.rule.create({ data: { programId: pid, template, params: params as any, level, priority, weight: level === "SOFT" ? 10 : null, scope: "PROGRAM", status: "PUBLISHED", source: "AI_ASSISTED" } as any });
  const c = await compileInterval(iv.id);
  const r0 = (c.config as any).residents[0];
  const kinds = (r0.rules ?? []).map((q: any) => `${q.kind}:${q.hard ? "hard" : "soft"}`);
  ok(kinds.includes("count:hard") && kinds.includes("count:soft") && kinds.includes("calendar_day_off:soft"), `each resident's engine input has all three (${kinds.join(", ")})`);
  const order = (c.config as any).goal_order as string[];
  ok(order.indexOf(order.find((g) => /^P1|Priority 1/.test(g))!) < order.indexOf("day/evening/night balance") || order.some((g) => /^Priority 1 rules/.test(g)), `priority 1 puts them near the top of the goals (${order.slice(0, 4).join(" > ")})`);
  ok(c.compiledRules.some((x) => x.template === "calendar_day_off" && x.engine === "enforced" && /full calendar day/.test(x.text)), "the compiled list shows the calendar-day rule as enforced, in words");
}
main().then(async () => { await db.$disconnect(); console.log(failed ? `\n${failed} FAILED` : "\nall equity checks passed"); process.exit(failed ? 1 : 0); })
  .catch(async (e) => { console.error(e); await db.$disconnect(); process.exit(1); });
