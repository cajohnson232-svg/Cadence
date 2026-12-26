// The Cadence Setup File on the company console, and the block schedule upload for a group (26 Dec 2026): a company
// administrator loads the Setup File into an empty group; that group's administrator then uploads a block schedule
// (each person's role in each interval, and vacations). Loading either again changes nothing. Run against a freshly
// reset database:
//   npm run db:reset && node e2e/uploads.cjs        (needs python3 with openpyxl, to fill the workbooks)
require("dotenv/config");
const { execFileSync } = require("node:child_process");
const { chromium } = require("playwright");
const { Client } = require("pg");
const { signIn } = require("./sign-in.cjs");
const BASE = process.env.BASE || "http://localhost:3000";
const DIR = "/tmp/cadence-uploads";

let passed = 0, failed = 0;
const ok = (cond, what) => { if (cond) { passed++; console.log("ok  ", what); } else { failed++; console.log("FAIL", what); } };

(async () => {
  execFileSync("python3", ["e2e/fixtures/make-setup-block.py", DIR], { stdio: "ignore" });
  const sql = new Client({ connectionString: process.env.DATABASE_URL });
  await sql.connect();
  const n = async (q, a = []) => Number((await sql.query(q, a)).rows[0].n);
  await sql.query(`INSERT INTO "User" (id, email, name, "passwordHash", "passwordSetAt", "companyAdmin")
    SELECT 'u_cade', 'cade@example.org', 'Cade Support', "passwordHash", now(), true FROM "User" WHERE id = 'u_admin' ON CONFLICT DO NOTHING`);
  await sql.query(`INSERT INTO "Program" (id, "systemId", name, "shortCode", timezone) VALUES ('prog_rsg', 'sys_prog_demo', 'Riverside Residents', 'RSGRES', 'America/Chicago') ON CONFLICT DO NOTHING`);
  await sql.query(`INSERT INTO "Membership" (id, "programId", "userId", access) SELECT 'm_pat_rsg', 'prog_rsg', id, 'ADMIN' FROM "User" WHERE email = 'coordinator@example.org' ON CONFLICT DO NOTHING`);

  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 950 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));

  // ── the Setup File, on the company console ──
  await signIn(p, BASE, "cade@example.org");
  await p.goto(BASE + "/company?setup=1", { waitUntil: "networkidle" });
  ok(await p.getByTestId("setup-card").isVisible(), "the company console has a Setup File section");
  const dl = await p.request.get(BASE + "/cadence-setup-file.xlsx");
  ok(dl.ok() && (await dl.body()).length > 5000, "the blank Setup File can be downloaded");
  await p.getByTestId("setup-group").selectOption({ label: "Demo EM Residency: Riverside Residents" });
  await p.getByTestId("setup-file").setInputFiles(`${DIR}/setup-filled.xlsx`);
  await p.getByRole("button", { name: "Read the workbook" }).click();
  await p.getByTestId("onboarding-preview").waitFor({ timeout: 20000 });
  const prev = await p.getByTestId("onboarding-preview").innerText();
  ok(/Riverside General/.test(prev) && /Peds Rotator/.test(prev) && /ana\.lopez|Ana Lopez/.test(prev), "the preview lists the institutions, roles and participants");
  ok(!(await p.getByTestId("onboarding-problems").count()), "nothing in the filled Setup File is unreadable");
  await p.getByTestId("setup-load").click();
  await p.waitForURL(/\/company\?notice=/, { timeout: 30000 });
  ok(await n(`SELECT count(*) n FROM "Institution" WHERE "programId"='prog_rsg'`) === 2, "two institutions made");
  ok(await n(`SELECT count(*) n FROM "Role" WHERE "programId"='prog_rsg' AND name IN ('Junior','Senior','Peds Rotator')`) === 3, "the three roles made (and the periodic participant's own role)");
  ok(await n(`SELECT count(*) n FROM "Shift" WHERE "programId"='prog_rsg'`) === 4, "four shifts made");
  ok(await n(`SELECT count(*) n FROM "ShiftCategory" WHERE "programId"='prog_rsg'`) === 3, "three shift categories made");
  ok(await n(`SELECT count(*) n FROM "Participant" WHERE "programId"='prog_rsg'`) === 4, "four participants made");
  ok(await n(`SELECT count(*) n FROM "Rule" WHERE "programId"='prog_rsg' AND status='DRAFT'`) >= 1, "the role's plain-words rule is a draft to review");
  const hours = await n(`SELECT count(*) n FROM "Role" WHERE "programId"='prog_rsg' AND name='Peds Rotator' AND "contractUnit"='HOURS'`);
  ok(hours === 1, "Peds Rotator counts hours");

  // ── the block schedule, from the group ──
  const p2 = await b.newPage({ viewport: { width: 1400, height: 950 } });
  p2.on("pageerror", (e) => errors.push(e.message));
  await signIn(p2, BASE, "Pat Coordinator");
  await p2.goto(BASE + "/g/rsgres/assignments", { waitUntil: "networkidle" });
  await p2.getByTestId("block-upload-link").click();
  await p2.waitForURL(/\/g\/rsgres\/import\/block-schedule/);
  ok((await p2.request.get(BASE + "/cadence-block-schedule.xlsx")).ok(), "the blank block schedule can be downloaded");
  const readBlock = async () => {
    await p2.getByTestId("block-file").setInputFiles(`${DIR}/block-filled.xlsx`);
    await p2.getByRole("button", { name: /Read the workbook|Read again/ }).click();
    await p2.getByTestId("onboarding-preview").waitFor({ timeout: 20000 });
    return p2.getByTestId("onboarding-preview").innerText();
  };
  const bp = await readBlock();
  ok(/R1/.test(bp) && /R2/.test(bp), "the preview lists the two new intervals");
  ok(/Zed Unknown/.test(await p2.getByTestId("left-out").innerText()), "someone who is not a participant is listed as left out");
  await p2.getByTestId("block-load").click();
  await p2.waitForURL(/\/assignments\?notice=/, { timeout: 30000 });
  ok(await n(`SELECT count(*) n FROM "Interval" WHERE "programId"='prog_rsg'`) === 2, "the two intervals were made from the header dates");
  const asg = await n(`SELECT count(*) n FROM "Assignment" a JOIN "Participant" p ON p.id=a."participantId" WHERE p."programId"='prog_rsg'`);
  ok(asg === 5, `five roles in intervals were set (${asg})`);
  const anaR2 = (await sql.query(`SELECT r.name FROM "Assignment" a JOIN "Participant" p ON p.id=a."participantId" JOIN "Role" r ON r.id=a."roleId"
    WHERE p."programId"='prog_rsg' AND p."lastName"='Lopez' ORDER BY a."startDate" DESC LIMIT 1`)).rows[0]?.name;
  ok(anaR2 === "Senior", `Ana Lopez is a Senior in R2 (${anaR2})`);
  const vac = await n(`SELECT count(*) n FROM "TimeOff" t JOIN "Participant" p ON p.id=t."participantId" WHERE p."programId"='prog_rsg' AND t.kind='VACATION'`);
  ok(vac === 3, `three vacations added (${vac})`);

  await p2.goto(BASE + "/g/rsgres/import/block-schedule", { waitUntil: "networkidle" });
  await readBlock();
  await p2.getByTestId("block-load").click();
  await p2.waitForURL(/\/assignments\?notice=/, { timeout: 30000 });
  ok(await n(`SELECT count(*) n FROM "Assignment" a JOIN "Participant" p ON p.id=a."participantId" WHERE p."programId"='prog_rsg'`) === asg
    && await n(`SELECT count(*) n FROM "TimeOff" t JOIN "Participant" p ON p.id=t."participantId" WHERE p."programId"='prog_rsg'`) === vac, "loading the block schedule again changes nothing");

  // the system console links to each group's block schedule upload
  await p.goto(BASE + "/system?id=sys_prog_demo", { waitUntil: "networkidle" });
  ok(/\/g\/rsgres\/import\/block-schedule$/.test(await p.getByTestId("block-upload-RSGRES").getAttribute("href")), "the system console links to the group's block schedule upload");

  ok(!errors.length, `no page errors (${errors.join(" | ")})`);
  await b.close(); await sql.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
