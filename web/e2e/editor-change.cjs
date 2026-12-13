// Double-click a shift in the hand editor to change it to any other shift that runs that day (12 Dec 2026).
//   npm run db:reset && node e2e/editor-change.cjs        (one quick engine run; about 2 minutes)
require("dotenv/config");
const { chromium } = require("playwright");
const { Client } = require("pg");
const BASE = process.env.BASE || "http://localhost:3000";
let pass = 0; const fails = [];
const ok = (cond, what) => { if (cond) { pass++; console.log("ok   " + what); } else { fails.push(what); console.log("FAIL " + what); } };

(async () => {
  const sql = new Client({ connectionString: process.env.DATABASE_URL });
  await sql.connect();
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1500, height: 950 } })).newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  await sql.query(`UPDATE "Shift" SET "maxParticipants" = 2 WHERE id = (SELECT id FROM "Shift" WHERE "programId" = 'prog_demo' AND name = 'Fast track' LIMIT 1)`);   // a shift with room
  await require("./sign-in.cjs").signIn(p, BASE, "Pat Coordinator");
  await p.goto(BASE + "/intervals/iv_7?tab=schedule"); await p.waitForLoadState("networkidle");
  await p.locator('select[name="budget"]').selectOption("quick");
  await p.getByTestId("generate-card").getByRole("button", { name: "Generate schedule" }).click();
  await p.waitForURL(/\/schedules\/[^/?]+$/, { timeout: 240000 }); await p.waitForLoadState("networkidle");
  const sid = p.url().split("/").pop();
  await p.getByTestId("edit-by-hand").click(); await p.waitForURL(/\/edit$/); await p.waitForLoadState("networkidle");
  const settled = () => p.waitForFunction(() => !document.querySelector('[data-testid="editor-status"]').textContent.includes("Checking"), null, { timeout: 60000 });
  const dismiss = async () => { if (await p.getByTestId("rule-warning").count()) await p.getByRole("button", { name: "Keep it for now" }).click(); };
  const cell = (pid, day) => p.locator(`tr[data-person="${pid}"] td[data-day="${day}"]`);
  const people = await p.locator("tr[data-person]").evaluateAll((rs) => rs.map((r) => r.getAttribute("data-person")).filter((x) => x !== "open"));
  ok(/Double-click/.test(await p.locator("main").innerText()), "the editor says shifts can be changed by double-clicking");

  // 1. double-click a shift: the list shows every shift that runs that day
  let pick = null;
  for (let d = 0; d < 28 && !pick; d++) for (const pid of people) {
    if (!(await cell(pid, d).locator('[data-testid="chip"]').count())) continue;
    await cell(pid, d).locator('[data-testid="chip"]').dblclick();
    const opts = p.getByTestId("shift-option");
    const n = await opts.count();
    const choices = [];
    for (let i = 0; i < n; i++) { const t = await opts.nth(i).innerText(); if (!(await opts.nth(i).isDisabled()) && !/current/.test(t)) choices.push({ i, t, name: await opts.nth(i).getAttribute("data-shift") }); }
    if (n >= 3 && choices.length) { pick = { d, pid, n, choices, current: await cell(pid, d).locator('[data-testid="chip"]').innerText() }; break; }
    await p.keyboard.press("Escape");
  }
  ok(!!pick, `double-clicking a shift opens a list of the shifts that run that day (${pick?.n} listed)`);
  ok(/current/.test(await p.getByTestId("shift-picker").innerText()) && await p.getByTestId("shift-option-off").count() === 1, "the list marks the current shift and offers taking them off that day");
  const target = pick.choices[0];
  const changes0 = +(await p.getByTestId("editor-bar").innerText()).match(/(\d+) changes?/)[1];
  await p.getByTestId("shift-option").nth(target.i).click(); await settled(); await dismiss();
  ok(!(await p.getByTestId("shift-picker").count()), "choosing one closes the list");
  ok(+(await p.getByTestId("editor-bar").innerText()).match(/(\d+) changes?/)[1] === changes0 + 1, "it counts as one change");
  const now = await cell(pick.pid, pick.d).locator('[data-testid="chip"]').innerText();
  ok(now !== pick.current, `the person now has the new shift (${pick.current} → ${now})`);
  ok(/changed from .* to .* on /.test(await p.locator("ol").last().innerText()), `listed in words ("${(await p.locator("ol li").last().innerText()).slice(0, 110)}")`);

  // 1b. a full shift: swap with the person on it
  await cell(pick.pid, pick.d).locator('[data-testid="chip"]').dblclick();
  const sw = p.getByTestId("shift-swap").first();
  ok(await sw.count() === 1, "a full shift offers to swap with the person on it");
  const swapShift = await sw.getAttribute("data-shift"), swapText = await sw.innerText();
  await sw.click(); await settled(); await dismiss();
  ok(/Swapped .* with .*'s /.test(await p.locator("ol li").last().innerText()), `swapping is listed ("${swapText}" on ${swapShift}: "${(await p.locator("ol li").last().innerText()).slice(0, 100)}")`);
  await p.getByRole("button", { name: "Undo", exact: true }).click(); await settled();

  // 2. Escape closes the list without changing anything
  await cell(pick.pid, pick.d).locator('[data-testid="chip"]').dblclick();
  await p.keyboard.press("Escape");
  ok(!(await p.getByTestId("shift-picker").count()) && +(await p.getByTestId("editor-bar").innerText()).match(/(\d+) changes?/)[1] === changes0 + 1, "Escape closes the list, nothing changes");

  // 3. off that day
  await cell(pick.pid, pick.d).locator('[data-testid="chip"]').dblclick();
  await p.getByTestId("shift-option-off").click(); await settled(); await dismiss();
  ok(!(await cell(pick.pid, pick.d).locator('[data-testid="chip"]').count()), "\"Off this day\" takes them off");

  // 4. double-click an empty day: give them a shift
  await cell(pick.pid, pick.d).dblclick();
  ok(await p.getByTestId("shift-picker").isVisible() && !(await p.getByTestId("shift-option-off").count()), "double-clicking an empty day opens the list too (no \"off\" choice)");
  const free = p.getByTestId("shift-option").filter({ hasNot: p.locator("[disabled]") });
  const enabled = [];
  for (let i = 0; i < await p.getByTestId("shift-option").count(); i++) if (!(await p.getByTestId("shift-option").nth(i).isDisabled())) enabled.push(i);
  await p.getByTestId("shift-option").nth(enabled[0]).click(); await settled(); await dismiss();
  ok(await cell(pick.pid, pick.d).locator('[data-testid="chip"]').count() === 1, "a shift is given on an empty day");
  const finalCode = await cell(pick.pid, pick.d).locator('[data-testid="chip"]').innerText();

  // 5. saved in the new draft, with the right number of places (an unneeded open place is not kept)
  await p.getByTestId("save-edit").click();
  await p.waitForURL((u) => !u.pathname.endsWith("/edit") && u.pathname.includes("/schedules/"), { timeout: 60000 }); await p.waitForLoadState("networkidle");
  const nid = p.url().split("?")[0].split("/").pop();
  ok(nid !== sid && /Saved as/.test(decodeURIComponent(p.url())), "saved as a new draft");
  const theirs = (await sql.query(`SELECT s.name FROM "ScheduledShift" s JOIN "Schedule" sc ON sc.id = s."scheduleId" JOIN "Interval" i ON i.id = sc."intervalId"
    WHERE s."scheduleId" = $1 AND NOT s.backup AND s."participantId" = $2 AND s."dutyDate" = i."startDate" + $3::int`, [nid, pick.pid, pick.d])).rows;
  ok(theirs.length === 1, `the new draft has them on one shift that day (${theirs.map((x) => x.name).join(", ")}; shown as ${finalCode})`);
  const over = (await sql.query(`SELECT count(*)::int AS n FROM (SELECT s.name, s."dutyDate", count(*) FILTER (WHERE s."participantId" IS NOT NULL) AS c, max(sh."maxParticipants") AS mx
    FROM "ScheduledShift" s LEFT JOIN "Shift" sh ON sh.id = s."shiftId" WHERE s."scheduleId" = $1 AND NOT s.backup AND s."specialStaffingShiftId" IS NULL GROUP BY s.name, s."dutyDate", s."startsAt") x WHERE x.mx IS NOT NULL AND x.c > x.mx`, [nid])).rows[0].n;
  ok(over === 0, "no shift has more people than its maximum (special staffing days set their own)");

  ok(!errors.length, `no browser errors ${errors.slice(0, 2).join(" | ")}`);
  await b.close(); await sql.end();
  console.log(`\n${pass} passed, ${fails.length} failed`);
  process.exit(fails.length ? 1 : 0);
})();
