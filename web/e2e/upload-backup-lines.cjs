// Uploading an edited schedule when the program has two backup lines on different days (as at UTHouston: one at MHH on
// Tue/Thu/Fri/Sat/Sun, one at LBJ on Mon/Wed). Cadence's "By person" sheet marks both as "BU"; a BU moved in the file must
// land on the line that runs that day. Also: a shift given to two people names them both in the refusal.
//   npm run db:reset && node e2e/upload-backup-lines.cjs        (changes the demo data; about 2 minutes)
const { chromium } = require("playwright");
const ExcelJS = require("exceljs");
const { Client } = require("pg");
require("dotenv/config");
const BASE = process.env.BASE || "http://localhost:3000";
let pass = 0; const fails = [];
const ok = (cond, what) => { if (cond) { pass++; console.log("ok   " + what); } else { fails.push(what); console.log("FAIL " + what); } };

(async () => {
  const pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect();
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("changes data: localhost only");
  // the demo's one backup line becomes Mon + Wed only; a second line, at LBJ, takes the other days
  await pg.query(`update "Shift" set "daysOfWeek" = '{0,2}' where id = 's_bk'`);
  await pg.query(`insert into "Shift" (id, "programId", "institutionId", "categoryId", name, "startMinute", "durationMinutes", "daysOfWeek", "countsAsPreviousDay", "minParticipants", "maxParticipants", active, "isBackup", "backupRules", "backupRulesText")
                  select 's_bk2', "programId", 'inst_lbj', "categoryId", 'LBJ Backup', "startMinute", "durationMinutes", '{1,3,4,5,6}', "countsAsPreviousDay", "minParticipants", "maxParticipants", active, true, "backupRules", "backupRulesText" from "Shift" where id = 's_bk'`);
  await pg.query(`insert into "ShiftRole" ("shiftId", "roleId", eligible, "requiredCount") select 's_bk2', "roleId", eligible, "requiredCount" from "ShiftRole" where "shiftId" = 's_bk'`);

  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1500, height: 950 } })).newPage();
  const go = async (path) => { await p.goto(BASE + path); await p.waitForLoadState("networkidle"); };
  await require("./sign-in.cjs").signIn(p, BASE, "Pat Coordinator");
  await go("/intervals/iv_7?tab=schedule");
  await p.locator('select[name="budget"]').selectOption("quick");
  await p.getByTestId("generate-card").getByRole("button", { name: "Generate schedule" }).click();
  await p.waitForURL(/\/schedules\/[^/?]+$/, { timeout: 300000 }); await p.waitForLoadState("networkidle");
  const R1 = p.url().replace(BASE, "").split("?")[0], sid1 = R1.split("/").pop();
  const lines = (await pg.query(`select "shiftId", count(*)::int n from "ScheduledShift" where "scheduleId" = $1 and backup and "participantId" is not null group by 1`, [sid1])).rows;
  ok(lines.length === 2 && lines.every((l) => l.n > 0), `the run has backup on both lines (${lines.map((l) => `${l.shiftId}: ${l.n}`).join(", ")})`);

  const original = Buffer.from(await (await p.request.get(BASE + R1 + "/xlsx")).body());
  const load = async (buf) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); return wb; };
  const save = async (wb) => Buffer.from(await wb.xlsx.writeBuffer());
  const per = (await load(original)).getWorksheet("By person");
  const people = [];
  per.eachRow((row, rn) => { const v = row.getCell(1).value, r = row.getCell(2).value; if (rn > 4 && typeof v === "string" && v.includes(", ") && r) people.push({ rn, name: v }); });
  const val = (ws, rn, d) => { const v = ws.getRow(rn).getCell(6 + d).value; return v == null ? "" : String(v); };
  const weekday = (d) => (d + 0) % 7;                                    // iv_7 starts on a Monday: day 0 is a Monday
  const upload = async (name, buf) => {
    await go(R1);
    const box = p.locator('[data-testid="upload-edited"]');
    if (!(await box.getAttribute("open"))) await box.locator("summary").click();
    await box.locator('input[type="file"]').setInputFiles({ name, mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: buf });
    const before = p.url();
    await box.getByRole("button", { name: "Upload and check" }).click();
    await p.waitForFunction((u) => location.href !== u && /[?&](notice|error)=/.test(location.search), before, { timeout: 60000 });
    const u = new URL(p.url());
    return { url: u.pathname, notice: u.searchParams.get("notice") ?? "", error: u.searchParams.get("error") ?? "" };
  };

  // move one BU on a Monday (the first line) and one on a Thursday (the LBJ line) to someone who already takes backup
  // (so their role may) and is free that day; whether it then keeps every backup rule does not matter here
  const buDays = (x) => Array.from({ length: 28 }, (_, k) => k).filter((k) => val(per, x.rn, k) === "BU");
  const free = (x, k) => k < 0 || k > 27 || !val(per, x.rn, k);
  const pickMove = (wd, avoid) => {
    for (let d = 0; d < 28; d++) {
      if (weekday(d) !== wd) continue;
      const A = people.find((x) => val(per, x.rn, d) === "BU");
      const C = A && people.find((x) => x !== A && !avoid.includes(x) && buDays(x).length > 0 && !buDays(x).includes(d) && free(x, d));
      if (C) return { d, A, C };
    }
    return null;
  };
  const mon = pickMove(0, []), thu = pickMove(3, mon ? [mon.C, mon.A] : []);
  ok(mon && thu, `found a Monday and a Thursday backup day to move (${mon && `${mon.A.name} -> ${mon.C.name}, day ${mon.d + 1}`}; ${thu && `${thu.A.name} -> ${thu.C.name}, day ${thu.d + 1}`})`);
  const wb = await load(original), ws = wb.getWorksheet("By person");
  for (const m of [mon, thu]) { ws.getRow(m.A.rn).getCell(6 + m.d).value = null; ws.getRow(m.C.rn).getCell(6 + m.d).value = "BU"; }
  const r = await upload("two-lines.xlsx", await save(wb));
  ok(!r.error && /4 changes/.test(r.notice), `the upload is read, with the 4 backup changes (${r.error || r.notice.slice(0, 100)})`);
  if (!r.error) {
    const sid = r.url.split("/").pop();
    const on = async (d) => (await pg.query(`select s."shiftId", x."lastName" || ', ' || x."firstName" who from "ScheduledShift" s join "Participant" x on x.id = s."participantId" where s."scheduleId" = $1 and s.backup and s."dutyDate" = date '2027-01-04' + $2::int`, [sid, d])).rows;
    const m = await on(mon.d), t = await on(thu.d);
    ok(m.length === 1 && m[0].shiftId === "s_bk" && m[0].who === mon.C.name, `Monday's BU went to ${mon.C.name} on the Monday line (${JSON.stringify(m)})`);
    ok(t.length === 1 && t[0].shiftId === "s_bk2" && t[0].who === thu.C.name, `Thursday's BU went to ${thu.C.name} on the LBJ line (${JSON.stringify(t)})`);
    await go(r.url);
    const notes = (await p.getByTestId("upload-notes").count()) ? await p.getByTestId("upload-notes").innerText() : "";
    ok(!/backup days of .* were kept|more than one backup line/.test(notes), "the backup days are not left as they were, and no BU is unreadable");
  }

  // a shift given to two people: refused, naming both
  {
    let pick = null;
    for (let d = 0; d < 28 && !pick; d++) {
      const busy = people.find((x) => /^[A-Z]/.test(val(per, x.rn, d)) && !["BU", "VAC"].includes(val(per, x.rn, d)) && !/^GP/.test(val(per, x.rn, d)));
      const idle = people.find((x) => !val(per, x.rn, d));
      if (busy && idle) pick = { d, busy, idle, code: val(per, busy.rn, d) };
    }
    const wb2 = await load(original), ws2 = wb2.getWorksheet("By person");
    ws2.getRow(pick.idle.rn).getCell(6 + pick.d).value = pick.code;
    const r2 = await upload("double.xlsx", await save(wb2));
    ok(/has 2 people \(.+ and .+\) but takes only 1/.test(r2.error) && r2.error.includes(pick.busy.name) && r2.error.includes(pick.idle.name),
      `two people on a one-person shift is refused, naming both (${r2.error.slice(0, 160)})`);
  }

  await b.close(); await pg.end();
  console.log(`\n${pass} passed, ${fails.length} failed`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
