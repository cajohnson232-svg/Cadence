// Browser checks for the 6 Dec 2026 audit fixes: a form choice changed by hand in the browser to something the form did
// not offer is refused (and nothing saved); an unknown address shows the site's own "does not exist" page.
//   npm run db:reset && node e2e/audit.cjs
const { chromium } = require("playwright");
const { Client } = require("pg");
require("dotenv/config");
const BASE = process.env.BASE || "http://localhost:3000";
let pass = 0; const fails = [];
const ok = (cond, what) => { if (cond) { pass++; console.log("ok   " + what); } else { fails.push(what); console.log("FAIL " + what); } };

(async () => {
  const pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect();
  const b = await chromium.launch();
  const p = await (await b.newContext()).newPage();
  const go = async (u) => { await p.goto(BASE + u); await p.waitForLoadState("networkidle"); };
  await require("./sign-in.cjs").signIn(p, BASE, "Pat Coordinator");
  const count = async () => +(await pg.query(`select count(*) from "TimeOff"`)).rows[0].count;

  // a vacation for a participant who is not in this program (a hand-made value in the list)
  await go("/vacation/new");
  const before = await count();
  const sel = p.getByLabel("Participant");
  await sel.evaluate((s) => { const o = document.createElement("option"); o.value = "someone-elses-participant"; o.textContent = "x"; s.appendChild(o); s.value = o.value; });
  await p.getByLabel("First day").fill("2027-01-12");
  await p.getByLabel("Last day").fill("2027-01-13");
  await p.getByRole("button", { name: /save/i }).click();
  await p.getByText("Choose from the list").waitFor({ timeout: 15000 }).catch(() => {});
  ok((await p.locator("body").innerText()).includes("Choose from the list") && (await count()) === before, "a participant the list did not offer is refused, nothing saved");

  // the same form with a real choice saves
  await go("/vacation/new");
  await p.getByLabel("Participant").selectOption({ index: 1 });
  await p.getByLabel("First day").fill("2027-01-12");
  await p.getByLabel("Last day").fill("2027-01-13");
  await p.getByRole("button", { name: /save/i }).click();
  await p.waitForURL(/notice=/, { timeout: 15000 }).catch(() => {});
  ok((await count()) === before + 1, "a choice from the list saves as before");

  // editing a shift whose institution is no longer offered (archived) still saves unchanged
  const sh = (await pg.query(`select id, "institutionId" from "Shift" where "archivedAt" is null and "programId" = 'prog_demo' limit 1`)).rows[0];
  await pg.query(`update "Institution" set "archivedAt" = now() where id = $1`, [sh.institutionId]);
  await go(`/shifts/${sh.id}`);
  await p.getByRole("button", { name: /save/i }).first().click();
  await p.waitForLoadState("networkidle");
  ok(!(await p.locator("body").innerText()).includes("Choose from the list"), "a form saved unchanged keeps a value that is no longer offered (an archived institution)");
  await pg.query(`update "Institution" set "archivedAt" = null where id = $1`, [sh.institutionId]);

  await go("/no-such-page-here");
  ok((await p.locator("body").innerText()).includes("That page does not exist"), "an unknown address shows the site's own page");

  await b.close(); await pg.end();
  console.log(`\n${pass} passed, ${fails.length} failed`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
