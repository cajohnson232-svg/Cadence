// Graduation year and the Equity Dashboard, in a real browser (12 Dec 2026): the year on a participant's form (with
// "Recommended for Data Tracking"), from a pasted roster (its own column, one year for everyone, a year typed per person),
// then the dashboard for a person: shift types and shifts at each institution with counts, shares, dates, and the class
// of the same graduation year's mean, median and mode.
//   npm run db:reset && node e2e/equity.cjs
const { chromium } = require("playwright");
const { Client } = require("pg");
require("dotenv/config");
const BASE = process.env.BASE || "http://localhost:3000";
let pass = 0; const fails = [];
const ok = (cond, what) => { if (cond) { pass++; console.log("ok   " + what); } else { fails.push(what); console.log("FAIL " + what); } };

(async () => {
  const pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect();
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1400, height: 950 } })).newPage();
  const errors = []; p.on("pageerror", (e) => errors.push(e.message));
  const go = async (u) => { await p.goto(BASE + u); await p.waitForLoadState("networkidle"); };
  const { signIn } = require("./sign-in.cjs");
  await signIn(p, BASE, "Pat Coordinator");

  // ── the participant form ──
  const busy = (await pg.query(`select ss."participantId" pid, count(*)::int n from "ScheduledShift" ss join "Schedule" s on s.id = ss."scheduleId"
    where s.status = 'PUBLISHED' and not ss.backup and ss."participantId" is not null group by 1 order by 2 desc`)).rows;
  ok(busy.length >= 3, `${busy.length} people have published shifts`);
  await go(`/participants/${busy[0].pid}`);
  ok(await p.getByText("Recommended for Data Tracking").first().isVisible(), "the participant form has Graduation year, marked Recommended for Data Tracking");
  await p.getByLabel("Graduation year").fill("2028");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForURL(/notice=/, { timeout: 20000 }).catch(() => {});
  ok((await pg.query(`select "graduationYear" g from "Participant" where id = $1`, [busy[0].pid])).rows[0].g === 2028, "saving it stores 2028");
  await go(`/participants/${busy[1].pid}`);
  await p.getByLabel("Graduation year").fill("1890");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.getByText("Must be at most 2100").or(p.getByText("Must be at least 1990")).first().waitFor({ timeout: 10000 }).catch(() => {});
  ok((await pg.query(`select "graduationYear" g from "Participant" where id = $1`, [busy[1].pid])).rows[0].g === null && await p.getByText("Must be at least 1990").isVisible(), "a year that cannot be right (1890) is refused, with the reason");
  await pg.query(`update "Participant" set "graduationYear" = 2028 where id = $1`, [busy[1].pid]);
  await pg.query(`update "Participant" set "graduationYear" = 2028 where id = $1`, [busy[2].pid]);

  // ── a roster with a graduation year column, one year for everyone else, and one typed in ──
  await go("/import/people");
  await p.getByText("Or paste rows from a spreadsheet").click();
  await p.getByLabel("Pasted rows").fill("Name\tEmail\tGrad Year\nWren Yates\twren@hospital.org\t2029\nAsh Lowe\tash@hospital.org\t\nKit Moss\tkit@hospital.org\t\n");
  await p.getByRole("button", { name: /Read/ }).click();
  await p.getByText("found in the pasted rows").waitFor();
  ok((await p.getByTestId("preview-summary").innerText()).includes("Grad Year"), "the roster's graduation year column is used");
  const years = p.getByTestId("grad-year");
  ok((await years.nth(0).inputValue()) === "2029" && (await years.nth(1).inputValue()) === "", "each person's year from the file is shown, and can be changed");
  ok(await p.getByText("Recommended for Data Tracking").first().isVisible(), "the import's graduation year box says Recommended for Data Tracking");
  await years.nth(2).fill("2030");
  await p.getByLabel(/^Graduation year/).last().fill("2027");
  await p.getByLabel("Role", { exact: true }).selectOption({ label: "PGY-2" });
  await p.getByRole("button", { name: "Add 3 people" }).click();
  await p.waitForURL(/\/participants\?notice=/);
  const got = Object.fromEntries((await pg.query(`select email, "graduationYear" g from "Participant" where email in ('wren@hospital.org','ash@hospital.org','kit@hospital.org')`)).rows.map((r) => [r.email, r.g]));
  ok(got["wren@hospital.org"] === 2029 && got["ash@hospital.org"] === 2027 && got["kit@hospital.org"] === 2030, `stored: from the file 2029, the year for everyone 2027, typed 2030 (${JSON.stringify(got)})`);
  ok((await p.locator("table").first().innerText()).includes("2029"), "the participants list shows the graduation year");

  // ── the Equity Dashboard ──
  await go("/equity");
  ok(await p.getByRole("link", { name: "Equity Dashboard" }).isVisible(), "Equity Dashboard is in the administrator's menu");
  const email = (await pg.query(`select email from "Participant" where id = $1`, [busy[0].pid])).rows[0].email;
  await p.getByTestId("equity-person").selectOption(email);
  await p.getByTestId("equity-upto").selectOption("all");
  await p.getByRole("button", { name: "Show" }).click();
  await p.getByTestId("equity-report").waitFor();
  ok(Number(await p.getByTestId("equity-total").innerText()) === busy[0].n, `their total is every published shift they have (${busy[0].n})`);
  const types = p.getByTestId("type-line");
  const sum = (await types.getByTestId("line-count").allInnerTexts()).reduce((a, x) => a + Number(x), 0);
  ok((await types.count()) > 0 && sum === busy[0].n, `shift types listed with counts adding up to the total (${await types.count()} types)`);
  ok(/Class of 2028: mean/i.test(await p.getByTestId("equity-types").locator("thead").innerText()), "the class of 2028's mean, median and mode are shown");
  ok(/%/.test(await types.first().getByTestId("cohort-mean").innerText()) && /shifts/.test(await types.first().getByTestId("cohort-median").innerText()), "... as shares and as shift counts");
  await types.first().getByTestId("line-dates").locator("summary").click();
  ok(/\d{4}/.test(await types.first().getByTestId("line-dates").innerText()), "each count opens to the dates behind it");
  ok((await p.getByTestId("institution-line").count()) > 0 && (await p.getByTestId("place-line").count()) > 0, "shifts at each institution, with each institution's total");
  await p.getByTestId("equity-history").locator("summary").click();
  ok((await p.getByTestId("history-row").count()) === busy[0].n, "the full work history lists every shift");
  // through today: none of these future shifts (the demo's Block 6 starts after today's date?) are counted beyond today
  await p.getByTestId("equity-upto").selectOption("today");
  await p.getByRole("button", { name: "Show" }).click();
  await p.getByTestId("equity-report").waitFor();
  const through = Number(await p.getByTestId("equity-total").innerText());
  const exp = (await pg.query(`select count(*)::int n from "ScheduledShift" ss join "Schedule" s on s.id = ss."scheduleId" where s.status = 'PUBLISHED' and not ss.backup and ss."participantId" = $1 and ss."dutyDate" <= current_date`, [busy[0].pid])).rows[0].n;
  ok(through === exp, `"worked, through today" counts only shifts up to today (${through})`);

  // residents cannot open it
  await signIn(p, BASE, "Dr. Adams");
  await p.goto(BASE + "/equity"); await p.waitForLoadState("networkidle");
  ok(!(await p.getByTestId("equity-form").count()), "residents cannot open the Equity Dashboard");

  ok(!errors.length, `no browser errors${errors.length ? ": " + errors.join("; ") : ""}`);
  await b.close(); await pg.end();
  console.log(`\n${pass} passed, ${fails.length} failed`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
