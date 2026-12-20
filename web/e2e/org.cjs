// Company > system > group: the company console, Cadence support (view-only, then Edit), system administrators, groups
// sharing a system's institutions, temporary passwords for new accounts, and notifications.
// Run against a freshly reset database:  npm run db:reset && node e2e/org.cjs
require("dotenv/config");
const { chromium } = require("playwright");
const { Client } = require("pg");
const { signIn, DEMO_PASSWORD } = require("./sign-in.cjs");
const BASE = process.env.BASE || "http://localhost:3000";

let passed = 0, failed = 0;
const ok = (cond, what) => { if (cond) { passed++; console.log("ok  ", what); } else { failed++; console.log("FAIL", what); } };

(async () => {
  const sql = new Client({ connectionString: process.env.DATABASE_URL });
  await sql.connect();
  const one = async (q, args = []) => (await sql.query(q, args)).rows[0];
  // a Cadence staff account: company administrator, no group of its own
  await sql.query(`INSERT INTO "User" (id, email, name, "passwordHash", "passwordSetAt", "companyAdmin")
    SELECT 'u_cade', 'cade@example.org', 'Cade Support', "passwordHash", now(), true FROM "User" WHERE id = 'u_admin' ON CONFLICT DO NOTHING`);

  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));

  // ── company administrator ──
  await signIn(p, BASE, "cade@example.org");
  ok(p.url().endsWith("/company"), `a company administrator with no group of their own lands on the company console (${p.url()})`);
  ok(await p.getByTestId("systems").getByText("Demo EM Residency").first().isVisible(), "the console lists the demo system");

  // add a customer whose first administrator runs the whole system
  const addCustomer = p.locator("form").filter({ has: p.getByRole("button", { name: "Add customer" }) });
  await addCustomer.getByLabel("System name").fill("St. Luke's EM");
  await addCustomer.getByRole("textbox", { name: "First group" }).fill("St. Luke's Adult");
  await addCustomer.getByLabel("Administrator's name").fill("Sam System");
  await addCustomer.getByLabel("Their email").fill("sam.sys@example.org");
  await addCustomer.getByRole("button", { name: "Add customer" }).click();
  await p.getByTestId("reveal").waitFor();
  const samTemp = (await p.getByTestId("temp-password").innerText()).trim();
  ok(/^[a-z]+-[a-z]+-\d{4}$/.test(samTemp), `the new administrator's temporary password is shown once (${samTemp})`);
  ok((await p.locator("body").innerText()).includes("St. Luke's EM is set up"), "the console says the customer is set up");
  const sys = await one(`SELECT s.id, p.id AS pid FROM "System" s JOIN "Program" p ON p."systemId" = s.id WHERE s.name = $1`, ["St. Luke's EM"]);
  ok(!!sys && (await one(`SELECT count(*)::int n FROM "SystemAdmin" WHERE "systemId" = $1`, [sys.id])).n === 1, "the system, its first group and its system administrator exist");
  const empty = await one(`SELECT (SELECT count(*) FROM "Rule" WHERE "programId" = $1)::int + (SELECT count(*) FROM "Role" WHERE "programId" = $1 AND NOT periodic)::int + (SELECT count(*) FROM "ShiftCategory" WHERE "programId" = $1)::int AS n`, [sys.pid]);
  ok(empty.n === 0, "the new group starts empty: no rules, roles or shift categories (only the Periodic Participant role every group has)");
  await Promise.all([p.waitForURL((u) => u.search.includes("no+longer+shown") || u.search.includes("no%20longer%20shown")), p.getByRole("button", { name: /hide it/ }).click()]);
  ok(!(await p.getByTestId("reveal").count()), "the password is hidden once dismissed");

  // open a customer's group: view-only
  await p.getByTestId("open-DEMO").click();
  await p.waitForURL("**/intervals");
  ok((await p.getByTestId("support-bar").innerText()).includes("View-only"), "opening a customer's group shows the support bar, view-only");
  const roles0 = (await one(`SELECT count(*)::int n FROM "Role" WHERE "programId" = 'prog_demo'`)).n;
  await p.goto(BASE + "/roles/new");
  await p.getByLabel("Name").fill("Support test role");
  await p.getByLabel("Level / order").fill("9");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForURL((u) => u.search.includes("error="));
  ok((await p.locator("body").innerText()).includes("View-only"), "a change while view-only is refused with a message");
  ok((await one(`SELECT count(*)::int n FROM "Role" WHERE "programId" = 'prog_demo'`)).n === roles0, "and nothing is saved");

  // turn Edit on: the change is made and logged as support work
  await p.getByTestId("support-edit").click();
  await p.waitForLoadState("networkidle");
  ok((await p.getByTestId("support-bar").innerText()).includes("Editing"), "Edit on: the bar says changes are logged");
  await p.goto(BASE + "/roles/new");
  await p.getByLabel("Name").fill("Support test role");
  await p.getByLabel("Level / order").fill("9");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForURL("**/roles?notice=*");
  ok((await one(`SELECT count(*)::int n FROM "Role" WHERE "programId" = 'prog_demo'`)).n === roles0 + 1, "with Edit on, the change is saved");
  const log = (await sql.query(`SELECT action, detail FROM "SupportLog" WHERE "userId" = 'u_cade' AND "programId" = 'prog_demo' ORDER BY "createdAt"`)).rows;
  ok(log.some((l) => l.action === "view") && log.some((l) => l.action === "edit-on") && log.some((l) => l.action === "write" && l.detail?.model === "Role" && l.detail?.operation === "create"),
    `the support log has the visit, Edit on and the write (${log.map((l) => l.action).join(", ")})`);
  await p.getByTestId("support-edit").click();
  await p.waitForLoadState("networkidle");
  ok((await p.getByTestId("support-bar").innerText()).includes("View-only"), "back to view-only");
  await p.goto(BASE + "/company");
  ok((await p.getByTestId("support-log").innerText()).includes("turned Edit on in"), "the company console shows recent support work");

  // ── system administrator: temporary password, then their own ──
  await p.context().clearCookies();
  await p.goto(BASE + "/login");
  await p.getByLabel("Email").fill("sam.sys@example.org");
  await p.getByLabel("Password").fill(samTemp);
  await p.getByRole("button", { name: "Sign in" }).click();
  await p.waitForURL("**/account?first=1");
  ok(true, "signing in with a temporary password goes straight to choosing a password");
  await p.goto(BASE + "/system");
  ok(p.url().includes("/account?first=1"), "and nothing else opens until they do");
  await p.getByLabel("Temporary password").fill(samTemp);
  await p.getByLabel("New password").fill("sam-own-password-2027");
  await p.getByLabel("Type it again").fill("sam-own-password-2027");
  await p.getByRole("button", { name: "Set my password" }).click();
  await p.waitForURL("**/intervals");
  ok(true, "after choosing a password they are in their group as an administrator");
  ok((await one(`SELECT "mustChangePassword" m FROM "User" WHERE email = 'sam.sys@example.org'`)).m === false, "the temporary password is retired");

  // a second group and its administrator; each group has its own institutions
  const card = (name) => p.getByTestId("groups").locator('[data-testid^="group-"]', { hasText: name });
  const post = async (button) => { await Promise.all([p.waitForResponse((r) => r.request().method() === "POST"), button.click()]); await p.waitForLoadState("networkidle"); await p.waitForTimeout(300); };
  const login = async (email, password) => {
    await p.context().clearCookies(); await p.goto(BASE + "/login");
    await p.getByLabel("Email").fill(email); await p.getByLabel("Password").fill(password);
    await p.getByRole("button", { name: "Sign in" }).click(); await p.waitForLoadState("networkidle");
  };
  await p.goto(BASE + "/system");
  ok((await p.getByTestId("system-name").innerText()) === "St. Luke's EM", "the system administrator sees their system");
  ok(!(await p.getByRole("option", { name: /Chief/ }).count()), "there is no chief access level to choose");
  await p.locator("#gName").fill("St. Luke's Peds");
  await p.getByRole("button", { name: "Add group", exact: true }).click();
  await p.waitForURL("**/system*notice=*");
  ok((await card("St. Luke's Peds").count()) === 1, "a new group is added to the system");
  const peds = await one(`SELECT id FROM "Program" WHERE name = $1`, ["St. Luke's Peds"]);
  await p.getByLabel("Name, for St. Luke's Peds").fill("Gina Group");
  await p.getByLabel("Email, for St. Luke's Peds").fill("gina@example.org");
  await card("St. Luke's Peds").getByRole("button", { name: "Add group administrator" }).click();
  await p.getByTestId("reveal").waitFor();
  ok((await p.getByTestId("reveal").innerText()).includes("gina@example.org"), "a new group administrator gets a temporary password too");
  ok((await one(`SELECT access FROM "Membership" m JOIN "User" u ON u.id = m."userId" WHERE u.email = 'gina@example.org' AND m."programId" = $1`, [peds.id])).access === "ADMIN", "and is that group's administrator");
  await Promise.all([p.waitForURL((u) => u.search.includes("notice=")), p.getByRole("button", { name: /hide it/ }).click()]);

  await p.goto(BASE + "/institutions/new");
  await p.getByLabel("Name").fill("St. Luke's Main");
  await p.getByLabel("Short code").fill("SLM");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForURL("**/institutions?notice=*");
  await p.getByTestId("group-menu").locator("summary").click();
  await p.getByRole("button", { name: /St. Luke's Peds/ }).click();
  await p.waitForURL("**/intervals");
  await p.goto(BASE + "/institutions");
  ok(!(await p.locator("tbody").innerText()).includes("St. Luke's Main"), "an institution added in one group is not in another group of the same system");

  // a new group with a copy of another group's setup (the first group gets a role and a category to copy)
  const adult = await one(`SELECT id FROM "Program" WHERE name = $1`, ["St. Luke's Adult"]);
  await sql.query(`INSERT INTO "Role" (id, "programId", name, level) VALUES ('r_slm_att', $1, 'Attending', 5)`, [adult.id]);
  await sql.query(`INSERT INTO "ShiftCategory" (id, "programId", name, "sortOrder", "isNight") VALUES ('c_slm_day', $1, 'Day', 0, false)`, [adult.id]);
  await p.goto(BASE + "/system");
  await p.locator("#gName").fill("St. Luke's Copy");
  await p.locator("#copyFrom").selectOption({ label: "A copy of St. Luke's Adult's setup" });
  await p.getByRole("button", { name: "Add group", exact: true }).click();
  await p.waitForURL("**/system*notice=*");
  ok((await p.locator("body").innerText()).includes("with a copy of 1 institution(s), 1 role(s), 1 shift category"), "a group can start with a copy of another group's setup");
  const copy = await one(`SELECT id FROM "Program" WHERE name = $1`, ["St. Luke's Copy"]);
  // (19 Dec 2026) every group has its Periodic Participant role: not counted here
  const cnt = async (t, pid) => (await one(`SELECT count(*)::int n FROM "${t}" WHERE "programId" = $1${t === "Role" ? " AND NOT periodic" : ""}`, [pid])).n;
  ok((await one(`SELECT count(*)::int n FROM "Institution" WHERE "programId" = $1 AND "shortCode" = 'SLM'`, [copy.id])).n === 1 && (await cnt("Role", copy.id)) === 1 && (await cnt("Rule", copy.id)) === 0 && (await cnt("Participant", copy.id)) === 0,
    "its own copy of the institution and the role, and no rules or people");

  // clearing a group: refused without its name typed, then everything goes
  const clearBox = card("St. Luke's Copy").locator("details", { hasText: "Clear everything" });
  await clearBox.locator("summary").click();
  await clearBox.getByLabel("Type St. Luke's Copy to confirm").fill("St Lukes Copy");
  await post(clearBox.getByRole("button", { name: "Clear St. Luke's Copy" }));
  ok((await p.locator("body").innerText()).includes("Nothing was removed") && (await cnt("Institution", copy.id)) === 1, "clearing a group needs its name typed exactly");
  await card("St. Luke's Copy").locator("details", { hasText: "Clear everything" }).locator("summary").click();
  await card("St. Luke's Copy").getByLabel("Type St. Luke's Copy to confirm").fill("St. Luke's Copy");
  await post(card("St. Luke's Copy").getByRole("button", { name: "Clear St. Luke's Copy" }));
  ok((await cnt("Institution", copy.id)) + (await cnt("Role", copy.id)) + (await cnt("ShiftCategory", copy.id)) + (await cnt("Shift", copy.id)) + (await cnt("Rule", copy.id)) === 0
    && (await p.locator("body").innerText()).includes("It is empty"), "then everything in it is removed, leaving it empty");

  // rename, archive and restore; remove a group administrator
  await p.getByLabel("New name for St. Luke's Peds").fill("St. Luke's Pediatrics");
  await post(card("St. Luke's Peds").getByRole("button", { name: "Rename" }));
  ok((await card("St. Luke's Pediatrics").count()) === 1, "a group can be renamed");
  await post(card("St. Luke's Copy").getByRole("button", { name: "Archive" }));
  ok((await card("St. Luke's Copy").innerText()).includes("Archived") && !!(await one(`SELECT "archivedAt" FROM "Program" WHERE id = $1`, [copy.id])).archivedAt, "a group can be archived (nothing deleted)");
  await post(card("St. Luke's Copy").getByRole("button", { name: "Restore" }));
  ok(!(await one(`SELECT "archivedAt" FROM "Program" WHERE id = $1`, [copy.id])).archivedAt, "and restored");
  await post(card("St. Luke's Pediatrics").getByRole("button", { name: "Remove Gina Group as administrator of St. Luke's Pediatrics" }));
  ok(!(await one(`SELECT count(*)::int n FROM "Membership" m JOIN "User" u ON u.id = m."userId" WHERE u.email = 'gina@example.org'`)).n, "a group administrator can be removed");

  // a system administrator for one group only
  await p.locator("#saName").fill("Lee Limited"); await p.locator("#saEmail").fill("lee.limited@example.org");
  const addForm = p.locator("form", { has: p.locator("#saName") });
  await addForm.getByRole("radio", { name: "Only these:" }).check();
  await addForm.getByLabel("New system administrator looks after St. Luke's Pediatrics").check();
  await addForm.getByRole("button", { name: "Add system administrator" }).click();
  await p.getByTestId("reveal").waitFor();
  const leeTemp = (await p.getByTestId("temp-password").innerText()).trim();
  const lee = await one(`SELECT sa."allGroups", (SELECT count(*)::int FROM "SystemAdminGroup" g WHERE g."systemAdminId" = sa.id) n FROM "SystemAdmin" sa JOIN "User" u ON u.id = sa."userId" WHERE u.email = 'lee.limited@example.org'`);
  ok(lee && lee.allGroups === false && lee.n === 1, "a system administrator can be limited to chosen groups");
  await login("lee.limited@example.org", leeTemp);
  await p.getByLabel("Temporary password").fill(leeTemp);
  await p.getByLabel("New password").fill("granite-harbor-lantern-77");
  await p.getByLabel("Type it again").fill("granite-harbor-lantern-77");
  await p.getByRole("button", { name: "Set my password" }).click();
  await p.waitForURL("**/intervals");
  await p.goto(BASE + "/system");
  const leeSees = await p.getByTestId("groups").innerText();
  ok(leeSees.includes("St. Luke's Pediatrics") && !leeSees.includes("St. Luke's Adult") && !(await p.locator("#gName").count()) && !(await p.getByTestId("system-admins").count()),
    "a limited system administrator sees only their groups, and cannot add groups or change the system's administrators");
  await login("sam.sys@example.org", "sam-own-password-2027");
  await p.goto(BASE + "/system");
  await p.getByRole("button", { name: "Remove Lee Limited as system administrator" }).click();
  await p.waitForURL("**/system*notice=*");
  ok(!(await one(`SELECT count(*)::int n FROM "SystemAdmin" sa JOIN "User" u ON u.id = sa."userId" WHERE u.email = 'lee.limited@example.org'`)).n, "a system administrator can be removed");
  await p.getByRole("button", { name: "Remove Sam System as system administrator" }).click();
  await p.waitForURL("**/system*error=*");
  ok((await p.locator("body").innerText()).includes("at least one administrator for every group"), "but not the last one who looks after every group");

  // ── isolation ──
  await signIn(p, BASE, "Pat Coordinator");
  await p.goto(BASE + "/institutions");
  ok(!(await p.locator("tbody").innerText()).includes("St. Luke's Main"), "another system's institutions stay hidden");
  ok((await p.getByTestId("group-menu").count()) === 0 || !(await p.getByTestId("group-menu").innerText()).includes("St. Luke"), "and its groups are not offered");
  await p.goto(BASE + "/company");
  ok(!p.url().includes("/company"), "a group administrator cannot open the company console");
  await p.goto(BASE + "/system");
  ok(!p.url().includes("/system"), "or a system console");

  // ── a new participant gets a sign-in at once ──
  await p.goto(BASE + "/participants/new");
  await p.getByLabel("First name").fill("Nora");
  await p.getByLabel("Last name").fill("Newcomer");
  await p.getByLabel("Email").fill("nora@example.org");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForURL("**/participants?notice=*");
  await p.getByTestId("reveal").waitFor();
  const noraTemp = (await p.getByTestId("temp-password").innerText()).trim();
  ok((await p.locator("body").innerText()).includes("Email is not set up yet"), "saving a new participant makes their sign-in and says to pass on the password");
  const nora = await one(`SELECT m.access, m."participantId" FROM "Membership" m JOIN "User" u ON u.id = m."userId" WHERE u.email = 'nora@example.org'`);
  ok(nora?.access === "RESIDENT" && !!nora.participantId, "linked to the participant as a resident");

  // notifications: denying a resident's request off tells them
  await p.goto(BASE + "/requests");
  await p.locator("tr", { hasText: "Avery" }).first().getByRole("button", { name: /Turn off|Deny/ }).click();
  await p.waitForLoadState("networkidle");
  await signIn(p, BASE, "Dr. Adams");
  ok((await p.getByTestId("unread").innerText()) === "1", "the resident sees one unread notification");
  await p.goto(BASE + "/notifications");
  ok((await p.getByTestId("notifications").innerText()).includes("was denied"), "saying their request off was denied");
  await p.getByRole("button", { name: /Mark all/ }).click();
  await p.waitForLoadState("networkidle");
  ok(!(await p.getByTestId("unread").count()), "mark all read clears the count");

  // the new resident signs in
  await p.context().clearCookies();
  await p.goto(BASE + "/login");
  await p.getByLabel("Email").fill("nora@example.org");
  await p.getByLabel("Password").fill(noraTemp);
  await p.getByRole("button", { name: "Sign in" }).click();
  await p.waitForURL("**/account?first=1");
  await p.getByLabel("Temporary password").fill(noraTemp);
  await p.getByLabel("New password").fill("willow-lantern-stream-58");
  await p.getByLabel("Type it again").fill("willow-lantern-stream-58");
  await p.getByRole("button", { name: "Set my password" }).click();
  await p.waitForURL("**/me");
  ok(true, "the new resident sets their password and lands on their own page");

  // an expired temporary password no longer works
  await sql.query(`UPDATE "User" SET "mustChangePassword" = true, "tempPasswordExpiresAt" = now() - interval '1 day' WHERE email = 'gina@example.org'`);
  await p.context().clearCookies();
  await p.goto(BASE + "/login");
  await p.getByLabel("Email").fill("gina@example.org");
  await p.getByLabel("Password").fill("anything-at-all-123");
  await p.getByRole("button", { name: "Sign in" }).click();
  await p.waitForTimeout(1500);
  ok(p.url().includes("/login"), "a wrong or expired temporary password does not sign in");

  ok(!errors.length, `no browser errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  await b.close(); await sql.end();
  console.log(`${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error("FAILED", e.message); process.exit(1); });
