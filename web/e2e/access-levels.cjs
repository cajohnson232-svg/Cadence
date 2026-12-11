// The three access levels on Sign-in & access (11 Dec 2026): Participant, Group Administrator, System Administrator.
// Run against a freshly reset database:  npm run db:reset && node e2e/access-levels.cjs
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
  const one = async (q, args = []) => (await sql.query(q, args)).rows[0];
  const sysId = (await one(`SELECT "systemId" FROM "Program" WHERE id = 'prog_demo'`)).systemId;
  const nguyen = (await one(`SELECT id FROM "User" WHERE email = 'nguyen@example.org'`)).id;
  const pat = (await one(`SELECT id FROM "User" WHERE email = 'coordinator@example.org'`)).id;

  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const row = (email) => p.locator(`[data-testid="people-with-access"] tr[data-email="${email}"]`);
  const pick = async (email, label) => {
    await row(email).getByRole("combobox").selectOption({ label });
    await p.waitForLoadState("networkidle"); await p.waitForTimeout(600);
  };
  const shown = async (email) => (await row(email).getByRole("combobox").locator("option:checked").innerText()).trim();

  // ── a Group Administrator ──
  await signIn(p, BASE, "Pat Coordinator");
  await p.goto(BASE + "/access", { waitUntil: "networkidle" });
  const labels = (await row("nguyen@example.org").locator("option").allInnerTexts()).map((t) => t.trim());
  ok(JSON.stringify(labels) === JSON.stringify(["Participant", "Group Administrator", "System Administrator"]), `the three levels, in order (${labels.join(", ")})`);
  ok(await shown("nguyen@example.org") === "Participant", "a resident shows as Participant");
  ok(await shown("coordinator@example.org") === "Group Administrator", "the coordinator shows as Group Administrator");
  ok(await row("nguyen@example.org").locator('option[value="SYSTEM"]').isDisabled(), "a Group Administrator cannot give System Administrator");
  ok(await row("coordinator@example.org").locator('option[value="RESIDENT"]').isDisabled(), "Participant is not offered to someone with no participant record");
  ok(/System Administrator: does everything in every group/.test(await p.locator("main").innerText()), "the screen says what each level can do");
  await pick("nguyen@example.org", "Group Administrator");
  ok((await one(`SELECT access FROM "Membership" WHERE "userId" = $1 AND "programId" = 'prog_demo'`, [nguyen])).access === "ADMIN" && await shown("nguyen@example.org") === "Group Administrator", "Participant → Group Administrator");
  await pick("nguyen@example.org", "Participant");
  ok((await one(`SELECT access FROM "Membership" WHERE "userId" = $1 AND "programId" = 'prog_demo'`, [nguyen])).access === "RESIDENT", "Group Administrator → Participant");

  // ── a System Administrator ──
  await sql.query(`INSERT INTO "SystemAdmin" (id, "systemId", "userId", "allGroups") VALUES ('sa_pat', $1, $2, true)`, [sysId, pat]);
  await p.goto(BASE + "/access", { waitUntil: "networkidle" });
  ok(await shown("coordinator@example.org") === "System Administrator", "a system administrator shows as System Administrator");
  ok(/System Administrator/.test(await p.locator("aside").innerText()), "the sidebar says System Administrator");
  ok(!(await row("nguyen@example.org").locator('option[value="SYSTEM"]').isDisabled()), "a System Administrator can give System Administrator");
  await pick("nguyen@example.org", "System Administrator");
  ok(!!(await one(`SELECT 1 AS x FROM "SystemAdmin" WHERE "userId" = $1 AND "systemId" = $2 AND "allGroups"`, [nguyen, sysId])), "Participant → System Administrator: looks after every group of the system");
  ok(await shown("nguyen@example.org") === "System Administrator", "shown as System Administrator");
  ok(!!(await one(`SELECT 1 AS x FROM "Notification" WHERE "userId" = $1 AND title LIKE 'You administer%'`, [nguyen])), "they are told");
  await pick("nguyen@example.org", "Participant");
  ok(!(await one(`SELECT 1 AS x FROM "SystemAdmin" WHERE "userId" = $1`, [nguyen])) && (await one(`SELECT access FROM "Membership" WHERE "userId" = $1 AND "programId" = 'prog_demo'`, [nguyen])).access === "RESIDENT", "System Administrator → Participant: no longer a system administrator, still sees their own page");
  await pick("coordinator@example.org", "Group Administrator");
  ok(/cannot take away your own System Administrator/.test(await p.getByTestId("access-error").innerText().catch(() => "")) && !!(await one(`SELECT 1 AS x FROM "SystemAdmin" WHERE id = 'sa_pat'`)), "nobody can take away their own System Administrator access");

  // a System Administrator who is not a member of the group is listed too, and can be made a Group Administrator
  await sql.query(`INSERT INTO "User" (id, email, name, "passwordHash", "passwordSetAt") SELECT 'u_sys2', 'sys2@example.org', 'Sam System', "passwordHash", now() FROM "User" WHERE id = $1 ON CONFLICT DO NOTHING`, [pat]);
  await sql.query(`INSERT INTO "SystemAdmin" (id, "systemId", "userId", "allGroups") VALUES ('sa_sys2', $1, 'u_sys2', true)`, [sysId]);
  await p.goto(BASE + "/access", { waitUntil: "networkidle" });
  ok(await shown("sys2@example.org") === "System Administrator", "a system administrator who is not a member is listed as System Administrator");
  ok(await row("sys2@example.org").getByRole("button", { name: "Remove" }).count() === 0, "no Remove for a System Administrator (change their level instead)");
  await pick("sys2@example.org", "Group Administrator");
  ok(!(await one(`SELECT 1 AS x FROM "SystemAdmin" WHERE "userId" = 'u_sys2'`)) && (await one(`SELECT access FROM "Membership" WHERE "userId" = 'u_sys2' AND "programId" = 'prog_demo'`))?.access === "ADMIN", "System Administrator → Group Administrator of this group");

  // the account page uses the same names
  await signIn(p, BASE, "Dr. Adams");
  await p.goto(BASE + "/account", { waitUntil: "networkidle" });
  ok(/Participant/.test(await p.locator("body").innerText()), "a resident's account page says Participant");

  ok(!errors.length, `no browser errors ${errors.slice(0, 2).join(" | ")}`);
  await b.close(); await sql.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
