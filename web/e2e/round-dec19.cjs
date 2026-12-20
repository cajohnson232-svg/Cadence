// The 19 Dec 2026 round, in a real browser: posted shifts (a system administrator turns them on for a group; a resident
// posts one; the calendar marks it and filters to posted shifts; swap searches mention them; taken down again), what a
// requester needs off in a swap search (no lateral swaps), asking to change your name / email / phone (approved by a
// group administrator), and periodic participants (the checkbox, their availability, put on a new interval
// automatically, the only role they can have).
//   npm run db:reset && node e2e/round-dec19.cjs     (about 3 minutes)
const { chromium } = require("playwright");
const { Client } = require("pg");
require("dotenv/config");
const BASE = process.env.BASE || "http://localhost:3000";
let pass = 0; const fails = [];
const ok = (cond, what) => { if (cond) { pass++; console.log("ok   " + what); } else { fails.push(what); console.log("FAIL " + what); } };

(async () => {
  const pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect();
  const q = async (sql, args = []) => (await pg.query(sql, args)).rows;
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1400, height: 950 } })).newPage();
  const errors = []; p.on("pageerror", (e) => errors.push(e.message));
  const go = async (u) => { await p.goto(BASE + u); await p.waitForLoadState("networkidle"); };
  const notice = () => decodeURIComponent(new URL(p.url()).searchParams.get("notice") ?? new URL(p.url()).searchParams.get("error") ?? "");
  const { signIn } = require("./sign-in.cjs");
  const waitFinder = async () => {
    await p.getByTestId("swap-searching").waitFor({ state: "hidden", timeout: 90000 }).catch(() => {});
    await p.locator('[data-testid="swap-finder"], [role="alert"], .text-red-700').first().waitFor({ timeout: 90000 });
  };

  // ── a published schedule for Block 7 ──
  await signIn(p, BASE, "Pat Coordinator");
  await go("/intervals/iv_7?tab=schedule");
  await p.locator('select[name="budget"]').selectOption("quick");
  await p.getByTestId("generate-card").getByRole("button", { name: "Generate schedule" }).click();
  await p.waitForURL(/\/schedules\/[^/?]+$/, { timeout: 300000 }); await p.waitForLoadState("networkidle");
  const sid = p.url().split("/").pop().split("?")[0];
  const tick = p.getByTestId("publish-card").getByRole("checkbox");
  if (await tick.count()) await tick.check();
  await p.getByTestId("publish-card").getByRole("button", { name: "Publish schedule" }).click();
  await p.waitForFunction(() => /notice=|error=/.test(location.search), null, { timeout: 30000 });
  ok((await p.getByTestId("schedule-status").innerText()) === "Published", "Block 7 is generated and published");

  // ── 1. posted shifts ──
  await signIn(p, BASE, "Dr. Adams");
  await go("/me");
  ok(!(await p.getByTestId("post-shift").count()), "posting is off until a system administrator turns it on");
  await q(`INSERT INTO "SystemAdmin" (id, "systemId", "userId") VALUES ('sa_t', 'sys_prog_demo', 'u_admin') ON CONFLICT DO NOTHING`);
  await signIn(p, BASE, "Pat Coordinator");
  await go("/system?id=sys_prog_demo");
  if (!(await p.getByTestId("posted-DEMO").count())) await go("/system");
  await p.getByRole("button", { name: "Turn on posted shifts for Demo EM Residency" }).click();
  await p.waitForURL(/notice=/);
  ok(notice().includes("can now post their shifts") && (await q(`select "allowPostedShifts" a from "Program" where id = 'prog_demo'`))[0].a, "a system administrator turns posted shifts on for the group");
  await signIn(p, BASE, "Dr. Adams");
  await go("/me");
  const mine = await q(`select id, name, "dutyDate"::text d from "ScheduledShift" where "scheduleId" = $1 and "participantId" = 'p01' and backup = false order by "startsAt"`, [sid]);
  ok(mine.length > 2 && (await p.getByTestId("post-shift").count()) > 2, `the resident can post their upcoming shifts (${await p.getByTestId("post-shift").count()})`);
  // a Block 7 shift of theirs (the demo's imported Block 6 has earlier ones)
  await p.locator(`tr:has(a[href*="pick=${mine[1].id}"])`).getByTestId("post-shift").click(); await p.waitForURL(/notice=/);
  const posted = await q(`select id, name, "dutyDate"::text d from "ScheduledShift" where "postedAt" is not null`);
  ok(posted.length === 1 && notice().includes("still yours"), `posted: ${posted[0]?.name} on ${posted[0]?.d}; it stays theirs`);
  ok(await p.getByTestId("unpost-shift").count() === 1, "their page marks it Posted, with Take down");
  await go(`/me/calendar?mode=interval&iv=iv_7&posted=1`);
  ok((await p.getByTestId("posted-filter").getAttribute("aria-pressed")) === "true", "the calendar has a Posted shifts filter (on from the link)");
  ok(await p.locator('[data-testid="calendar"] [data-posted="p01"]').count() === 1, "the calendar marks the posted shift with an asterisk");
  ok(/Showing 1 of/.test(await p.getByTestId("summary").innerText()), "filtered to posted shifts: only that one shows");
  // another resident's swap search mentions it
  await signIn(p, BASE, "Dr. Nguyen");
  const theirs = await q(`select id from "ScheduledShift" where "scheduleId" = $1 and "participantId" = 'p13' and backup = false order by "startsAt" limit 1`, [sid]);
  await go(`/me/swaps?pick=${theirs[0].id}`);
  await waitFinder();
  ok((await p.getByTestId("posted-note").innerText().catch(() => "")).includes("1 shift is posted"), "a swap search says a shift is posted and that swaps taking it come first");

  // ── 2. what they need off: no lateral swaps ──
  ok(await p.getByTestId("off-scope").isVisible() && await p.getByTestId("off-shift").isChecked(), "the swap search asks what they need off: just that shift's time, to start with");
  const target = await q(`select "dutyDate"::text d, to_char("dutyDate", 'Dy Mon FMDD') l from "ScheduledShift" where id = $1`, [theirs[0].id]);
  await p.getByTestId("off-day").check();
  ok(await p.getByTestId("off-search").isVisible(), "changing it offers to search again");
  await p.getByTestId("off-search").click();
  await waitFinder();
  const texts = await p.getByTestId("swap-suggestion").allInnerTexts();
  const label = target[0].l.replace(/\s+/g, " ");
  const backOnDay = texts.filter((t) => new RegExp(`You take [^\\n]* on ${label}`).test(t));
  ok(texts.length === 0 || backOnDay.length === 0, `the whole day off: none of ${texts.length} suggestions gives them a shift on ${label}`);
  await p.getByTestId("off-types").check();
  ok(await p.getByTestId("off-cats").isVisible(), "\"These shift types that day too\" lists the shift types to tick");

  // ── 3. asking to change your details ──
  await signIn(p, BASE, "Dr. Adams");
  await go("/account");
  ok(await p.getByTestId("profile-request").isVisible(), "Your account has a section to ask for a change to name, email or phone");
  await p.getByLabel("Last name").fill("Adams-Lee");
  await p.getByLabel("Phone").fill("713-555-0101");
  await p.getByTestId("profile-send").click(); await p.waitForURL(/notice=/);
  ok(notice().includes("once one of them approves") && await p.getByTestId("profile-pending").isVisible(), "sent: it waits for approval, and their page says so");
  ok((await q(`select count(*)::int n from "Notification" where kind = 'profile-requested' and "userId" = 'u_admin'`))[0].n === 1, "the group administrators are told");
  ok((await q(`select "lastName" l from "Participant" where id = 'p01'`))[0].l === "Adams", "nothing changes before approval");
  await signIn(p, BASE, "Pat Coordinator");
  await go("/participants/p01");
  ok(await p.getByTestId("profile-requests").isVisible(), "the participant's page lists the request");
  await p.getByTestId("profile-approve").click(); await p.waitForURL(/notice=/);
  const after = (await q(`select "lastName" l, phone from "Participant" where id = 'p01'`))[0];
  const u = (await q(`select name from "User" where id = 'u_res'`))[0];
  ok(after.l === "Adams-Lee" && after.phone === "713-555-0101" && u.name.endsWith("Adams-Lee"), "approved: their name and phone change, and their sign-in's name");
  ok((await q(`select count(*)::int n from "Notification" where kind = 'profile-decided' and "userId" = 'u_res'`))[0].n === 1, "and they are told");

  // ── 4. periodic participants ──
  await go("/participants/new");
  await p.getByLabel("First name").fill("Pia");
  await p.getByLabel("Last name").fill("Periodic");
  await p.getByLabel("Email").fill("pia.periodic@example.org");
  await p.getByLabel("This person is a periodic participant").check();
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForURL("**/participants?notice=*");
  const pia = (await q(`select id, periodic from "Participant" where email = 'pia.periodic@example.org'`))[0];
  ok(pia?.periodic, "the participant form has \"This person is a periodic participant\"");
  await go(`/participants/${pia.id}`);
  ok(await p.getByTestId("periodic-section").isVisible(), "their page then has their availability");
  await p.getByLabel("First day").fill("2027-02-08");
  await p.getByLabel("Last day (blank: one day)").fill("2027-02-12");
  await p.getByLabel("Min shifts").fill("2");
  await p.getByLabel("Max shifts").fill("3");
  await p.getByTestId("periodic-add-range").click(); await p.waitForURL(/Dates%20added|Dates\+added/);
  ok((await p.getByTestId("periodic-ranges").innerText()).includes("2–3 shifts"), "a date range with its minimum and maximum");
  await p.getByTestId("periodic-recurring").getByLabel("Saturday").check();
  await p.getByLabel("How often").selectOption("3");
  await p.getByLabel("Min per interval").fill("0");
  await p.getByLabel("Max per interval").fill("1");
  await p.getByTestId("periodic-add-recurring").click(); await p.waitForURL(/Recurring/);
  const rec = await p.getByTestId("periodic-recurring").innerText();
  ok(rec.includes("The 3rd Saturday of each month"), "recurring days: the 3rd Saturday of each month" + (rec.includes("The 3rd Saturday") ? "" : ` (${notice()} | ${rec.slice(0, 200)})`));
  ok(!(await q(`select 1 from "Assignment" where "participantId" = $1`, [pia.id])).length, "no interval covers those days yet: not assigned anywhere");
  await go("/intervals/new");
  await p.getByLabel("Name").fill("Block 8");
  await p.getByLabel("Start date").fill("2027-02-01");
  await p.getByLabel("End date").fill("2027-02-28");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForURL("**/intervals?notice=*");
  ok(notice().includes("Pia Periodic added to Block 8"), "creating the interval puts them on it: " + notice().slice(0, 120));
  const a = (await q(`select r.periodic, a.periodic auto from "Assignment" a join "Role" r on r.id = a."roleId" where a."participantId" = $1`, [pia.id]))[0];
  ok(a?.periodic && a.auto, "with the Periodic Participant role");
  const iv8 = (await q(`select id from "Interval" where name = 'Block 8'`))[0].id;
  await go(`/assignments/${pia.id}?interval=${iv8}`);
  const opts = await p.getByTestId("interval-role").locator("option").allInnerTexts();
  ok(opts.length === 1 && opts[0] === "Periodic Participant", `the only role they can have (${opts.join(", ")})`);
  await go(`/assignments/p02?interval=${iv8}`);
  const opts2 = await p.getByTestId("assign-role").locator("option").allInnerTexts();
  ok(!opts2.includes("Periodic Participant"), "and nobody else is offered it");

  ok(!errors.length, `no browser errors${errors.length ? ": " + errors.slice(0, 3).join(" | ") : ""}`);
  console.log(`\n${pass} passed, ${fails.length} failed`);
  await b.close(); await pg.end();
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
