// Publishing a schedule that breaks hard rules: the Publish button is always there; it opens a hard stop listing every
// broken rule; Cancel leaves it a draft; Publish anyway publishes it, asking no reason and logging nothing extra.
//   npm run db:reset && node e2e/publish-anyway.cjs
require("dotenv/config");
const { chromium } = require("playwright");
const { Client } = require("pg");
const { signIn } = require("./sign-in.cjs");
const BASE = process.env.BASE || "http://localhost:3000";

let passed = 0, failed = 0;
const ok = (cond, what) => { if (cond) { passed++; console.log("ok  ", what); } else { failed++; console.log("FAIL", what); } };

(async () => {
  const sql = new Client({ connectionString: process.env.DATABASE_URL });
  await sql.connect();
  // a hand-made draft of Block 6 whose rule check found two hard rules broken
  await sql.query(`
    INSERT INTO "Schedule" ("id","intervalId","source","status","label","report") VALUES ('sch_bad','iv_6','MANUAL','DRAFT','Run 1 (edited)',
      '{"validator":{"hard_violations":["Avery Adams: no 24h free of duty in the 7 days from Mon 12/07 (longest break 20h)","Blake Brooks: 7 days worked in a row, Mon 12/07 to Sun 12/13 (limit 6)"]}}');
    INSERT INTO "ScheduledShift" ("id","scheduleId","participantId","institutionId","categoryId","shiftId","name","dutyDate","startsAt","endsAt","backup")
      SELECT 'bad_' || id, 'sch_bad', "participantId", "institutionId", "categoryId", "shiftId", name, "dutyDate", "startsAt", "endsAt", backup FROM "ScheduledShift" WHERE "scheduleId" = 'sch_6';`);
  const audits = async () => Number((await sql.query(`SELECT count(*) n FROM "AuditLog"`)).rows[0].n);

  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1300, height: 1000 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await signIn(p, BASE, "Pat Coordinator");
  const page = BASE + "/intervals/iv_6/schedules/sch_bad";
  await p.goto(page);

  const N = Number((await p.getByTestId("rule-check").innerText()).match(/^(\d+) broken$/)?.[1] ?? 0);
  ok(N >= 2, `the page shows the hard rules broken (${N})`);
  ok(!(await p.getByTestId("publish-blocked").count()), "publishing is not blocked");
  ok(!(await p.locator("body").innerText()).includes("cannot be published"), "nothing says it cannot be published");
  const publish = p.getByTestId("publish-card").getByRole("button", { name: "Publish schedule" });
  ok(await publish.isVisible(), "the Publish button is there");

  await publish.click();
  const stop = p.getByTestId("hard-stop");
  await stop.waitFor();
  ok((await stop.getByRole("heading").innerText()) === `Hard stop: this schedule breaks ${N} hard rules`, "Publish opens a hard stop naming how many rules are broken");
  const list = await p.getByTestId("hard-stop-list").locator("li").allInnerTexts();
  ok(list.length === N && list.some((x) => x.startsWith("Avery Adams: no 24h free")) && list.some((x) => x.startsWith("Blake Brooks: 7 days worked")), "it lists every broken rule, not just the first few");
  ok(!(await stop.getByRole("textbox").count()), "no reason is asked for");

  await stop.getByRole("button", { name: "Cancel" }).click();
  await stop.waitFor({ state: "hidden" });
  ok((await sql.query(`SELECT status FROM "Schedule" WHERE id='sch_bad'`)).rows[0].status === "DRAFT", "Cancel leaves it a draft");

  // the server also refuses without Publish anyway (a form sent some other way)
  const refused = await p.evaluate(async () => {
    const f = document.querySelector('[data-testid="hard-stop"] form');
    const c = f.cloneNode(true); c.querySelector('input[name="anyway"]').remove(); c.style.display = "none";
    document.body.appendChild(c); c.requestSubmit(); return true;
  });
  await p.waitForURL(/error=/).catch(() => {});
  ok(refused && decodeURIComponent(p.url()).includes(`Not published: it breaks ${N} hard rules. Choose Publish anyway`), "without Publish anyway, the server refuses it, saying why");
  ok((await sql.query(`SELECT status FROM "Schedule" WHERE id='sch_bad'`)).rows[0].status === "DRAFT", "... and it stays a draft");

  const before = await audits();
  await p.goto(page);
  await p.getByTestId("publish-card").getByRole("button", { name: "Publish schedule" }).click();
  await Promise.all([p.waitForURL(/notice=/), p.getByTestId("hard-stop").getByRole("button", { name: "Publish anyway" }).click()]);
  ok(decodeURIComponent(p.url()).includes(`Block 6 is published, with ${N} hard rules broken.`), "Publish anyway publishes it, and says rules are broken");
  const st = (await sql.query(`SELECT id, status FROM "Schedule" WHERE "intervalId"='iv_6' ORDER BY id`)).rows;
  ok(st.find((x) => x.id === "sch_bad").status === "PUBLISHED" && st.find((x) => x.id === "sch_6").status === "SUPERSEDED", "it replaces the schedule that was published");
  const added = (await sql.query(`SELECT action, changes::text FROM "AuditLog" ORDER BY "createdAt" DESC LIMIT $1`, [await audits() - before])).rows;
  ok(added.length === 1 && added[0].action === "publish" && !/hard|violation|anyway/i.test(added[0].changes), `nothing extra is logged about the broken rules (${JSON.stringify(added)})`);
  ok((await p.getByTestId("schedule-status").innerText()) === "Published", "the page shows it published");

  ok(!errors.length, `no browser errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  console.log(`\n${passed} passed, ${failed} failed`);
  await b.close(); await sql.end();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
