// Temporary passwords waiting to be passed on (20 Dec 2026): shown only where sign-ins are given, only in their own group,
// one card per person, each hidden on its own. (They used to sit in the admin frame on every page, and each new one
// replaced the last.) Run against a freshly reset database:  npm run db:reset && node e2e/reveal.cjs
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
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await signIn(p, BASE, "Pat Coordinator");

  // three sign-ins in a row from Sign-in & access
  await p.goto(BASE + "/access", { waitUntil: "networkidle" });
  const waiting = p.getByTestId("participants-waiting").locator("tbody tr");
  const names = [];
  for (let i = 0; i < 3; i++) {
    const row = waiting.first();
    names.push((await row.locator("td").first().innerText()).split("\n")[0].trim());
    await row.getByRole("button", { name: "Give a sign-in (temporary password)" }).click();
    await p.waitForFunction((n) => [...document.querySelectorAll('[data-testid="reveal"]')].length >= n, i + 1, { timeout: 20000 });
  }
  const cards = p.getByTestId("reveal");
  ok(await cards.count() === 3, `three temporary passwords shown together on Sign-in & access (${await cards.count()})`);
  const text = await p.getByTestId("reveals").innerText();
  ok(names.every((n) => text.includes(n)), `one card for each of ${names.join(", ")}`);
  ok(!/only time the password is shown/.test(text) && /until you hide them, for 10 minutes at most/.test(text), "the wording says how long they stay");

  // not on other pages
  for (const path of ["/intervals", "/shifts", "/rules"]) {
    await p.goto(BASE + path, { waitUntil: "networkidle" });
    ok(!(await p.getByTestId("reveal").count()), `not shown on ${path}`);
  }

  // hide one, then the rest
  await p.goto(BASE + "/access", { waitUntil: "networkidle" });
  await Promise.all([p.waitForURL(/no(\+|%20)longer(\+|%20)shown/), cards.first().getByRole("button", { name: /hide it/ }).click()]);
  await p.waitForLoadState("networkidle");
  ok(await p.getByTestId("reveal").count() === 2, `hiding one leaves the other two (${await p.getByTestId("reveal").count()})`);
  await p.getByRole("button", { name: "Hide all 2" }).click();
  await p.waitForFunction(() => !document.querySelector('[data-testid="reveal"]'), null, { timeout: 15000 }).catch(() => {});
  ok(!(await p.getByTestId("reveal").count()), "Hide all hides the rest");

  ok(errors.length === 0, `no page errors (${errors.join("; ")})`);
  await b.close(); await sql.end();
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exitCode = failed ? 1 : 0;
})();
