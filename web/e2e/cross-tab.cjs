// Two tabs, one browser, two groups (20 Dec 2026). The group someone works in is kept per browser, so switching groups in
// one tab moves the other too. A save from a tab still showing the old group is refused (nothing is written anywhere),
// the tab is told, and after a reload saves go to the group it now shows. Run against a freshly reset database:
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
  const switchTo = async (p, name) => {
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
  ok((await groupOf(A)) === "Demo EM Residency", "tab A is in the demo group");

  // tab A opens a form in the demo group; tab B switches the browser to the second group
  await A.goto(BASE + "/institutions/new", { waitUntil: "networkidle" });
  await B.goto(BASE + "/intervals", { waitUntil: "networkidle" });
  await switchTo(B, "Second Group");
  ok((await groupOf(B)) === "Second Group", "tab B switched the browser to Second Group");
  await A.getByTestId("group-moved").waitFor({ timeout: 10000 }).catch(() => {});
  ok(await A.getByTestId("group-moved").isVisible(), "tab A is told at once that another tab switched groups");
  ok((await A.getByTestId("group-moved").innerText()).includes("Second Group"), "and which group");

  // tab A saves anyway: refused, nothing written
  await addInstitution(A, "Cross Tab Hospital", "XTAB1");
  const url = decodeURIComponent(A.url());
  ok(/Not saved: this page was showing Demo EM Residency, but this browser switched to Second Group/.test(url), "the save is refused, saying why");
  ok((await where("XTAB1")).length === 0, "nothing was written in either group");
  ok((await groupOf(A)) === "Second Group" && !(await A.getByTestId("group-moved").count()), "tab A now shows Second Group, and the warning is gone");

  // after that, saves from tab A go to the group it shows
  await A.goto(BASE + "/institutions/new", { waitUntil: "networkidle" });
  await addInstitution(A, "Cross Tab Hospital", "XTAB2");
  ok((await where("XTAB2")).join() === "prog_two", "a save from a page showing Second Group goes to Second Group");

  // two tabs in the same group: nothing in the way
  await B.goto(BASE + "/institutions/new", { waitUntil: "networkidle" });
  ok(!(await B.getByTestId("group-moved").count()), "no warning between tabs in the same group");
  await addInstitution(B, "Same Group Hospital", "XTAB3");
  ok((await where("XTAB3")).join() === "prog_two", "tab B saves normally too");

  // and the other way round, back to the demo group from tab B; tab A's next save is refused
  await A.goto(BASE + "/institutions/new", { waitUntil: "networkidle" });
  await B.goto(BASE + "/intervals", { waitUntil: "networkidle" });
  await switchTo(B, "Demo EM Residency");
  await addInstitution(A, "Wrong Way Hospital", "XTAB4");
  ok((await where("XTAB4")).length === 0 && /Not saved: this page was showing Second Group/.test(decodeURIComponent(A.url())), "switching back the other way is caught too");

  ok(errors.length === 0, `no page errors (${errors.join("; ")})`);
  await b.close(); await sql.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
})();
