// Load a filled-in onboarding workbook into an empty group (21 Dec 2026): read it, check the preview, load it, and see
// the institutions, shift types, roles, shifts, who works which shift, intervals, people, assignments, time off and rules
// in the group; loading it again changes nothing. Run against a freshly reset database:
//   npm run db:reset && node e2e/onboarding.cjs        (needs python3 with openpyxl, to fill the workbook)
require("dotenv/config");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");
const { Client } = require("pg");
const { signIn } = require("./sign-in.cjs");
const BASE = process.env.BASE || "http://localhost:3000";
const FILE = "/tmp/onboarding-filled.xlsx";

let passed = 0, failed = 0;
const ok = (cond, what) => { if (cond) { passed++; console.log("ok  ", what); } else { failed++; console.log("FAIL", what); } };

(async () => {
  execFileSync("python3", ["e2e/fixtures/make-onboarding.py", FILE], { stdio: "ignore" });
  const sql = new Client({ connectionString: process.env.DATABASE_URL });
  await sql.connect();
  const one = async (q, a = []) => (await sql.query(q, a)).rows[0];
  const n = async (q, a = []) => Number((await one(q, a)).n);
  // an empty group in the demo system, which Pat administers
  await sql.query(`INSERT INTO "Program" (id, "systemId", name, "shortCode", timezone) VALUES ('prog_fresh', 'sys_prog_demo', 'Riverbend EM Residents', 'RIVER', 'America/New_York') ON CONFLICT DO NOTHING`);
  await sql.query(`INSERT INTO "Membership" (id, "programId", "userId", access) SELECT 'm_pat_fresh', 'prog_fresh', id, 'ADMIN' FROM "User" WHERE email = 'coordinator@example.org' ON CONFLICT DO NOTHING`);

  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 950 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await signIn(p, BASE, "Pat Coordinator");

  await p.goto(BASE + "/g/river/settings", { waitUntil: "networkidle" });
  ok(await p.getByTestId("onboarding-card").isVisible(), "Settings offers the onboarding workbook");
  const dl = await p.request.get(BASE + "/cadence-onboarding-workbook.xlsx");
  ok(dl.ok() && (await dl.body()).length > 20000, "the blank workbook can be downloaded");
  await p.getByRole("link", { name: "Load a filled-in workbook" }).click();
  await p.waitForURL(/\/g\/river\/import\/onboarding/);

  // read: a preview, nothing saved
  await p.locator("#onboarding-file").setInputFiles(FILE);
  await p.getByRole("button", { name: "Read the workbook" }).click();
  await p.getByTestId("onboarding-preview").waitFor({ timeout: 20000 });
  const sum = await p.getByTestId("onboarding-summary").innerText();
  ok(/2 institutions, 4 shift types, 4 roles, 5 shifts/.test(sum) && /8 participants/.test(sum) && /3 rules in plain words/.test(sum), `the preview counts what the workbook holds ("${sum.slice(0, 160)}")`);
  ok(/Participants, row 14/.test(await p.getByTestId("onboarding-problems").innerText()), "a row that cannot be read is named, with its tab and row");
  ok((await n(`SELECT count(*) n FROM "Institution" WHERE "programId" = 'prog_fresh'`)) === 0, "reading saves nothing");

  // load
  await p.getByRole("button", { name: "Load into Riverbend EM Residents" }).click();
  await p.waitForURL(/settings\?notice=/, { timeout: 60000 });
  await p.waitForURL(/\/g\/river\/settings/, { timeout: 5000 }).catch(() => {});
  const notice = decodeURIComponent(p.url());
  ok(/Onboarding workbook loaded: 2 institutions, 4 shift types, 4 roles, 5 shifts/.test(notice) && /\/g\/river\/settings/.test(p.url()), `it loads, and says what it made ("${notice.replace(/^.*notice=/, "").slice(0, 300)}")`);

  const prog = await one(`SELECT timezone, "requestsRequireApproval" r FROM "Program" WHERE id = 'prog_fresh'`);
  ok(prog.timezone === "America/Chicago" && prog.r === false, "the group's time zone and request approval come from the Program tab");
  ok((await n(`SELECT count(*) n FROM "Institution" WHERE "programId" = 'prog_fresh'`)) === 2
    && (await n(`SELECT count(*) n FROM "Area" a JOIN "Institution" i ON i.id = a."institutionId" WHERE i."programId" = 'prog_fresh'`)) === 3, "two institutions, with their areas");
  const cats = (await sql.query(`SELECT name, "sortOrder" o, "isNight" night, "balanceGroup" g FROM "ShiftCategory" WHERE "programId" = 'prog_fresh' ORDER BY "sortOrder", name`)).rows;
  ok(cats.map((c) => `${c.name}${c.o}${c.night ? "N" : ""}`).join(" ") === "Day0 Evening1 Mid1 Night2N" && cats.find((c) => c.name === "Mid").g === "Evening", "four shift types, with their order, the night and the balance group");
  const roles = (await sql.query(`SELECT name, "contractUnit" u, "defaultMinShifts" ms, "defaultMaxShifts" xs, "defaultMinHours" mh, "defaultMaxHours" xh, periodic FROM "Role" WHERE "programId" = 'prog_fresh' ORDER BY level, name`)).rows;
  ok(roles.length === 5 && roles.some((r) => r.periodic), "four roles, and the Periodic Participant role Cadence makes itself");
  ok(roles.find((r) => r.name === "PGY-3 ED").u === "HOURS" && roles.find((r) => r.name === "PGY-3 ED").mh === 140 && roles.find((r) => r.name === "PGY-1 ED").xs === 18, "counted in shifts or hours, with their numbers");
  const split = (await sql.query(`SELECT i."shortCode" c, ri."sharePercent" s FROM "RoleInstitution" ri JOIN "Role" r ON r.id = ri."roleId" JOIN "Institution" i ON i.id = ri."institutionId" WHERE r.name = 'PGY-2 ED' AND r."programId" = 'prog_fresh' ORDER BY i."shortCode"`)).rows;
  ok(split.map((x) => `${x.c}${x.s}`).join(" ") === "LCH25 RBG75", "a role split 75/25 between institutions");
  const mid = await one(`SELECT s."startMinute" st, s."durationMinutes" d, s."daysOfWeek" w, a.name area FROM "Shift" s LEFT JOIN "Area" a ON a.id = s."areaId" WHERE s.name = 'LCH Mid' AND s."programId" = 'prog_fresh'`);
  ok(mid.st === 780 && mid.d === 600 && mid.w.join("") === "01234" && mid.area === "Peds", "a shift's start, length, days and area");
  const conf = await one(`SELECT "countsTowardTotal" c, "anyInstitution" a, "minParticipants" lo, "maxParticipants" hi, "daysOfWeek" w FROM "Shift" WHERE name = 'Conference' AND "programId" = 'prog_fresh'`);
  ok(conf.c === false && conf.a === true && conf.lo === 0 && conf.hi === 30 && conf.w.join("") === "2", "and its checkboxes and numbers (a Wednesday conference for everyone, not counted)");
  const grid = (await sql.query(`SELECT s.name sh, r.name ro, sr.eligible e, sr."requiredCount" c FROM "ShiftRole" sr JOIN "Shift" s ON s.id = sr."shiftId" JOIN "Role" r ON r.id = sr."roleId" WHERE s."programId" = 'prog_fresh'`)).rows;
  ok(grid.some((g) => g.sh === "LCH Mid" && g.ro === "PGY-1 ED" && !g.e) && grid.some((g) => g.sh === "RBG Night" && g.ro === "PGY-3 ED" && g.e && g.c === 1)
    && grid.filter((g) => g.ro === "Off service" && !g.e).length === 5, "who works which shift: N, a required number, and the off-service role on none");
  ok((await n(`SELECT count(*) n FROM "Interval" WHERE "programId" = 'prog_fresh'`)) === 2, "two intervals");
  ok((await n(`SELECT count(*) n FROM "Participant" WHERE "programId" = 'prog_fresh'`)) === 8, "eight participants (the unreadable row left out)");
  const ava = (await sql.query(`SELECT i.name iv, r.name ro FROM "Assignment" a JOIN "Interval" i ON i.id = a."intervalId" JOIN "Role" r ON r.id = a."roleId" JOIN "Participant" p ON p.id = a."participantId" WHERE p.email = 'ava.stone@riverbend.org' ORDER BY i."startDate"`)).rows;
  ok(ava.map((x) => `${x.iv}:${x.ro}`).join(" ") === "Block 1:PGY-1 ED Block 2:Off service", "roles per interval: the first from the Participants tab, the next from Interval Assignments");
  const dev = (await sql.query(`SELECT i."shortCode" c FROM "AssignmentInstitution" ai JOIN "Assignment" a ON a.id = ai."assignmentId" JOIN "Participant" p ON p.id = a."participantId" JOIN "Institution" i ON i.id = ai."institutionId" WHERE p.email = 'dev.patel@riverbend.org'`)).rows;
  ok(dev.map((x) => x.c).join() === "RBG", "an assignment's own institution from Interval Assignments");
  const hana = await one(`SELECT p.periodic, (SELECT count(*) FROM "PeriodicAvailability" a WHERE a."participantId" = p.id) n, (SELECT a.weekdays FROM "PeriodicAvailability" a WHERE a."participantId" = p.id LIMIT 1) w,
    (SELECT count(*) FROM "Assignment" s JOIN "Role" r ON r.id = s."roleId" WHERE s."participantId" = p.id AND r.periodic) asg FROM "Participant" p WHERE p.email = 'hana.cole@riverbend.org'`);
  ok(hana.periodic && Number(hana.n) === 1 && hana.w.join() === "5,6" && Number(hana.asg) === 2, "a periodic participant, available Saturdays and Sundays, in both intervals as Periodic Participant");
  ok((await n(`SELECT count(*) n FROM "TimeOff" t JOIN "Participant" p ON p.id = t."participantId" WHERE p.email = 'ben.ortiz@riverbend.org' AND t.kind = 'VACATION' AND t."startDate" = '2027-07-12'`)) === 1, "vacation from the Time Off tab");
  const hours = await one(`SELECT params, status FROM "Rule" WHERE "programId" = 'prog_fresh' AND template = 'max_hours_rolling_week' AND scope = 'PROGRAM'`);
  ok(hours && hours.params.hours === 64 && hours.status === "PUBLISHED", "a standard rule changed (64 hours) and published");
  ok((await n(`SELECT count(*) n FROM "Rule" WHERE "programId" = 'prog_fresh' AND template = 'single_night_run'`)) === 0, "a standard rule marked Remove is not there");
  ok((await n(`SELECT count(*) n FROM "Rule" WHERE "programId" = 'prog_fresh' AND scope = 'PROGRAM' AND status = 'PUBLISHED' AND source = 'SYSTEM'`)) === 12, "the other standard rules are there and published");
  const drafts = (await sql.query(`SELECT r."originalText" t, r.status, r.scope, r.level, r."needsReview" nr, (SELECT string_agg(ro.name, ',') FROM "RuleTarget" x JOIN "Role" ro ON ro.id = x."roleId" WHERE x."ruleId" = r.id) who FROM "Rule" r WHERE r."programId" = 'prog_fresh' AND r."originalText" IS NOT NULL`)).rows;
  ok(drafts.length === 3 && drafts.every((d) => d.status === "DRAFT" && d.nr), "the three rules in plain words are drafts to review, none enforced");
  ok(drafts.some((d) => /4 nights/.test(d.t) && d.scope === "ROLE" && d.who === "PGY-3 ED" && d.level === "SOFT") && drafts.some((d) => /vacation/.test(d.t) && d.who === "PGY-1 ED"),
    "each for the role the workbook names, hard or soft as it says");

  // loading the same workbook again changes nothing
  const before = await one(`SELECT (SELECT count(*) FROM "Participant" WHERE "programId" = 'prog_fresh') p, (SELECT count(*) FROM "Shift" WHERE "programId" = 'prog_fresh') s,
    (SELECT count(*) FROM "Rule" WHERE "programId" = 'prog_fresh') r, (SELECT count(*) FROM "Assignment" WHERE "programId" = 'prog_fresh') a, (SELECT count(*) FROM "TimeOff" WHERE "programId" = 'prog_fresh') t`);
  await p.goto(BASE + "/g/river/import/onboarding", { waitUntil: "networkidle" });
  await p.locator("#onboarding-file").setInputFiles(FILE);
  await p.getByRole("button", { name: "Read the workbook" }).click();
  await p.getByTestId("onboarding-preview").waitFor({ timeout: 20000 });
  ok(/Already here, updated \(8\)/.test(await p.getByTestId("onboarding-preview").innerText()), "the preview says the people are already here");
  await p.getByRole("button", { name: "Load into Riverbend EM Residents" }).click();
  await p.waitForURL(/settings\?notice=/, { timeout: 60000 });
  const after = await one(`SELECT (SELECT count(*) FROM "Participant" WHERE "programId" = 'prog_fresh') p, (SELECT count(*) FROM "Shift" WHERE "programId" = 'prog_fresh') s,
    (SELECT count(*) FROM "Rule" WHERE "programId" = 'prog_fresh') r, (SELECT count(*) FROM "Assignment" WHERE "programId" = 'prog_fresh') a, (SELECT count(*) FROM "TimeOff" WHERE "programId" = 'prog_fresh') t`);
  ok(JSON.stringify(before) === JSON.stringify(after), `loading it again adds nothing (${JSON.stringify(after)})`);
  ok((await n(`SELECT count(*) n FROM "Participant" WHERE "programId" = 'prog_demo'`)) > 0 && (await n(`SELECT count(*) n FROM "Institution" WHERE "programId" = 'prog_demo' AND "shortCode" = 'RBG'`)) === 0, "nothing went into another group");

  ok(errors.length === 0, `no page errors (${errors.join("; ")})`);
  await b.close(); await sql.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
})();
