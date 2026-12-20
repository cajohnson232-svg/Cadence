// "Launch new residency program" on the company console (12 Dec 2026): one system, three groups with their roles,
// and an optional first administrator. Run against a freshly reset database:
//   npm run db:reset && node e2e/launch.cjs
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
  const rows = async (q, a = []) => (await sql.query(q, a)).rows;
  await sql.query(`INSERT INTO "User" (id, email, name, "passwordHash", "passwordSetAt", "companyAdmin")
    SELECT 'u_cade', 'cade@example.org', 'Cade Support', "passwordHash", now(), true FROM "User" WHERE id = 'u_admin' ON CONFLICT DO NOTHING`);

  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await signIn(p, BASE, "cade@example.org");
  await p.goto(BASE + "/company", { waitUntil: "networkidle" });
  ok(await p.getByTestId("launch-button").isVisible(), "the company console has a Launch new residency program button");
  await p.getByTestId("launch-button").click();
  await p.waitForLoadState("networkidle");
  const card = p.getByTestId("launch-card");
  ok(await card.evaluate((d) => d.open) && await card.getByLabel("Residency program name").isVisible(), "it opens the launch form");

  // 1. with a new first administrator, as System Administrator
  await card.getByLabel("Residency program name").fill("Lakeside EM");
  await card.locator('select[name="timezone"]').selectOption("America/New_York");
  await card.getByLabel("First administrator's name (optional)").fill("Riley Chief");
  await card.getByLabel("Their email").fill("riley.chief@lakeside.org");
  await card.getByRole("button", { name: "Launch program" }).click();
  await p.waitForURL(/notice=/, { timeout: 15000 });
  const notice = decodeURIComponent(p.url());
  ok(/Lakeside EM is launched with three groups: Lakeside EM - Attendings\/Fellows, Lakeside EM - APP's, Lakeside EM - Residents\. The Residents group has the ACGME Rules Bundle/.test(notice), "the notice names the three groups and the bundle");
  const sys = (await rows(`SELECT id FROM "System" WHERE name = 'Lakeside EM'`))[0];
  ok(!!sys, "a system named for the program");
  const groups = await rows(`SELECT p.name, p.timezone, coalesce(string_agg(r.name || ':' || r.level, ',' ORDER BY r.level), '') AS roles
    FROM "Program" p LEFT JOIN "Role" r ON r."programId" = p.id AND NOT r.periodic WHERE p."systemId" = $1 GROUP BY p.name, p.timezone ORDER BY p.name`, [sys.id]);
  const by = Object.fromEntries(groups.map((g) => [g.name, g]));
  ok(groups.length === 3, `three groups (${groups.map((g) => g.name).join(" | ")})`);
  ok(by["Lakeside EM - Attendings/Fellows"]?.roles === "Fellow:1,Attending:2", `Attendings/Fellows: Fellow and Attending (${by["Lakeside EM - Attendings/Fellows"]?.roles})`);
  ok(by["Lakeside EM - APP's"]?.roles === "", "APP's: no roles");
  ok((await rows(`SELECT count(*)::int n FROM "Program" p WHERE p."systemId" = $1 AND NOT EXISTS (SELECT 1 FROM "Role" r WHERE r."programId" = p.id AND r.periodic)`, [sys.id]))[0].n === 0,
    "every group has its Periodic Participant role (19 Dec 2026)");
  ok(by["Lakeside EM - Residents"]?.roles === "PGY-1:1,PGY-2:2,PGY-3:3,PGY-4:4,Chief Resident:5", `Residents: PGY-1 to PGY-4 and Chief Resident (${by["Lakeside EM - Residents"]?.roles})`);
  ok(groups.every((g) => g.timezone === "America/New_York"), "every group in the chosen time zone");
  const nothingElse = (await rows(`SELECT (SELECT count(*) FROM "Institution" i JOIN "Program" p ON p.id = i."programId" WHERE p."systemId" = $1)::int AS i,
    (SELECT count(*) FROM "Shift" s JOIN "Program" p ON p.id = s."programId" WHERE p."systemId" = $1)::int AS s,
    (SELECT count(*) FROM "Rule" r JOIN "Program" p ON p.id = r."programId" WHERE p."systemId" = $1)::int AS r`, [sys.id]))[0];
  ok(nothingElse.i + nothingElse.s === 0, "no institutions or shifts yet");
  const bundle = await rows(`SELECT r.template, r.params, r.level, r.scope, r.source, r.status, r.notes, p.name FROM "Rule" r JOIN "Program" p ON p.id = r."programId"
    WHERE p."systemId" = $1 ORDER BY r.template`, [sys.id]);
  ok(bundle.length === 6 && bundle.every((r) => r.name === "Lakeside EM - Residents"), `the ACGME Rules Bundle: 6 rules, all in the Residents group (${bundle.length})`);
  ok(bundle.every((r) => r.level === "HARD" && r.scope === "PROGRAM" && r.source === "SYSTEM" && r.status === "PUBLISHED" && r.notes === "ACGME Rules Bundle"), "hard, whole program, standard, published, noted ACGME Rules Bundle");
  const pr = Object.fromEntries(bundle.map((r) => [r.template, JSON.stringify(r.params)]));
  ok(pr.max_hours_rolling_week === '{"hours":60}' && pr.one_day_off_in_seven === "{}" && pr.rest_equal_to_shift_length === '{"ratio":1}'
    && pr.max_nights_per_interval === '{"n":8}' && pr.max_night_runs === '{"n":2}' && JSON.parse(pr.max_days_in_a_row).n === 6
    && JSON.stringify(JSON.parse(pr.max_days_in_a_row).count_academic) === '["Conference"]', `the same settings as UTHealth's (${Object.values(pr).join(" ")})`);
  const sa = await rows(`SELECT u.email, sa."allGroups" FROM "SystemAdmin" sa JOIN "User" u ON u.id = sa."userId" WHERE sa."systemId" = $1`, [sys.id]);
  ok(sa.length === 1 && sa[0].email === "riley.chief@lakeside.org" && sa[0].allGroups, "the first administrator is System Administrator of all three groups");
  ok(await p.getByTestId("temp-password").count() + (await p.getByText(/temporary password/i).count()) > 0, "a new administrator's temporary password is shown once");
  ok(await p.getByTestId("systems").getByText("Lakeside EM - Residents").isVisible(), "the console lists the new program and its groups");

  // the Residents group's Rules page shows them, read the same way as UTHealth's
  await p.getByTestId("systems").getByRole("button", { name: "Lakeside EM - Residents" }).click();
  await p.waitForURL((u) => !u.pathname.startsWith("/company"), { timeout: 15000 });
  await p.goto(BASE + "/rules", { waitUntil: "networkidle" });
  const rulesText = await p.locator("main").innerText();
  ok(/No more than 60 scheduled clinical hours in any rolling 7-day period/.test(rulesText) && /Conference counts as a day worked/.test(rulesText) && (rulesText.match(/ACGME Rules Bundle/g) || []).length === 6,
    "the Residents group's Rules page lists the 6, each marked ACGME Rules Bundle");
  await signIn(p, BASE, "cade@example.org");

  // 2. no administrator, and a name already taken
  await p.goto(BASE + "/company?launch=1#launch", { waitUntil: "networkidle" });
  await p.getByTestId("launch-card").getByLabel("Residency program name").fill("Hillcrest EM");
  await p.getByTestId("launch-card").getByRole("button", { name: "Launch program" }).click();
  await p.waitForURL(/notice=/, { timeout: 15000 });
  ok(/Add its administrator from Manage/.test(decodeURIComponent(p.url())), "without an administrator it still launches, and says to add one");
  ok((await rows(`SELECT count(*)::int AS n FROM "Program" p JOIN "System" s ON s.id = p."systemId" WHERE s.name = 'Hillcrest EM'`))[0].n === 3, "with its three groups");
  await p.goto(BASE + "/company?launch=1#launch", { waitUntil: "networkidle" });
  await p.getByTestId("launch-card").getByLabel("Residency program name").fill("lakeside em");
  await p.getByTestId("launch-card").getByRole("button", { name: "Launch program" }).click();
  await p.waitForURL(/error=/, { timeout: 15000 });
  ok(/There is already a system called lakeside em/.test(decodeURIComponent(p.url())) && (await rows(`SELECT count(*)::int AS n FROM "System" WHERE lower(name) = 'lakeside em'`))[0].n === 1, "a name already taken is refused");

  // 3. Group Administrator of the residents only
  await p.goto(BASE + "/company?launch=1#launch", { waitUntil: "networkidle" });
  const c3 = p.getByTestId("launch-card");
  await c3.getByLabel("Residency program name").fill("Bayside EM");
  await c3.getByLabel("First administrator's name (optional)").fill("Pat Coordinator");
  await c3.getByLabel("Their email").fill("coordinator@example.org");
  await c3.locator('input[name="level"][value="group"]').check();
  await c3.getByRole("button", { name: "Launch program" }).click();
  await p.waitForURL(/notice=/, { timeout: 15000 });
  const mem = await rows(`SELECT p.name, m.access FROM "Membership" m JOIN "Program" p ON p.id = m."programId" JOIN "User" u ON u.id = m."userId"
    JOIN "System" s ON s.id = p."systemId" WHERE s.name = 'Bayside EM' AND u.email = 'coordinator@example.org'`);
  ok(mem.length === 1 && mem[0].name === "Bayside EM - Residents" && mem[0].access === "ADMIN", "Group Administrator of the Residents group only");
  ok((await rows(`SELECT count(*)::int AS n FROM "Notification" n JOIN "User" u ON u.id = n."userId" WHERE u.email = 'coordinator@example.org' AND n.title LIKE 'You administer Bayside EM%'`))[0].n === 1, "an existing account is told, not given a new password");
  ok((await rows(`SELECT count(*)::int AS n FROM "AuditLog" WHERE action = 'launch-residency'`))[0].n === 3, "each launch is in the audit log");

  // only Cadence staff
  await signIn(p, BASE, "Pat Coordinator");
  await p.goto(BASE + "/company");
  ok(!p.url().includes("/company"), "a group administrator cannot open the company console");

  ok(!errors.length, `no browser errors ${errors.slice(0, 2).join(" | ")}`);
  await b.close(); await sql.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
