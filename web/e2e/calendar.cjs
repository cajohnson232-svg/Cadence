// The Calendar page (published schedules): group and whole-system views, month and interval ranges, filters by
// hospital, shift type, shift, role, group and people, highlighting, filters kept in the address, residents' access,
// and phone width. Builds its own published shifts on top of the demo data:
//   npm run db:reset && node e2e/calendar.cjs
require("dotenv/config");
const { chromium } = require("playwright");
const { Client } = require("pg");
const { signIn } = require("./sign-in.cjs");
const BASE = process.env.BASE || "http://localhost:3000";

let passed = 0, failed = 0;
const ok = (cond, what) => { if (cond) { passed++; console.log("ok  ", what); } else { failed++; console.log("FAIL", what); } };

const SETUP = `
-- the demo group's published Block 6 (7 Dec - 3 Jan): a fuller week
INSERT INTO "ScheduledShift" ("id","scheduleId","participantId","institutionId","categoryId","name","dutyDate","startsAt","endsAt") VALUES
 ('t1','sch_6','p02','inst_mhh','cat_day','Day M','2026-12-08','2026-12-08 07:00','2026-12-08 15:00'),
 ('t2','sch_6','p03','inst_mhh','cat_day','Day M','2026-12-08','2026-12-08 07:00','2026-12-08 15:00'),
 ('t3','sch_6','p04','inst_lbj','cat_day','Day L','2026-12-08','2026-12-08 07:00','2026-12-08 15:00'),
 ('t4','sch_6','p13','inst_mhh','cat_night','Night M','2026-12-08','2026-12-08 23:00','2026-12-09 07:00'),
 ('t5','sch_6','p02','inst_mhh','cat_day','Day M','2026-12-09','2026-12-09 07:00','2026-12-09 15:00'),
 ('t6','sch_6',NULL,'inst_lbj','cat_day','Day L','2026-12-09','2026-12-09 07:00','2026-12-09 15:00'),
 ('t7','sch_6','p01','inst_lbj','cat_day','Day L','2026-12-10','2026-12-10 07:00','2026-12-10 15:00'),
 ('t8','sch_6','p13','inst_mhh','cat_night','Night M','2026-12-10','2026-12-10 23:00','2026-12-11 07:00');
-- a draft in the same interval: never shown
INSERT INTO "Schedule" ("id","intervalId","source","status","label") VALUES ('sch_draft','iv_6','IMPORT','DRAFT','Draft');
INSERT INTO "ScheduledShift" ("id","scheduleId","participantId","institutionId","categoryId","name","dutyDate","startsAt","endsAt") VALUES
 ('t9','sch_draft','p05','inst_mhh','cat_day','Secret Draft','2026-12-10','2026-12-10 07:00','2026-12-10 15:00');
-- an attendings group in the same system, with its own MHH (same short code)
INSERT INTO "Program" ("id","systemId","name","shortCode","timezone") VALUES ('prog_att','sys_prog_demo','Demo Attendings','DEMOATT','America/Chicago');
INSERT INTO "Institution" ("id","programId","name","shortCode","timezone") VALUES ('inst_att_mhh','prog_att','Memorial Hermann Hospital','MHH','America/Chicago');
INSERT INTO "Role" ("id","programId","name","level") VALUES ('role_att','prog_att','Attending',10);
INSERT INTO "ShiftCategory" ("id","programId","name","sortOrder","isNight") VALUES ('cat_att_day','prog_att','Day',0,false);
INSERT INTO "Participant" ("id","programId","firstName","lastName","email","calendarToken") VALUES ('pa1','prog_att','Morgan','Mills','mills@example.org','cal_pa1');
INSERT INTO "Interval" ("id","programId","name","startDate","endDate","status") VALUES ('iv_att','prog_att','Attending block A','2026-12-01','2026-12-31','PUBLISHED');
INSERT INTO "Assignment" ("id","programId","participantId","roleId","intervalId","startDate","endDate") VALUES ('as_pa1','prog_att','pa1','role_att','iv_att','2026-12-01','2026-12-31');
INSERT INTO "Schedule" ("id","intervalId","source","status","label") VALUES ('sch_att','iv_att','IMPORT','PUBLISHED','Attendings');
INSERT INTO "ScheduledShift" ("id","scheduleId","participantId","institutionId","categoryId","name","dutyDate","startsAt","endsAt") VALUES
 ('ta1','sch_att','pa1','inst_att_mhh','cat_att_day','Attending Day','2026-12-08','2026-12-08 07:00','2026-12-08 17:00');
-- another customer entirely: never shown
INSERT INTO "System" ("id","name","shortCode") VALUES ('sys_other','Other Health','OTHER');
INSERT INTO "Program" ("id","systemId","name","shortCode","timezone") VALUES ('prog_other','sys_other','Other EM','OTHEREM','America/Chicago');
INSERT INTO "Institution" ("id","programId","name","shortCode","timezone") VALUES ('inst_o','prog_other','Other MHH','MHH','America/Chicago');
INSERT INTO "Role" ("id","programId","name","level") VALUES ('role_o','prog_other','PGY-1',1);
INSERT INTO "ShiftCategory" ("id","programId","name","sortOrder","isNight") VALUES ('cat_o','prog_other','Day',0,false);
INSERT INTO "Participant" ("id","programId","firstName","lastName","email","calendarToken") VALUES ('po1','prog_other','Olive','Outsider','o@example.org','cal_po1');
INSERT INTO "Interval" ("id","programId","name","startDate","endDate","status") VALUES ('iv_o','prog_other','Other block','2026-12-01','2026-12-31','PUBLISHED');
INSERT INTO "Assignment" ("id","programId","participantId","roleId","intervalId","startDate","endDate") VALUES ('as_po1','prog_other','po1','role_o','iv_o','2026-12-01','2026-12-31');
INSERT INTO "Schedule" ("id","intervalId","source","status","label") VALUES ('sch_o','iv_o','IMPORT','PUBLISHED','Other');
INSERT INTO "ScheduledShift" ("id","scheduleId","participantId","institutionId","categoryId","name","dutyDate","startsAt","endsAt") VALUES
 ('to1','sch_o','po1','inst_o','cat_o','Outside Day','2026-12-08','2026-12-08 07:00','2026-12-08 15:00');
`;

(async () => {
  const sql = new Client({ connectionString: process.env.DATABASE_URL });
  await sql.connect();
  await sql.query(SETUP);
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const cal = () => p.getByTestId("calendar");
  const cell = (d) => cal().locator(`td[data-date="${d}"]`);
  const calText = () => cal().innerText();
  const settle = () => p.waitForLoadState("networkidle");

  // ── an administrator: the group, this month ──
  await signIn(p, BASE, "Pat Coordinator");
  ok(await p.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Calendar" }).isVisible(), "Calendar is in the admin menu");
  await p.goto(BASE + "/calendar"); await settle();
  ok((await p.getByTestId("range-title").innerText()) === "December 2026", "it opens on this month");
  let t = await calText();
  ok(t.includes("B. Brooks") && t.includes("Day M") && t.includes("Night M"), "the group's published shifts show");
  ok(!t.includes("Secret Draft"), "a draft schedule's shifts do not show");
  ok(!t.includes("Attending Day") && !t.includes("Outside Day"), "the group view shows only this group");
  ok((await cell("2026-12-09").locator("[data-open]").count()) === 1, "an open place shows as OPEN");
  ok(/^Showing \d+ of \d+ assigned shifts/.test(await p.getByTestId("summary").innerText()), "a summary counts the shifts shown");

  // ── the whole system ──
  await p.getByTestId("view-system").click(); await p.waitForURL(/view=system/); await settle();
  t = await calText();
  ok(t.includes("Attending Day") && t.includes("M. Mills"), "the whole-system view adds the attendings group");
  ok(!t.includes("Outside Day"), "another customer's shifts never show");
  ok((await p.locator("[data-testid^=site-]").count()) === 3, "MHH from both groups is one hospital (All, LBJ, MHH)");
  ok(await p.getByTestId("group-Demo Attendings").isVisible(), "groups can be filtered in the system view");
  ok((await cell("2026-12-08").locator('li[data-site="MHH"]').count()) >= 3, "attendings' and residents' MHH shifts are on the same hospital");

  // ── hospital ──
  await p.getByTestId("site-LBJ").click();
  t = await calText();
  ok(!(await cal().locator('li[data-site="MHH"]').count()) && t.includes("Day L"), "choosing LBJ shows the LBJ schedule only");
  ok(p.url().includes("site=LBJ"), "the filter is kept in the address");
  await p.getByTestId("site-all").click();

  // ── shift type and shift ──
  await p.getByTestId("cat-Night").click();
  ok(!(await cal().locator('li[data-shift="Night M"]').count()) && (await cal().locator('li[data-shift="Day M"]').count()) > 0, "turning Night off hides the nights");
  await p.getByTestId("cat-Night").click();
  ok((await cal().locator('li[data-shift="Night M"]').count()) > 0, "turning it back on shows them");
  await p.getByTestId("shift-picker").locator("summary").click();
  await p.getByTestId("shift-picker").getByLabel("Day L").check();
  ok((await cal().locator("li[data-shift]").count()) === (await cal().locator('li[data-shift="Day L"]').count()), "choosing one shift shows only that shift");
  await p.getByTestId("shift-picker").getByRole("button", { name: "All" }).click();
  await p.getByTestId("shift-picker").locator("summary").click();

  // ── roles, groups and people ──
  await p.getByTestId("role-picker").locator("summary").click();    // a dropdown of roles (25 Dec 2026)
  await p.getByTestId("role-picker").getByLabel("Attending", { exact: true }).check();
  t = await calText();
  ok(t.includes("M. Mills") && !t.includes("B. Brooks"), "choosing a role in the Roles dropdown shows only those people");
  ok(!(await cal().locator("[data-open]").count()), "open places are hidden while people are filtered");
  ok((await p.getByTestId("role-picker").locator("summary").innerText()).includes("Roles: Attending"), "the dropdown names the role chosen");
  await p.getByTestId("role-picker").getByRole("button", { name: "All" }).click();
  await p.getByTestId("role-picker").locator("summary").click();
  await p.getByTestId("group-Demo EM Residency").click();
  t = await calText();
  ok(t.includes("M. Mills") && !t.includes("B. Brooks"), "turning a group off hides its people");
  await p.getByTestId("group-Demo EM Residency").click();
  await p.getByTestId("people-picker").locator("summary").click();
  await p.getByTestId("people-picker").getByLabel("Search people").fill("brook");
  await p.getByTestId("people-picker").getByLabel(/Brooks, Blake/).check();
  await p.getByTestId("people-picker").locator("summary").click();
  const names = await cal().locator("[data-person]").evaluateAll((els) => [...new Set(els.map((e) => e.textContent))]);
  ok(names.length === 1 && names[0] === "B. Brooks", `only the chosen person shows (${names.join(", ")})`);
  await p.getByTestId("clear-filters").click();
  ok((await calText()).includes("M. Mills") && !(await p.getByTestId("clear-filters").count()), "Clear filters shows everyone again");

  // ── highlighting ──
  await cell("2026-12-08").getByRole("button", { name: "B. Brooks" }).click();
  ok((await cal().locator('[data-hl="1"]').count()) === 2 && (await cal().locator('[data-hl="1"]').first().innerText()) === "B. Brooks", "clicking a name highlights all of that person's shifts");
  ok(/B\. Brooks · 2 shifts/.test(await p.getByTestId("hl-chip").innerText()), "the highlight shows how many shifts they have");
  await p.getByTestId("highlight-picker").locator("summary").click();   // a dropdown of people (25 Dec 2026)
  await p.getByTestId("highlight-picker").getByLabel("Search highlight").fill("mills");
  await p.getByTestId("highlight-picker").getByLabel(/Mills, Morgan/).check();
  ok((await p.getByTestId("highlight-picker").getByLabel(/Brooks, Blake/).count()) === 0, "the Highlight dropdown's search narrows the names");
  await p.getByTestId("highlight-picker").getByLabel("Search highlight").fill("");
  ok(await p.getByTestId("highlight-picker").getByLabel(/Brooks, Blake/).isChecked(), "someone highlighted by clicking their name is ticked in the dropdown");
  await p.getByTestId("highlight-picker").locator("summary").click();
  ok((await p.getByTestId("hl-chip").count()) === 2, "a second person can be highlighted from the Highlight dropdown, in another colour");
  const colours = await cal().locator('[data-hl="1"]').evaluateAll((els) => new Set(els.map((e) => e.style.background)).size);
  ok(colours === 2, "each highlighted person has their own colour");
  await p.getByTestId("fade").check();
  const faded = await cal().locator("li.opacity-30").count(), lit = await cal().locator("li:not(.opacity-30)").count();
  ok(faded > 0 && lit === 3, `Fade everyone else dims the other shifts (${lit} left bright)`);

  // the address keeps it all
  await p.reload(); await settle();
  ok((await p.getByTestId("hl-chip").count()) === 2 && (await p.getByTestId("fade").isChecked()) && p.url().includes("view=system"), "reloading the page keeps the view, highlights and fade");

  // ── months ──
  await p.getByTestId("next").click(); await p.waitForURL(/m=2027-01/); await settle();
  ok((await p.getByTestId("range-title").innerText()) === "January 2027" && (await cell("2027-01-01").innerText()).includes("Night M"), "next month shows January's published shifts");
  ok((await p.getByTestId("hl-chip").count()) === 2 && /0 shifts/.test(await p.getByTestId("hl-chip").first().innerText()), "highlights carry over to the next month, even for someone with no shifts in it");
  await p.getByTestId("prev").click(); await p.waitForURL(/m=2026-12/); await settle();
  ok((await p.getByTestId("range-title").innerText()) === "December 2026", "previous month goes back");

  // ── intervals ──
  await p.getByTestId("mode-interval").click(); await p.waitForURL(/mode=interval/); await settle();
  const opts = await p.getByTestId("interval-select").locator("option").allInnerTexts();
  ok(opts.length === 2 && opts.some((o) => o.startsWith("Demo EM Residency: Block 6")) && opts.some((o) => o.startsWith("Demo Attendings: Attending block A")), "the interval list has each group's published intervals");
  ok((await p.getByTestId("summary").innerText()).includes("Block 6, Mon Dec 7 – Sun Jan 3"), "it opens on the interval under way");
  const dates = await cal().locator("td[data-date]").evaluateAll((els) => els.map((e) => e.dataset.date));
  ok(dates[0] === "2026-12-07" && dates[dates.length - 1] === "2027-01-03" && (await cell("2027-01-01").innerText()).includes("Night M"), "the interval's dates are shown, across the month boundary");
  await p.getByTestId("interval-select").selectOption({ label: opts.find((o) => o.startsWith("Demo Attendings"))});
  await p.waitForURL(/iv=iv_att/); await settle();
  ok((await p.getByTestId("summary").innerText()).includes("Attending block A, Tue Dec 1 – Thu Dec 31"), "choosing another interval shows its dates");

  // ── a resident ──
  await signIn(p, BASE, "Dr. Adams");
  await p.goto(BASE + "/calendar"); await settle();
  ok(/^(\/g\/[^/]+)?\/me$/.test(new URL(p.url()).pathname), "a resident cannot open the admin calendar (they go to their own page)");
  ok(await p.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Calendar" }).isVisible(), "residents have Calendar in their header");
  await p.getByTestId("see-calendar").click(); await p.waitForURL(/\/me\/calendar/); await settle();
  ok((await cal().locator('[data-hl="1"]').allInnerTexts()).every((x) => x === "A. Adams") && (await cal().locator('[data-hl="1"]').count()) >= 1, "from their page, the calendar opens with their own shifts highlighted");
  ok((await calText()).includes("B. Brooks"), "a resident sees everyone's published shifts in their group");
  await p.getByTestId("view-system").click(); await p.waitForURL(/view=system/); await settle();
  t = await calText();
  ok(t.includes("M. Mills") && !t.includes("Outside Day") && !t.includes("Secret Draft"), "a resident sees the whole system's published shifts, and nothing else");

  // ── phone ──
  const m = await b.newPage({ viewport: { width: 390, height: 844 } });
  m.on("pageerror", (e) => errors.push(e.message));
  await signIn(m, BASE, "Dr. Adams");
  await m.goto(BASE + "/me/calendar?view=group&mode=month&m=2026-12"); await m.waitForLoadState("networkidle");
  ok(await m.getByTestId("day-list").isVisible() && !(await m.getByTestId("calendar").isVisible()), "on a phone, the calendar is a list of days");
  ok((await m.getByTestId("day-list").innerText()).includes("Tue Dec 8"), "the list shows each day with shifts, with times");
  ok(!(await m.getByTestId("filters").isVisible()), "on a phone, the filters are folded away");
  await m.getByTestId("filters-toggle").click();
  ok(await m.getByTestId("filters").isVisible(), "Filters and highlights opens them");
  const over = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  ok(over <= 0, `nothing runs off the side on a phone (${over}px)`);

  ok(!errors.length, `no browser errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  console.log(`\n${passed} passed, ${failed} failed`);
  await b.close(); await sql.end();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
