// Two tabs, one browser, two groups. 20 Dec 2026: a save from a tab still showing the old group was refused. 21 Dec 2026:
// the group is in each tab's web address (/g/<code>/...), so each tab stays in its own group and both can save. Run against a freshly reset database:
//   npm run db:reset && node e2e/cross-tab.cjs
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
  const one = async (q, a = []) => (await sql.query(q, a)).rows[0];
  // a second group in the demo system, which Pat also administers
  await sql.query(`INSERT INTO "Program" (id, "systemId", name, "shortCode", timezone) VALUES ('prog_two', 'sys_prog_demo', 'Second Group', 'SECOND', 'America/Chicago') ON CONFLICT DO NOTHING`);
  await sql.query(`INSERT INTO "Membership" (id, "programId", "userId", access) SELECT 'm_pat_two', 'prog_two', id, 'ADMIN' FROM "User" WHERE email = 'coordinator@example.org' ON CONFLICT DO NOTHING`);

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 900 } });
  const A = await ctx.newPage(), B = await ctx.newPage();
  const errors = [];
  for (const p of [A, B]) p.on("pageerror", (e) => errors.push(e.message));
  const groupOf = async (p) => (await p.locator("aside [data-testid=group-menu] summary").innerText()).replace("▾", "").split("\n")[0].trim();
  const switchTo = async (p, name) => {   // the group menu
    if ((await groupOf(p)) === name) return;
    await p.locator("aside [data-testid=group-menu] summary").click();
    await p.locator("aside [data-testid=group-menu] button", { hasText: name }).click();
    for (let i = 0; i < 60 && (await groupOf(p).catch(() => "")) !== name; i++) await p.waitForTimeout(250);   // already on /intervals: wait for the menu
    await p.waitForLoadState("networkidle");
  };
  const addInstitution = async (p, name, code) => {
    await p.getByLabel("Name").first().fill(name);
    await p.getByLabel("Short code").fill(code);
    await p.getByRole("button", { name: "Save", exact: true }).click();
    await p.waitForURL(/(notice|error)=/, { timeout: 20000 });
    await p.waitForLoadState("networkidle");
  };
  const where = async (code) => (await sql.query(`SELECT "programId" FROM "Institution" WHERE "shortCode" = $1`, [code])).rows.map((r) => r.programId);

  await signIn(A, BASE, "Pat Coordinator");
  await A.goto(BASE + "/intervals", { waitUntil: "networkidle" });
  await switchTo(A, "Demo EM Residency");
  ok((await groupOf(A)) === "Demo EM Residency" && /\/g\/demo\//.test(A.url()), `tab A is in the demo group, named in its address (${A.url()})`);

  // (21 Dec 2026) the group is in each tab's address: tab B switching groups leaves tab A where it is
  await A.goto(BASE + "/g/demo/institutions/new", { waitUntil: "networkidle" });
  await B.goto(BASE + "/g/demo/intervals", { waitUntil: "networkidle" });
  await switchTo(B, "Second Group");
  ok((await groupOf(B)) === "Second Group" && /\/g\/second\//.test(B.url()), `tab B switched to Second Group (${B.url()})`);
  await A.waitForTimeout(1500);
  ok(!(await A.getByTestId("group-moved").count()), "tab A is not warned: its address keeps it in its group");
  await addInstitution(A, "Cross Tab Hospital", "XTAB1");
  ok((await where("XTAB1")).join() === "prog_demo", "tab A's save goes to the group its address names (the demo group)");
  await A.waitForURL(/\/g\/demo\/institutions/, { timeout: 5000 }).catch(() => {});
  ok(/\/g\/demo\/institutions/.test(A.url()) && (await groupOf(A)) === "Demo EM Residency", `and tab A stays in it after saving (${A.url()})`);
  await B.goto(BASE + "/g/second/institutions/new", { waitUntil: "networkidle" });
  await addInstitution(B, "Second Hospital", "XTAB2");
  ok((await where("XTAB2")).join() === "prog_two", "tab B's save goes to Second Group, at the same time");

  // links inside a page stay in its group
  await A.goto(BASE + "/g/demo/intervals", { waitUntil: "networkidle" });
  await A.locator("aside").getByRole("link", { name: "Shifts", exact: true }).click();
  await A.waitForURL(/\/shifts/); await A.waitForLoadState("networkidle");
  ok(/\/g\/demo\/shifts$/.test(A.url()), `a menu link keeps the group (${A.url()})`);
  ok((await A.locator("aside a[aria-current=page]").allInnerTexts()).join() === "Shifts", "the menu marks the page it is on");

  // an address without a group (a bookmark, an old link) opens the group last chosen, and names it
  await A.goto(BASE + "/rules", { waitUntil: "networkidle" });
  ok(/\/g\/second\/rules$/.test(A.url()) && (await groupOf(A)) === "Second Group", `a plain address opens the last group chosen, with it in the address (${A.url()})`);
  // a group's address can be shared: it opens that group
  await A.goto(BASE + "/g/demo/rules", { waitUntil: "networkidle" });
  ok((await groupOf(A)) === "Demo EM Residency", "a group's address opens that group");
  // a group this person cannot see
  await A.goto(BASE + "/g/nosuchgroup/rules", { waitUntil: "networkidle" });
  ok(/do not have access to that group/.test(decodeURIComponent(A.url())) && /\/g\/(demo|second)\/rules/.test(A.url()), "a group they cannot see sends them to their own, saying so");

  ok(errors.length === 0, `no page errors (${errors.join("; ")})`);
  await b.close(); await sql.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
})();
