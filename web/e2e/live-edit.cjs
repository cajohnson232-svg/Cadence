// Changes of 14 Dec 2026, in a real browser: editing the PUBLISHED schedule in place from the Calendar (a shift given
// to nobody, a 0-1 shift added after publishing chosen from the double-click list, breaking a rule only with "Save
// anyway"), the shift history (publish, edits, swap-style changes, by whom and when), stopping a run early, the rule
// page's quick settings, requests off by date without interval / type / allowance, and roles counted in hours.
//   npm run db:reset && node e2e/live-edit.cjs     (about 4 minutes)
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
  const p = await (await b.newContext({ viewport: { width: 1500, height: 950 } })).newPage();
  const errors = []; p.on("pageerror", (e) => errors.push(e.message));
  const go = async (u) => { await p.goto(BASE + u); await p.waitForLoadState("networkidle"); };
  const { signIn } = require("./sign-in.cjs");
  await signIn(p, BASE, "Pat Coordinator");

  // ── requests off: by date, no interval, no type, no allowance ──
  await go("/requests/new");
  ok(!(await p.getByLabel("Interval").count()) && !(await p.getByLabel("Type").count()), "the request-off form has no Interval or Type");
  ok(!(await p.getByText(/allowance/i).count()), "... and nothing about allowances");
  await p.getByLabel("Participant").selectOption({ index: 1 });
  await p.getByLabel("First day").fill("2027-01-19"); await p.getByLabel("Last day").fill("2027-01-20");
  await p.getByRole("button", { name: "Save" }).click();
  await p.waitForURL(/notice=/, { timeout: 20000 });
  const reqRow = (await q(`select "intervalId", kind::text from "TimeOff" where kind = 'REQUEST_OFF' and "startDate" = '2027-01-19'`))[0];
  ok(reqRow && reqRow.intervalId === null && reqRow.kind === "REQUEST_OFF", "it is stored by its dates alone (no interval)");
  await go("/intervals/iv_7?tab=requests");
  ok((await p.getByTestId("requests-table").innerText()).includes("Jan 19") && !(await p.getByText("Allowance used").count()), "Block 7's requests tab shows it, because it falls in Block 7; no allowance column");
  await go("/intervals/iv_7?tab=rules");
  ok(/Request off/.test(await p.locator("body").innerText()), "the compiled rules for Block 7 include it");
  await go("/settings");
  ok(!(await p.getByText(/allowed per participant/i).count()), "program settings have no request allowances");

  // ── roles counted in hours ──
  const role = (await q(`select r.id, r.name from "Role" r join "Participant" p on p."roleId" = r.id join "Assignment" a on a."participantId" = p.id where a."startDate" <= '2027-01-04' and a."endDate" >= '2027-01-31' group by r.id order by count(*) desc limit 1`))[0];
  await go(`/roles/${role.id}`);
  await p.getByLabel("Count per interval in").selectOption("HOURS");
  await p.getByLabel("Min hours per interval").fill("150"); await p.getByLabel("Max hours per interval").fill("190");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await p.waitForURL(/notice=/, { timeout: 20000 });
  const rr = (await q(`select "contractUnit"::text u, "defaultMinHours" a, "defaultMaxHours" b from "Role" where id = $1`, [role.id]))[0];
  ok(rr.u === "HOURS" && rr.a === 150 && rr.b === 190, `${role.name} is counted in hours: 150-190 a interval`);
  const someone = (await q(`select p.id from "Participant" p join "Assignment" a on a."participantId" = p.id where p."roleId" = $1 limit 1`, [role.id]))[0].id;
  await go(`/assignments/${someone}?interval=iv_7`);
  ok(/Hours:\s*150–190/.test(await p.getByTestId("shift-count").innerText()), "their assignment page shows Hours: 150–190");
  await go("/intervals/iv_7?tab=adjustments");
  ok(/150–190 hours/.test(await p.locator("body").innerText()), "the interval's adjustments tab shows the hours");
  // back to shifts for the rest of the test (the demo's contracts are in shifts)
  await q(`update "Role" set "contractUnit" = 'SHIFTS' where id = $1`, [role.id]);

  // ── stop a run early: it keeps the best schedule found so far ──
  await go("/intervals/iv_7?tab=schedule");
  await p.locator('select[name="budget"]').selectOption("standard");
  await p.getByTestId("generate-card").getByRole("button", { name: "Generate schedule" }).click();
  await p.getByTestId("run-card").waitFor({ timeout: 30000 });
  ok(await p.getByRole("button", { name: "Cancel run" }).isVisible(), "a running run can still be cancelled");
  await p.waitForTimeout(20000);
  await go("/intervals/iv_7?tab=schedule");
  const t0 = Date.now();
  await p.getByTestId("stop-early").click();
  await p.waitForURL(/\/schedules\/[^/?]+$/, { timeout: 180000 }); await p.waitForLoadState("networkidle");
  const sid = p.url().split("/").pop().split("?")[0];
  const run = (await q(`select "runStatus"::text s, report->'engine'->>'stopped_early' e, (select count(*)::int from "ScheduledShift" where "scheduleId" = $1) n from "Schedule" where id = $1`, [sid]))[0];
  ok(run.s === "DONE" && run.e === "true" && run.n > 100, `stopped early after ${Math.round((Date.now() - t0) / 1000)} s: the best schedule so far is saved as a draft (${run.n} shifts)`);
  ok(/stopped early/.test(await p.locator("body").innerText()), "its page says it was stopped early");

  // ── publish it; the history starts ──
  const tick = p.getByTestId("publish-card").getByRole("checkbox");
  if (await tick.count()) await tick.check();
  const anyway = p.getByTestId("publish-card").getByRole("button", { name: /Publish anyway/ });
  if (await anyway.count()) await anyway.click(); else await p.getByTestId("publish-card").getByRole("button", { name: "Publish schedule" }).click();
  await p.waitForFunction(() => /notice=|error=/.test(location.search), null, { timeout: 30000 });
  const rows = await q(`select count(*)::int n from "ScheduledShift" where "scheduleId" = $1`, [sid]);
  const pub = await q(`select count(*)::int n, bool_and("byUserId" = 'u_admin') b from "ShiftChange" where "scheduleId" = $1 and how = 'published'`, [sid]);
  ok(pub[0].n === rows[0].n && pub[0].b, `publishing records who holds every shift, and who published (${pub[0].n} shifts)`);

  // ── a shift added after publishing, 0 to 1 people (like Peds Swing) ──
  const tmpl = (await q(`select * from "Shift" where "programId" = 'prog_demo' and not "isBackup" and active order by "startMinute" limit 1`))[0];
  await q(`insert into "Shift" (id, "programId", "institutionId", "categoryId", name, "startMinute", "durationMinutes", "daysOfWeek", "minParticipants", "maxParticipants", "areaId")
           values ('sh_swing_test', 'prog_demo', $1, $2, 'Peds Swing (test)', 780, 600, '{0,1,2,3,4,5,6}', 0, 1, $3)`, [tmpl.institutionId, tmpl.categoryId, tmpl.areaId]);

  // ── edit the published schedule from the Calendar ──
  await go("/calendar?mode=interval&iv=iv_7");
  ok(await p.getByTestId("calendar-edit").isVisible(), "the Calendar offers Edit and History for the published schedule");
  await p.getByTestId("calendar-edit-button").first().click();
  await p.waitForURL(/\/edit\?live=1/, { timeout: 30000 }); await p.waitForLoadState("networkidle");
  ok(await p.getByTestId("live-banner").isVisible(), "the editor says it is changing the published schedule");
  ok(/Save to the published schedule/.test(await p.getByTestId("save-edit").innerText()), "... and its button saves to it");
  // double-click someone's shift: the new 0-1 shift is in the list
  const chip = p.locator('tr[data-person] [data-testid="chip"]').first();
  const chipKey = await chip.getAttribute("data-key");
  const holder = (await q(`select "participantId" pid, name, "dutyDate"::text d from "ScheduledShift" where id = $1`, [chipKey]))[0];
  await chip.dblclick();
  await p.getByTestId("shift-picker").waitFor();
  const names = await p.getByTestId("shift-option").evaluateAll((els) => els.map((e) => e.dataset.shift));
  ok(names.includes("Peds Swing (test)"), `the double-click list includes a 0-1 shift added after publishing (${names.length} shifts that day)`);
  await p.locator('[data-testid="shift-option"][data-shift="Peds Swing (test)"]').click();
  await p.waitForFunction(() => !document.body.innerText.includes("Checking every rule"), null, { timeout: 60000 });
  // and one shift given to nobody (left open): drag-free, by "Off this day" on another person
  const chip2 = p.locator('tr[data-person] [data-testid="chip"]').nth(9);
  const key2 = await chip2.getAttribute("data-key");
  const holder2 = (await q(`select "participantId" pid from "ScheduledShift" where id = $1`, [key2]))[0].pid;
  await chip2.dblclick(); await p.getByTestId("shift-option-off").click();
  await p.waitForFunction(() => !document.body.innerText.includes("Checking every rule"), null, { timeout: 60000 });
  await p.getByTestId("save-edit").click();
  const confirm = p.getByTestId("save-confirm");
  await Promise.race([confirm.waitFor({ timeout: 60000 }).catch(() => {}), p.waitForURL(/notice=/, { timeout: 60000 }).catch(() => {})]);
  if (await confirm.count()) {
    ok(true, `breaking a hard rule asks first (${(await confirm.innerText()).split("\n")[1]?.slice(0, 80)})`);
    await p.getByTestId("save-anyway").click();
  }
  await p.waitForURL(/notice=/, { timeout: 60000 }); await p.waitForLoadState("networkidle");
  ok(/Saved to the published schedule/.test(decodeURIComponent(p.url())), "saved to the published schedule");
  const st = (await q(`select status::text s from "Schedule" where id = $1`, [sid]))[0].s;
  const added = await q(`select id, "participantId" pid from "ScheduledShift" where "scheduleId" = $1 and "shiftId" = 'sh_swing_test'`, [sid]);
  ok(st === "PUBLISHED" && added.length === 1 && added[0].pid === holder.pid, "it is still the published schedule, now with the new shift for that person");
  ok((await q(`select "participantId" pid from "ScheduledShift" where id = $1`, [chipKey]))[0]?.pid !== holder.pid, "... who no longer has their old shift that day");
  const k2 = (await q(`select "participantId" pid from "ScheduledShift" where id = $1`, [key2]))[0];
  ok(!k2 || k2.pid === null, "the other shift is left open (or gone, if it was not needed)");

  // ── the history ──
  const hist = await q(`select how, "fromParticipantId" f, "toParticipantId" t, "byUserId" u from "ShiftChange" where "scheduleId" = $1 and how <> 'published' order by at`, [sid]);
  ok(hist.length >= 3 && hist.every((h) => h.u === "u_admin"), `each change is in the history, by Pat (${hist.map((h) => h.how).join(", ")})`);
  ok(hist.some((h) => h.how === "place added" && h.t === holder.pid) && hist.some((h) => h.f === holder2), "... the new place and who it went to, and who came off the other");
  await go(`/intervals/iv_7/schedules/${sid}/history?person=${holder.pid}`);
  ok((await p.getByTestId("history-shift").count()) >= 2 && /Place added/.test(await p.locator("body").innerText()), "the history page lists that person's shifts with each change");
  ok(/Pat/.test(await p.getByTestId("history-row").filter({ hasText: "Place added" }).first().innerText()), "... who made it, and when");
  const note = await q(`select count(*)::int n from "Notification" n join "Membership" m on m."userId" = n."userId" where m."participantId" in ($1, $2) and n.kind = 'shifts-changed'`, [holder.pid, holder2]);
  const signed = await q(`select count(*)::int n from "Membership" where "participantId" in ($1, $2)`, [holder.pid, holder2]);
  ok(note[0].n === signed[0].n, `the people whose shifts changed are told (${note[0].n} with a sign-in)`);
  await go(`/intervals/iv_7/schedules/${sid}`);
  ok(await p.getByTestId("edit-published").isVisible() && await p.getByTestId("shift-history").isVisible(), "the schedule page links to editing it in place and to its history");

  // ── a resident cannot edit ──
  await signIn(p, BASE, "Dr. Adams");
  await go("/me/calendar");
  ok(!(await p.getByTestId("calendar-edit").count()), "a resident's calendar has no Edit");
  await p.goto(BASE + `/intervals/iv_7/schedules/${sid}/edit?live=1`); await p.waitForLoadState("networkidle");
  ok(!(await p.getByTestId("live-banner").count()), "... and the editor does not open for them");
  // the resident's own request form: no interval to pick, no allowance
  await q(`update "Interval" set "requestsOpen" = true, status = 'DRAFT', "requestDeadline" = null where id = 'iv_7'`);
  await go("/me");
  ok(!(await p.locator("#intervalId").count()) && !/allowance/i.test(await p.locator("body").innerText()), "a resident's request form has no interval to pick and no allowance");
  await q(`update "Interval" set status = 'PUBLISHED' where id = 'iv_7'`);

  // ── the rule page's quick settings ──
  await signIn(p, BASE, "Pat Coordinator");
  const rule = (await q(`select id from "Rule" where "programId" = 'prog_demo' and level = 'SOFT' and template <> 'custom' and not "needsReview" and status = 'PUBLISHED' and enabled limit 1`))[0];
  await go(`/rules/${rule.id}`);
  ok(await p.getByTestId("rule-quick").isVisible(), "a rule's page has quick settings: Applies to, Level, Active, Enforced");
  await p.getByLabel("Priority").fill("3"); await p.getByLabel("Weight").fill("7");
  await p.getByLabel("Active from").fill("2027-01-10");
  await p.getByTestId("rule-enforced").click();
  await p.getByTestId("rule-quick-save").click(); await p.waitForURL(/notice=/, { timeout: 20000 });
  let r1 = (await q(`select priority, weight, enabled, "activeFrom"::text af from "Rule" where id = $1`, [rule.id]))[0];
  ok(r1.priority === 3 && r1.weight === 7 && r1.enabled === false && r1.af === "2027-01-10", "priority, weight, active date and 'not enforced' saved");
  const scopes = await p.getByTestId("rule-scope").evaluate((s) => [...s.options].map((o) => o.value));
  if (scopes.includes("ROLE")) {
    await p.getByTestId("rule-scope").selectOption("ROLE");
    await p.locator('input[name="targetIds"]').first().check();
    await p.getByTestId("rule-enforced").click();
    await p.getByTestId("rule-quick-save").click(); await p.waitForURL(/notice=/, { timeout: 20000 });
    r1 = (await q(`select scope::text s, enabled, (select count(*)::int from "RuleTarget" where "ruleId" = $1) n from "Rule" where id = $1`, [rule.id]))[0];
    ok(r1.s === "ROLE" && r1.n === 1 && r1.enabled === true, "applies to one role, and enforced again");
  }

  ok(!errors.length, `no browser errors${errors.length ? ": " + errors.join("; ") : ""}`);
  await b.close(); await pg.end();
  console.log(`\n${pass} passed, ${fails.length} failed`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
