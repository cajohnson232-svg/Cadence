// People in more than one group (12 Dec 2026): the Generate panel asks whether to account for shifts the people in
// this interval already have in another group's published schedule; the choice is required; the review page says
// what was decided. Run against a freshly reset database (one quick engine run, about 1-2 minutes):
//   npm run db:reset && node e2e/other-groups.cjs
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
  const q = (t, a = []) => sql.query(t, a);
  const iv = (await q(`SELECT i.id, i."startDate"::text AS s, p."systemId", p.timezone FROM "Interval" i JOIN "Program" p ON p.id = i."programId" WHERE i.id = 'iv_7'`)).rows[0];
  const me = (await q(`SELECT pt.id, pt.email, pt."firstName", pt."lastName" FROM "Participant" pt JOIN "Assignment" a ON a."participantId" = pt.id JOIN "Interval" i ON i.id = 'iv_7' WHERE pt."programId" = i."programId" AND a."startDate" <= i."endDate" AND a."endDate" >= i."startDate" ORDER BY pt."lastName" LIMIT 1`)).rows[0];

  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await signIn(p, BASE, "Pat Coordinator");
  await p.goto(BASE + "/intervals/iv_7?tab=schedule", { waitUntil: "networkidle" });
  ok(await p.getByTestId("generate-card").isVisible() && !(await p.getByTestId("other-groups").count()), "nobody is in another group: no question");

  // Group A in the same system, the same person (same email), a published schedule with two of their shifts in this interval
  await q(`INSERT INTO "Program" (id, "systemId", name, "shortCode", timezone) VALUES ('pg_a', $1, 'Group A', 'GRPA_E2E', $2)`, [iv.systemId, iv.timezone]);
  await q(`INSERT INTO "Institution" (id, "programId", name, "shortCode", timezone) VALUES ('in_a', 'pg_a', 'A Hospital', 'AH', $1)`, [iv.timezone]);
  await q(`INSERT INTO "ShiftCategory" (id, "programId", name, "sortOrder") VALUES ('ct_a', 'pg_a', 'Day', 0)`);
  await q(`INSERT INTO "Role" (id, "programId", name, level) VALUES ('ro_a', 'pg_a', 'PGY-1', 1)`);
  await q(`INSERT INTO "Participant" (id, "programId", "firstName", "lastName", email, "roleId", "calendarToken") VALUES ('pt_a', 'pg_a', $1, $2, $3, 'ro_a', 'cal_pt_a_e2e')`, [me.firstName, me.lastName, me.email]);
  await q(`INSERT INTO "Interval" (id, "programId", name, "startDate", "endDate") SELECT 'iv_a', 'pg_a', 'A block', "startDate", "endDate" FROM "Interval" WHERE id = 'iv_7'`);
  await q(`INSERT INTO "Schedule" (id, "intervalId", source, status, "runStatus", label, "publishedAt") VALUES ('sc_a', 'iv_a', 'SOLVER', 'PUBLISHED', 'DONE', 'Run 1', now())`);
  for (const [k, d] of [["1", 3], ["2", 4]])
    await q(`INSERT INTO "ScheduledShift" (id, "scheduleId", "participantId", "institutionId", "categoryId", name, "dutyDate", "startsAt", "endsAt")
             VALUES ($1, 'sc_a', 'pt_a', 'in_a', 'ct_a', 'A Day', $2::date + $3::int, ($2::date + $3::int) + time '07:00', ($2::date + $3::int) + time '17:00')`, ["ss_a" + k, iv.s, d]);

  await p.reload({ waitUntil: "networkidle" });
  const box = p.getByTestId("other-groups");
  ok(await box.isVisible(), "the Generate panel asks about the other group");
  const text = await box.innerText();
  ok(new RegExp(`${me.firstName} ${me.lastName} \\(2 shifts\\)`).test(text) && /Should this schedule account for those shifts\?/.test(text), `it names the person, the group and the shifts ("${text.split("\n")[0]}")`);
  ok(await p.getByTestId("others-include").getAttribute("required") !== null, "a choice is required before generating");
  await p.getByTestId("generate-card").getByRole("button", { name: "Generate schedule" }).click();
  await p.waitForTimeout(500);
  ok(/tab=schedule/.test(p.url()) && !(await p.getByTestId("run-card").count()), "Generate without a choice does not start a run");

  await p.getByTestId("others-include").check();
  await p.getByTestId("generate-card").locator('select[name="budget"]').selectOption("quick");
  await p.getByTestId("generate-card").getByRole("button", { name: "Generate schedule" }).click();
  await p.waitForURL(/\/schedules\/[^/?]+$/, { timeout: 200000 });
  await p.waitForLoadState("networkidle");
  const note = await p.getByTestId("other-groups-used").innerText().catch(() => "");
  ok(/Made around 2 shifts these people already had in Group A \(1 person\)/.test(note), `the review page says they were accounted for ("${note.slice(0, 90)}…")`);
  const sid = p.url().split("/").pop();
  const clash = (await q(`SELECT count(*)::int AS n FROM "ScheduledShift" WHERE "scheduleId" = $1 AND "participantId" = $2 AND "dutyDate" IN ($3::date + 3, $3::date + 4)`, [sid, me.id, iv.s])).rows[0].n;
  ok(clash === 0, `${me.firstName} has no shift here on Group A's two days`);
  const audit = (await q(`SELECT changes FROM "AuditLog" WHERE "entityId" = $1 AND action = 'generate'`, [sid])).rows[0];
  ok(audit && audit.changes.otherGroups === "accounted for", "the audit log records the choice");

  ok(!errors.length, `no browser errors ${errors.slice(0, 2).join(" | ")}`);
  await b.close(); await sql.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
