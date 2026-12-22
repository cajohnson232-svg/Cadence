// The public landing page: shown to visitors at /, its Log in and Pricing buttons, the demo-request form, and the list
// of requests in the company console. Run against a freshly reset database:  npm run db:reset && node e2e/landing.cjs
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
  await sql.query(`INSERT INTO "User" (id, email, name, "passwordHash", "passwordSetAt", "companyAdmin")
    SELECT 'u_cade', 'cade@example.org', 'Cade Support', "passwordHash", now(), true FROM "User" WHERE id = 'u_admin' ON CONFLICT DO NOTHING`);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1300, height: 900 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));

  // a visitor
  await p.goto(BASE + "/");
  ok(p.url() === BASE + "/", `a visitor stays on the main address (${p.url()})`);
  ok(await p.getByRole("heading", { level: 1 }).innerText().then((t) => t.includes("ED schedule")), "the landing page's headline shows");
  ok(await p.getByRole("link", { name: "Log in" }).first().isVisible(), "a Log in button is in the header");
  ok((await p.locator("[data-testid^=plan-]").count()) === 3, "three plans are listed");
  const robots = await (await p.request.get(BASE + "/robots.txt")).text();
  ok(/Allow: \/\$/.test(robots) && /Disallow: \//.test(robots), "search engines may list the landing page and nothing else");

  await p.getByRole("link", { name: "See pricing" }).click();
  await p.waitForFunction(() => location.hash === "#pricing");
  ok(await p.getByTestId("plan-system").isVisible(), "See pricing scrolls to the plans");

  // Get a quote preselects the plan
  await p.getByTestId("plan-system").getByRole("link", { name: "Get a quote" }).click();
  await p.waitForURL(/plan=system/);
  ok((await p.getByLabel("Plan you're considering").inputValue()) === "system", "Get a quote chooses that plan in the form");

  // the form refuses a bad email, keeping what was typed
  await p.getByLabel("Your name").fill("Dana Rivera");
  await p.getByLabel("Work email").fill("dana@lakeside");                        // the browser accepts it; the server wants a domain ending
  await p.getByLabel("Your role").selectOption("Program director or associate PD");
  await p.getByLabel("Program or organization").fill("Lakeside EM Residency");
  await p.getByLabel("People you schedule").fill("48");
  await p.getByLabel("Anything we should know?").fill("Two hospitals, blocks start July 1.");
  await p.getByRole("button", { name: "Request a demo" }).click();
  await p.getByRole("alert").filter({ hasText: "email" }).waitFor();
  ok(true, "a bad email is refused with a message");
  ok((await p.getByLabel("Your name").inputValue()) === "Dana Rivera" && (await p.getByLabel("People you schedule").inputValue()) === "48", "what was typed is kept");
  ok(!(await sql.query(`SELECT 1 FROM "DemoRequest"`)).rowCount, "nothing was saved");

  await p.getByLabel("Work email").fill("Dana.Rivera@lakeside.org");
  await p.getByRole("button", { name: "Request a demo" }).click();
  await p.getByTestId("demo-sent").waitFor();
  ok((await p.getByTestId("demo-sent").innerText()).includes("dana.rivera@lakeside.org"), "the visitor is thanked and told where the reply will go");
  const row = (await sql.query(`SELECT * FROM "DemoRequest"`)).rows;
  ok(row.length === 1 && row[0].organization === "Lakeside EM Residency" && row[0].peopleCount === 48 && row[0].plan === "system" && row[0].role.startsWith("Program director"), "the request is saved with everything typed");

  // a robot filling the hidden field is thanked, and nothing is kept
  await p.goto(BASE + "/");
  await p.getByLabel("Your name").fill("Bot");
  await p.getByLabel("Work email").fill("bot@spam.example");
  await p.getByLabel("Your role").selectOption("Other");
  await p.getByLabel("Program or organization").fill("Spam");
  await p.locator("#demo-website").evaluate((el) => { el.value = "http://spam.example"; });
  await p.getByRole("button", { name: "Request a demo" }).click();
  await p.getByTestId("demo-sent").waitFor();
  ok((await sql.query(`SELECT count(*)::int n FROM "DemoRequest"`)).rows[0].n === 1, "a robot's request is not kept");

  // the company console lists it, and it can be marked handled
  await signIn(p, BASE, "cade@example.org");
  await p.goto(BASE + "/company");
  const t = p.getByTestId("demo-requests");
  ok((await t.innerText()).includes("Dana Rivera") && (await t.innerText()).includes("Health system"), "the company console lists the request");
  ok((await p.locator("body").innerText()).includes("Demo requests (1 to answer)"), "the console counts requests still to answer");
  await Promise.all([p.waitForResponse((r) => r.request().method() === "POST"), t.getByRole("button", { name: "Mark handled" }).click()]);
  await t.getByText("Handled").waitFor();
  ok((await sql.query(`SELECT "handledAt" FROM "DemoRequest"`)).rows[0].handledAt !== null, "Mark handled records it");

  // signed in, the main address still goes straight to the app; /welcome always shows the landing page
  await p.goto(BASE + "/");
  ok(new URL(p.url()).pathname === "/company", `a signed-in company administrator goes to the console (${p.url()})`);
  await signIn(p, BASE, "Dr. Adams");
  await p.goto(BASE + "/");
  ok(/^(\/g\/[^/]+)?\/me$/.test(new URL(p.url()).pathname), `a signed-in resident goes to their own page (${p.url()})`);
  await p.goto(BASE + "/welcome");
  ok(await p.getByRole("heading", { level: 1 }).isVisible(), "/welcome shows the landing page when signed in");

  // a resident cannot mark requests handled
  await p.goto(BASE + "/company");
  ok(new URL(p.url()).pathname !== "/company", "a resident cannot open the company console");

  // phone width
  const m = await b.newPage({ viewport: { width: 390, height: 844 } });
  await m.goto(BASE + "/");
  const overflow = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(overflow <= 0, `nothing runs off the side on a phone (${overflow}px)`);
  ok(await m.getByRole("link", { name: "Log in" }).first().isVisible(), "Log in shows on a phone");

  ok(!errors.length, `no browser errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  console.log(`\n${passed} passed, ${failed} failed`);
  await b.close(); await sql.end();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
