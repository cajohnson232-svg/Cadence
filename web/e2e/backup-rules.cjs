// Backup rules added 10 Dec 2026, on a backup shift's page: Cade's own words read by the built-in reader into "not
// the day before a Day shift", "not the day after a Swing or Night shift", "not where being called in would make too
// many days in a row" and "not back to back"; the fields can also be set by hand; saved, shown, and given to the engine.
//   npm run db:reset && node e2e/backup-rules.cjs
require("dotenv/config");
const { chromium } = require("playwright");
const { Client } = require("pg");
const { signIn } = require("./sign-in.cjs");
const BASE = process.env.BASE || "http://localhost:3000";

let passed = 0, failed = 0;
const ok = (cond, what) => { if (cond) { passed++; console.log("ok  ", what); } else { failed++; console.log("FAIL", what); } };
const CADE = "Rules: One resident must be assigned to a “backup shift”. This must be a PGY-2 or PGY-3. It does not count towards their total contractually obligated hours/shift totals. Backup cannot be scheduled the day before someone works a day shift. This is because if they get called in for the night shift, they would have 0 hours off before their day shift. Backup cannot be scheduled the day after someone works a swing shift OR a night shift. This is because, if they get called in for a day shift, they would have 6 hour break from an 8 hour swing shift (would need at least 8 hour break) or a 0 hour break from a night shift. Backup cannot be scheduled before or after someone is scheduled for 6 calendar days. This is because, if they got called in for backup, that would be a seventh calendar day. Additionally, you can't work backup two days in a row. This is because if you got called in for backup for the night shift on the first day, and the day shift on the second day, this would create a 0 hour turnaround.";

(async () => {
  const sql = new Client({ connectionString: process.env.DATABASE_URL });
  await sql.connect();
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1300, height: 1000 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await signIn(p, BASE, "Pat Coordinator");
  const saved = () => p.waitForFunction(() => /saved/i.test(document.querySelector('[data-testid="backup-rules"] [role="alert"]')?.textContent ?? ""), null, { timeout: 20000 });

  await p.goto(BASE + "/shifts/s_bk");
  const bk = p.getByTestId("backup-rules");
  await bk.getByLabel("The rules, in your own words").fill(CADE);
  await bk.getByRole("button", { name: "Turn into rules" }).click();
  await p.waitForSelector('[data-testid="backup-reading"]', { timeout: 60000 });
  const reading = await p.getByTestId("backup-reading").innerText();
  ok(!/Not understood|did not recognise/.test(reading), "every sentence is read; the reasons are not mistaken for rules");
  ok(/Not the day before a day shift/.test(reading) && /Not the day after a swing or night shift/.test(reading) && /days in a row/.test(reading) && /back-to-back/.test(reading), `the reading lists the four rules (${reading.replace(/\n/g, " | ")})`);
  ok(await bk.getByLabel("Not the day before a Day shift").isChecked() && !(await bk.getByLabel("Not the day before a night shift", { exact: true }).isChecked()), "Day is ticked under 'Not the day before'");
  ok(await bk.getByLabel("Not the day after a Swing shift").isChecked() && await bk.getByLabel("Not the day after a night shift", { exact: true }).isChecked() && !(await bk.getByLabel("Not the day after a Evening shift").isChecked()), "Swing, and the night switch, are ticked for the day after");
  ok(!(await p.getByTestId("backup-not_after_categories").getByText("Night").count()), "nights are not offered twice (they have their own switches)");
  ok(await bk.getByLabel("Not where being called in would make too many days in a row").isChecked(), "the days-in-a-row box is ticked");
  ok((await bk.getByLabel("Days between one person's backups").inputValue()) === "1", "not back to back: 1 day between");
  const roles = p.getByTestId("backup-roles");
  ok(await roles.getByLabel("PGY-2").isChecked() && await roles.getByLabel("PGY-3").isChecked() && !(await roles.getByLabel("PGY-1").isChecked()), "PGY-2 and PGY-3 can take it");
  ok(!(await bk.getByLabel(/Counts as a worked shift/).isChecked()), "on call only: not counted toward shifts or hours");
  await bk.getByRole("button", { name: "Save backup rules" }).click();
  await saved();

  await p.goto(BASE + "/shifts/s_bk");
  const summary = await p.getByTestId("backup-summary").innerText();
  ok(/not the day after a night shift; not the day before a Day shift; not the day after a Swing shift; not where being called in would make too many days in a row/.test(summary) && /at least 1 day between/.test(summary), `after reloading, it reads back (${summary})`);
  const stored = (await sql.query(`SELECT "backupRules" r FROM "Shift" WHERE id='s_bk'`)).rows[0].r;
  ok(JSON.stringify(stored.not_before_categories) === '["cat_day"]' && JSON.stringify(stored.not_after_categories) === '["cat_swing"]' && stored.not_after_night === true && stored.within_days_in_a_row === true && stored.min_days_between === 1,
    "stored by shift-category id, so renaming a category keeps the rule");

  // by hand: untick Swing, tick Evening
  await bk.getByLabel("Not the day after a Swing shift").uncheck();
  await bk.getByLabel("Not the day after a Evening shift").check();
  await bk.getByRole("button", { name: "Save backup rules" }).click();
  await saved();
  await p.goto(BASE + "/shifts/s_bk");
  ok(/not the day after a Evening shift/.test(await p.getByTestId("backup-summary").innerText()), "the boxes can be set by hand too");

  // the compiled rules (what the engine is given) say it
  await p.goto(BASE + "/intervals/iv_7?tab=rules");
  const compiled = await p.getByTestId("compiled-rules").innerText();
  ok(/not the day after a night shift; not the day before a Day shift; not the day after a Evening shift; not where being called in would make too many days in a row/.test(compiled), "the interval's compiled rules carry them to the engine");

  ok(!errors.length, `no browser errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  console.log(`\n${passed} passed, ${failed} failed`);
  await b.close(); await sql.end();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
