// "Max days worked in a row" counting an academic day as a day worked (10 Dec 2026): the rule's wording, the engine
// input, and the warnings for a name that matches no academic day or a rule that is not for everyone.
//
//   npm run db:reset && npx tsx tests/academic-work-check.ts
import "dotenv/config";
import { db } from "../src/lib/db";
import { compileInterval } from "../src/lib/compile";
import { paramErrors, ruleText } from "../src/lib/rule-templates";

let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  const text = ruleText("max_days_in_a_row", { n: 6, count_academic: ["Conference"] }, {});
  ok(text === "No more than 6 days worked in a row (a day with a shift; a night counts on the day it belongs to; the previous interval's last week counts too). Conference counts as a day worked for everyone who attends, unless they worked a night shift the day before",
    `the rule reads back with the academic day (${text})`);
  ok(ruleText("max_days_in_a_row", { n: 6 }, {}).endsWith("last week counts too)"), "without it, the wording is as before");
  ok(paramErrors("max_days_in_a_row", { n: 6, count_academic: ["Conference"] }) === null, "the new setting is valid");
  ok(paramErrors("max_days_in_a_row", { n: 6, count_academic: [""] }) !== null, "an empty name is refused");

  const iv = (await db.interval.findFirstOrThrow({ where: { programId: "prog_demo", name: "Block 7" } })).id;
  const base = await compileInterval(iv);
  ok(!("academic_work" in base.config.rules), "by default no academic day counts");

  await db.rule.update({ where: { id: "sys12" }, data: { params: { n: 6, count_academic: ["wednesday CONFERENCE"] } } });
  let c = await compileInterval(iv);
  ok(JSON.stringify(c.config.rules.academic_work) === JSON.stringify(["Wednesday conference"]), "the engine is told which academic day counts (matched by name, any capitals)");
  ok(c.compiledRules.find((x) => x.id === "sys12")?.text.includes("CONFERENCE counts as a day worked"), "the compiled-rules list shows it");

  await db.rule.update({ where: { id: "sys12" }, data: { params: { n: 6, count_academic: ["Grand rounds"] } } });
  c = await compileInterval(iv);
  ok(!("academic_work" in c.config.rules) && c.warnings.some((w) => w.includes('no academic day is called "Grand rounds"')), "a name that matches no academic day is reported, not guessed");

  await db.rule.update({ where: { id: "sys12" }, data: { params: { n: 6 } } });
  const role = await db.role.findFirstOrThrow({ where: { programId: "prog_demo", name: "PGY-1" } });
  await db.rule.create({ data: { programId: "prog_demo", scope: "ROLE", template: "max_days_in_a_row", params: { n: 5, count_academic: ["Wednesday conference"] }, level: "HARD", status: "PUBLISHED",
    targets: { create: [{ roleId: role.id }] } } });
  c = await compileInterval(iv);
  ok(!("academic_work" in c.config.rules) && c.warnings.some((w) => w.includes("only on a hard rule for everyone")), "on a rule for fewer people it is reported and ignored");

  console.log(failed ? `\n${failed} FAILED` : "\nACADEMIC-WORK CHECKS PASSED");
  await db.$disconnect();
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
