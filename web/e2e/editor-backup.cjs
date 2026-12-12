// Moving backup (on-call) days in the hand editor (12 Dec 2026): to another person, to open, back from open, trading
// days, the backup rules checked after each move, and saved in the new draft.
//   npm run db:reset && node e2e/editor-backup.cjs        (one quick engine run; about 2 minutes)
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
  await require("./sign-in.cjs").signIn(p, BASE, "Pat Coordinator");
  await p.goto(BASE + "/intervals/iv_7?tab=schedule"); await p.waitForLoadState("networkidle");
  await p.locator('select[name="budget"]').selectOption("quick");
  await p.getByTestId("generate-card").getByRole("button", { name: "Generate schedule" }).click();
  await p.waitForURL(/\/schedules\/[^/?]+$/, { timeout: 240000 }); await p.waitForLoadState("networkidle");
  const sid = p.url().split("/").pop();
  await p.getByTestId("edit-by-hand").click(); await p.waitForURL(/\/edit$/); await p.waitForLoadState("networkidle");

  const settled = () => p.waitForFunction(() => !document.querySelector('[data-testid="editor-status"]').textContent.includes("Checking"), null, { timeout: 60000 });
  const changes = async () => +(await p.getByTestId("editor-bar").innerText()).match(/(\d+) changes?/)[1];
  const openBackup = async () => +(await p.getByTestId("open-backup").innerText()).match(/(\d+)/)[1];
  const cell = (pid, day) => p.locator(`tr[data-person="${pid}"] td[data-day="${day}"]`);
  const dismiss = async () => { if (await p.getByTestId("rule-warning").count()) await p.getByRole("button", { name: "Keep it for now" }).click(); };
  const people = await p.locator("tr[data-person]").evaluateAll((rs) => rs.map((r) => r.getAttribute("data-person")).filter((x) => x !== "open"));
  const bu = await p.locator('tr[data-person] [data-testid="backup-chip"]').count();
  ok(bu > 0, `backup days show as chips that can be moved (${bu})`);
  ok(!(await p.locator("text=not moved by the editor").count()), "no longer marked as not movable");
  const start = await openBackup();

  // find a day with a backup chip, its holder, and someone free that day (no shift, no backup)
  const findMove = async () => {
    for (let d = 0; d < 28; d++) for (const a of people) {
      if (!(await cell(a, d).locator('[data-testid="backup-chip"]').count())) continue;
      for (const z of people) if (z !== a && !(await cell(z, d).locator("button").count()) && !/VAC/.test(await cell(z, d).innerText())) return { d, a, z };
    }
  };
  const m = await findMove();
  ok(!!m, "found a backup day and someone free that day");

  // 1. to another person that day
  let c0 = await changes();
  await cell(m.a, m.d).locator('[data-testid="backup-chip"]').dragTo(cell(m.z, m.d)); await settled(); await dismiss();
  ok(await changes() === c0 + 1 && await cell(m.z, m.d).locator('[data-testid="backup-chip"]').count() === 1 && !(await cell(m.a, m.d).locator('[data-testid="backup-chip"]').count()),
    "a backup day dragged to someone free that day moves to them");
  ok(/backup on .* moved from .* to /.test(await p.locator("ol").last().innerText()), "the change is listed in words");

  // 2. to open, and 3. back from open to the first person
  await cell(m.z, m.d).locator('[data-testid="backup-chip"]').dragTo(p.locator(`tr[data-person="open"] td[data-day="${m.d}"]`)); await settled(); await dismiss();
  ok(await openBackup() === start + 1 && await p.locator(`tr[data-person="open"] td[data-day="${m.d}"] [data-testid="backup-chip"]`).count() === 1, "dropped on the open row: the backup day is open");
  await p.locator(`tr[data-person="open"] td[data-day="${m.d}"] [data-testid="backup-chip"]`).dragTo(cell(m.a, m.d)); await settled(); await dismiss();
  ok(await openBackup() === start && await cell(m.a, m.d).locator('[data-testid="backup-chip"]').count() === 1, "an open backup day given to someone");

  // 4. trade days: along the holder's own row onto another person's backup day of the same line
  let trade = null;
  for (let d2 = 0; d2 < 28 && !trade; d2++) {
    if (d2 === m.d) continue;
    for (const c of people) if (c !== m.a && await cell(c, d2).locator('[data-testid="backup-chip"]').count() && (await cell(c, d2).locator('[data-testid="backup-chip"]').innerText()) === (await cell(m.a, m.d).locator('[data-testid="backup-chip"]').innerText())
      && !(await cell(m.a, d2).locator("button").count())) { trade = { d2, c }; break; }
  }
  ok(!!trade, "found another backup day to trade with");
  c0 = await changes();
  await cell(m.a, m.d).locator('[data-testid="backup-chip"]').dragTo(cell(m.a, trade.d2)); await settled();
  const warned = await p.getByTestId("rule-warning").count();
  await dismiss();
  ok(await cell(m.a, trade.d2).locator('[data-testid="backup-chip"]').count() === 1 && await cell(trade.c, m.d).locator('[data-testid="backup-chip"]').count() === 1 && !(await cell(trade.c, trade.d2).locator('[data-testid="backup-chip"]').count()),
    "dragged along the row onto another person's backup day: the two trade days");
  ok(/traded backup/.test(await p.locator("ol").last().innerText()), `listed as a trade${warned ? " (it broke a rule; the warning came up)" : ""}`);

  // 5. the backup rules are checked: backup on someone working a clinical shift that day
  let hit = null;
  for (let d = 0; d < 28 && !hit; d++) for (const a of people) {
    if (!(await cell(a, d).locator('[data-testid="backup-chip"]').count())) continue;
    for (const z of people) if (z !== a && await cell(z, d).locator('[data-testid="chip"]').count() && !(await cell(z, d).locator('[data-testid="backup-chip"]').count())) { hit = { d, a, z }; break; }
    if (hit) break;
  }
  await cell(hit.a, hit.d).locator('[data-testid="backup-chip"]').dragTo(cell(hit.z, hit.d)); await settled();
  const w = await p.getByTestId("rule-warning").innerText().catch(() => "");
  ok(/This change breaks/.test(w), `backup on someone who works a shift that day breaks a backup rule: the warning names it ("${w.split("\n").slice(2, 4).join(": ")}")`);
  await p.getByRole("button", { name: "Undo this change" }).click(); await settled();
  ok(await cell(hit.a, hit.d).locator('[data-testid="backup-chip"]').count() === 1, "Undo this change puts it back");

  // 6. saved in the new draft
  await p.getByTestId("save-edit").click();
  await p.waitForURL((u) => !u.pathname.endsWith("/edit") && u.pathname.includes("/schedules/"), { timeout: 60000 }); await p.waitForLoadState("networkidle");
  const nid = p.url().split("?")[0].split("/").pop();
  ok(nid !== sid, "saved as a new draft");
  const q = async (id, pid, day) => (await sql.query(`SELECT count(*)::int AS n FROM "ScheduledShift" s JOIN "Schedule" sc ON sc.id = s."scheduleId" JOIN "Interval" i ON i.id = sc."intervalId"
    WHERE s."scheduleId" = $1 AND s.backup AND s."participantId" = $2 AND s."dutyDate" = i."startDate" + $3::int`, [id, pid, day])).rows[0].n;
  ok(await q(nid, m.a, trade.d2) === 1 && await q(nid, trade.c, m.d) === 1 && await q(nid, m.a, m.d) === 0, "the new draft has the traded backup days");
  ok(await q(sid, m.a, m.d) === 1, "the schedule it started from is unchanged");
  const total = async (id) => (await sql.query(`SELECT count(*)::int AS n FROM "ScheduledShift" WHERE "scheduleId" = $1 AND backup`, [id])).rows[0].n;
  ok(await total(nid) === await total(sid), "same number of backup days (places are kept; only who is on them changes)");

  ok(!errors.length, `no browser errors ${errors.slice(0, 2).join(" | ")}`);
  await b.close(); await sql.end();
  console.log(`\n${pass} passed, ${fails.length} failed`);
  process.exit(fails.length ? 1 : 0);
})();
