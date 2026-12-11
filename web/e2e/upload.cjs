// Publishing a schedule that was downloaded, edited in Excel and uploaded again, in a real browser.
//   npm run db:reset && node e2e/upload.cjs        (app running on BASE; the engine on the same machine; about 2 minutes)
// The workbook is edited with ExcelJS the way a person would in Excel: a code changed in a cell of "By person", a name in
// "By shift", a line of the CSV.
const { chromium } = require("playwright");
const ExcelJS = require("exceljs");
const { Client } = require("pg");
require("dotenv/config");
const BASE = process.env.BASE || "http://localhost:3000";
let pass = 0; const fails = [];
const ok = (cond, what) => { if (cond) { pass++; console.log("ok   " + what); } else { fails.push(what); console.log("FAIL " + what); } };

(async () => {
  const pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect();
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1500, height: 950 } });
  const p = await ctx.newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  const go = async (path) => { await p.goto(BASE + path); await p.waitForLoadState("networkidle"); };
  const text = () => p.locator("body").innerText();
  await require("./sign-in.cjs").signIn(p, BASE, "Pat Coordinator");

  // a quick schedule to download
  await go("/intervals/iv_7?tab=schedule");
  await p.locator('select[name="budget"]').selectOption("quick");
  await p.getByTestId("generate-card").getByRole("button", { name: "Generate schedule" }).click();
  await p.waitForURL(/\/schedules\/[^/?]+$/, { timeout: 240000 }); await p.waitForLoadState("networkidle");
  const R1 = p.url().replace(BASE, "").split("?")[0];
  const label1 = (await p.locator("h1").innerText()).split("·")[1].replace(/Draft.*$/s, "").trim();
  const download = async (path, kind) => Buffer.from(await (await p.request.get(BASE + path + "/" + kind)).body());
  const original = await download(R1, "xlsx");
  ok(original.length > 1000, `the schedule (${label1}) downloads as an Excel workbook`);

  const load = async (buf) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf); return wb; };
  const save = async (wb) => Buffer.from(await wb.xlsx.writeBuffer());
  const wb0 = await load(original);
  const per = wb0.getWorksheet("By person");
  // people rows: "Last, First" in column 1 with a role in column 2; dates from column 6
  const people = [];
  per.eachRow((row, rn) => { const v = row.getCell(1).value, r = row.getCell(2).value; if (rn > 4 && typeof v === "string" && v.includes(", ") && r) people.push({ rn, name: v }); });
  const codes = new Map();                            // code -> shift name, from the key under the grid
  per.eachRow((row) => { const a = row.getCell(1).value, c = row.getCell(2).value; if (typeof a === "string" && typeof c === "string" && / · .* · \d\d:\d\d/.test(c)) codes.set(a, c.split(" · ")[0]); });
  const cellOf = (ws, rn, day) => ws.getRow(rn).getCell(6 + day);
  const val = (c) => (c.value == null ? "" : String(c.value));
  const isCode = (v) => codes.has(v);
  ok(people.length >= 10 && codes.size >= 5, `the By person sheet has ${people.length} people and ${codes.size} shift codes`);

  const upload = async (where, name, buf, base) => {
    await go(where);
    const box = p.locator(where.includes("/schedules/") ? '[data-testid="upload-edited"]' : '[data-testid="upload-schedule"]');
    if (!(await box.getAttribute("open"))) await box.locator("summary").click();
    if (base) await box.locator('select[name="base"]').selectOption({ label: base });
    await box.locator('input[type="file"]').setInputFiles({ name, mimeType: name.endsWith(".csv") ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer: buf });
    const before = p.url();
    await box.getByRole("button", { name: "Upload and check" }).click();
    await p.waitForFunction((u) => location.href !== u && /[?&](notice|error)=/.test(location.search), before, { timeout: 60000 });
    await p.waitForLoadState("networkidle");
    return { url: p.url().replace(BASE, ""), notice: decodeURIComponent((p.url().match(/notice=([^&#]*)/) ?? [])[1] ?? "").replace(/\+/g, " "), error: decodeURIComponent((p.url().match(/error=([^&#]*)/) ?? [])[1] ?? "").replace(/\+/g, " ") };
  };
  const count = async () => +(await pg.query(`select count(*) from "Schedule" where "intervalId"='iv_7'`)).rows[0].count;

  // ── 1. swap two people's shifts on one day in "By person": find one swap that breaks nothing and one that does ──
  let clean = null, broken = null, tries = 0;
  for (let d = 0; d < 28 && !(clean && broken) && tries < 14; d++) {
    const on = people.filter((x) => isCode(val(cellOf(per, x.rn, d))));
    for (let i = 0; i + 1 < on.length && !(clean && broken) && tries < 14; i++) {
      const A = on[i], B = on[i + 1], a = val(cellOf(per, A.rn, d)), z = val(cellOf(per, B.rn, d));
      if (a === z) continue;
      const wb = await load(original), ws = wb.getWorksheet("By person");
      cellOf(ws, A.rn, d).value = z; cellOf(ws, B.rn, d).value = a;
      tries++;
      const r = await upload(R1, "Block 7 edited.xlsx", await save(wb));
      if (r.error) { console.log("     (refused: " + r.error.slice(0, 120) + ")"); continue; }
      const swap = { A, B, a, z, d, url: r.url.split("?")[0], notice: r.notice };
      if (/No hard rule is broken/.test(r.notice)) { if (!clean) clean = swap; }
      else if (!broken) broken = swap;
    }
  }
  ok(clean && broken, `found a swap that breaks no hard rule (${clean && `${clean.A.name} ${clean.a} <-> ${clean.B.name} ${clean.z}`}) and one that breaks one, in ${tries} uploads`);

  // the clean one: a new draft, every change listed, the original untouched
  await go(clean.url);
  ok(/\(uploaded( \d+)?\)/.test(await p.locator("h1").innerText()) && (await p.getByTestId("schedule-status").innerText()) === "Draft", "the upload is saved as a new draft, labelled (uploaded)");
  ok(/Saved Block 7 edited\.xlsx as .*a new draft \(4 changes from/.test(clean.notice), `the notice says what was saved (${clean.notice.slice(0, 110)}…)`);
  const en = await p.getByTestId("edited-notice").innerText();
  ok(en.includes("Uploaded from Block 7 edited.xlsx") && en.includes("4 changes"), "the schedule says it was uploaded, from which file, with how many changes");
  await p.getByText("What changed").click();
  const changed = await p.locator("details ol").first().innerText();
  ok(changed.includes(clean.A.name) && changed.includes(clean.B.name) && changed.split("\n").length === 4 && /off .*\n?.*now on/s.test(changed), `the changes are listed person by person:\n       ${changed.replace(/\n/g, "\n       ")}`);
  const again = await load(await download(R1, "xlsx"));
  const sameAsBefore = people.every((x) => Array.from({ length: 28 }, (_, d) => val(cellOf(again.getWorksheet("By person"), x.rn, d)) === val(cellOf(per, x.rn, d))).every(Boolean));
  ok(sameAsBefore, "the schedule it was downloaded from is unchanged");
  const mine = await load(await download(clean.url, "xlsx")), mp = mine.getWorksheet("By person");
  ok(val(cellOf(mp, clean.A.rn, clean.d)) === clean.z && val(cellOf(mp, clean.B.rn, clean.d)) === clean.a, "downloading the new draft gives back the edited workbook (the swap is in it)");
  // publish it
  const tick = p.getByTestId("publish-card").getByRole("checkbox");
  if (await tick.count()) await tick.check();
  await p.getByTestId("publish-card").getByRole("button", { name: "Publish schedule" }).click();
  await p.waitForFunction(() => /[?&](notice|error)=/.test(location.search), null, { timeout: 30000 }); await p.waitForLoadState("networkidle");
  ok((await p.getByTestId("schedule-status").innerText()) === "Published", "the uploaded schedule publishes like any other");
  const pub = await pg.query(`select count(*) from "ScheduledShift" s join "Participant" x on x.id=s."participantId" where s."scheduleId"=$1 and s."dutyDate"=date '2027-01-04' + $2::int and x."lastName" || ', ' || x."firstName" = $3 and s.backup=false`, [clean.url.split("/").pop(), clean.d, clean.A.name]);
  ok(+pub.rows[0].count >= 1, `${clean.A.name} is on the published schedule that day, on the shift given in the file`);

  // the breaking one: saved as a draft, the broken rule shown, and publishing stops on a hard-stop list first (since 9 Dec 2026)
  await go(broken.url);
  ok(/It breaks \d+ hard rule/.test(broken.notice) && await p.getByTestId("hard-stop").count() === 1 && (await p.getByTestId("hard-stop-list").locator("li").count()) > 0,
    `an upload that breaks a hard rule is saved as a draft, and publishing it goes through the hard stop (${broken.notice.slice(-70)})`);

  // ── a workbook saved again by another program (here openpyxl, which writes the cell notes with full paths, as some
  //    spreadsheet programs do; the first Excel reader used could not open such files) ──
  {
    const fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "resave-"));
    const wb = await load(original), ws = wb.getWorksheet("By person");
    cellOf(ws, clean.A.rn, clean.d).value = clean.z; cellOf(ws, clean.B.rn, clean.d).value = clean.a;
    fs.writeFileSync(path.join(dir, "in.xlsx"), await save(wb));
    execFileSync("python3", ["-c", "import openpyxl,sys; w=openpyxl.load_workbook(sys.argv[1]); w.save(sys.argv[2])", path.join(dir, "in.xlsx"), path.join(dir, "out.xlsx")]);
    const r = await upload(R1, "saved-elsewhere.xlsx", fs.readFileSync(path.join(dir, "out.xlsx")));
    ok(!r.error && /4 changes from/.test(r.notice), `a workbook saved again by another spreadsheet program is read (${r.error || r.notice.slice(0, 80)})`);
  }

  // ── 2. refused, with nothing saved ──
  let n0 = await count();
  let r = await upload(R1, "same.xlsx", original);
  ok(/is the same as/.test(r.error) && (await count()) === n0, "an unchanged file is refused: nobody's shifts changed");

  {
    const wb = await load(original), ws = wb.getWorksheet("By person"), bs = wb.getWorksheet("By shift");
    cellOf(ws, clean.A.rn, clean.d).value = clean.z; cellOf(ws, clean.B.rn, clean.d).value = clean.a;
    // a different change on "By shift": the first name in the first filled cell replaced with someone else's
    let done = false;
    bs.eachRow((row, rn) => { if (done || rn < 5) return; for (let c = 4; c < 32 && !done; c++) { const v = val(row.getCell(c)); if (v && v !== "·" && v !== "OPEN" && !v.includes("\n")) { const other = people.find((x) => !x.name.startsWith(v)); row.getCell(c).value = other.name.split(", ")[0]; done = true; } } });
    n0 = await count();
    r = await upload(R1, "both.xlsx", await save(wb));
    ok(/were both changed, differently/.test(r.error) && (await count()) === n0, "a file whose two sheets were changed differently is refused, saying which sheets");
  }
  {
    // a shift on a day it does not run: Day M is not on Wednesdays (6 Jan 2027 is day 2)
    const code = [...codes.entries()].find(([, name]) => name === "Day M")?.[0];
    const free = people.find((x) => !val(cellOf(per, x.rn, 2)));
    const wb = await load(original), ws = wb.getWorksheet("By person");
    cellOf(ws, free.rn, 2).value = code;
    n0 = await count();
    r = await upload(R1, "wednesday.xlsx", await save(wb));
    ok(code && /that shift does not run that day/.test(r.error) && r.error.includes(free.name) && (await count()) === n0, `a shift put on a day it does not run is refused, naming who and what (${r.error.slice(0, 110)}…)`);
  }
  {
    // two people on a shift that takes one
    let pick = null;
    for (let d = 0; d < 28 && !pick; d++) {
      const busy = people.find((x) => isCode(val(cellOf(per, x.rn, d))));
      const free = people.find((x) => !val(cellOf(per, x.rn, d)));
      if (busy && free) pick = { d, code: val(cellOf(per, busy.rn, d)), free };
    }
    const wb = await load(original), ws = wb.getWorksheet("By person");
    cellOf(ws, pick.free.rn, pick.d).value = pick.code;
    n0 = await count();
    r = await upload(R1, "two.xlsx", await save(wb));
    ok(/has 2 people \(.+ and .+\) but takes only 1/.test(r.error) && (await count()) === n0, `more people on a shift than it takes is refused (${r.error.slice(0, 100)}…)`);
  }
  r = await upload(R1, "notes.txt", Buffer.from("hello"));
  ok(/Upload an Excel workbook/.test(r.error), "a file that is not a spreadsheet is refused");

  // ── backup days: moved in the file, they move in the schedule ──
  {
    const buCells = [];
    for (let d = 0; d < 28; d++) for (const x of people) if (val(cellOf(per, x.rn, d)) === "BU") buCells.push({ d, A: x });
    ok(buCells.length >= 20, `the By person sheet marks ${buCells.length} backup days with BU`);
    const backupOn = async (url, d) => (await pg.query(`select x."lastName" || ', ' || x."firstName" as who from "ScheduledShift" s left join "Participant" x on x.id=s."participantId" where s."scheduleId"=$1 and s.backup and s."dutyDate"=date '2027-01-04' + $2::int`, [url.split("/").pop(), d])).rows.map((r) => r.who);
    let good = null, bad = null, n = 0;
    for (const { d, A } of buCells) {
      if (good || n >= 20) break;
      // someone who already takes backup (so their role may), with fewer than 3 days of it, none within 4 days, and free that day and the days around it
      const buDays = (x) => Array.from({ length: 28 }, (_, k) => k).filter((k) => val(cellOf(per, x.rn, k)) === "BU");
      const free = (x, k) => k < 0 || k > 27 || !val(cellOf(per, x.rn, k));
      const night = (x, k) => k >= 0 && /^N/.test(val(cellOf(per, x.rn, k)));
      const C = people.find((x) => x !== A && buDays(x).length > 0 && buDays(x).length < 3 && buDays(x).every((k) => Math.abs(k - d) > 3) && !night(x, d - 1) && free(x, d) && free(x, d + 1)) ?? null;
      if (!C) continue;
      const wb = await load(original), ws = wb.getWorksheet("By person");
      cellOf(ws, A.rn, d).value = null; cellOf(ws, C.rn, d).value = "BU";
      n++;
      const r = await upload(R1, "backup.xlsx", await save(wb));
      if (r.error) { console.log("     (refused: " + r.error.slice(0, 120) + ")"); continue; }
      const m = { d, A, C, url: r.url.split("?")[0], notice: r.notice };
      if (/No hard rule is broken/.test(r.notice)) good ??= m; else bad ??= m;
    }
    ok(good, `a BU moved from one person to another on "By person" is read (${good && `${good.A.name} -> ${good.C.name}, day ${good.d + 1}`}), in ${n} uploads`);
    if (good) {
      await go(good.url); await p.getByText("What changed").click();
      const ch = await p.locator("details ol").first().innerText();
      ok(/2 changes/.test(good.notice) && ch.includes(`${good.A.name}: off Backup`) && ch.includes(`${good.C.name}: now on Backup`), `... listed as a change to backup:\n       ${ch.replace(/\n/g, "\n       ")}`);
      const who = await backupOn(good.url, good.d);
      ok(who.length === 1 && who[0] === good.C.name, `... and the new draft has ${good.C.name} on backup that day (was ${good.A.name})`);
      ok(JSON.stringify(await backupOn(R1, good.d)) === JSON.stringify([good.A.name]), "... while the run it came from still has the original person");
      // the same move made on "By shift": the backup line's cell
      const wb = await load(original), bs = wb.getWorksheet("By shift");
      let changedCell = false;
      bs.eachRow((row) => { if (!changedCell && val(row.getCell(1)) === "Backup" && val(row.getCell(3)) === "Backup") { const c = row.getCell(4 + good.d); if (val(c)) { c.value = good.C.name.split(", ").reverse().join(" "); changedCell = true; } } });
      const r = await upload(R1, "backup-by-shift.xlsx", await save(wb));
      const who2 = r.error ? [] : await backupOn(r.url.split("?")[0], good.d);
      ok(changedCell && /2 changes/.test(r.notice) && who2[0] === good.C.name, `... and the same move made on the "By shift" sheet's backup line (${r.error || r.notice.slice(0, 70)})`);
      // two people on one backup day
      const wb2 = await load(original), ws2 = wb2.getWorksheet("By person");
      cellOf(ws2, good.C.rn, good.d).value = "BU";
      n0 = await count();
      const r2 = await upload(R1, "two-backup.xlsx", await save(wb2));
      ok(/2 people, only 1 needed/.test(r2.error) && (await count()) === n0, `two people on backup the same day is refused (${r2.error.slice(0, 90)}…)`);
    }
    // a backup move that breaks a backup rule: one person on backup three days running
    {
      const X = good.C, wb = await load(original), ws = wb.getWorksheet("By person");
      let d0 = -1;
      for (let d = 0; d + 2 < 28 && d0 < 0; d++) if ([0, 1, 2].every((k) => !isCode(val(cellOf(ws, X.rn, d + k))) && !/VAC|off/.test(val(cellOf(ws, X.rn, d + k))))) d0 = d;
      for (let k = 0; k < 3; k++) { for (const y of people) if (val(cellOf(ws, y.rn, d0 + k)) === "BU") cellOf(ws, y.rn, d0 + k).value = null; cellOf(ws, X.rn, d0 + k).value = "BU"; }
      const r = await upload(R1, "backup-3-days.xlsx", await save(wb));
      await go(r.url.split("?")[0]);
      const body = await p.locator("body").innerText();
      ok(!r.error && /It breaks \d+ hard rule/.test(r.notice) && await p.getByTestId("hard-stop").count() === 1 && new RegExp(`${X.name.split(", ")[1]} ${X.name.split(", ")[0]}|${X.name}`).test(body) && /Backup/.test(body),
        `${X.name} on backup three days running is saved as a draft, the backup rule shown, and publishing goes through the hard stop (${r.error || r.notice.slice(-90)})`);
    }
  }

  // ── a list with no backup days at all keeps the run's backup days ──
  {
    const csv = (await download(R1, "csv")).toString("utf8").split("\r\n").filter((l) => !l.includes("Backup (on call)"));
    const date = `2027-01-${String(4 + clean.d).padStart(2, "0")}`, quote = (s) => (/[",]/.test(s) ? `"${s}"` : s);
    const ia = csv.findIndex((l) => l.startsWith(date) && l.includes(quote(clean.A.name)));
    const ib = csv.findIndex((l) => l.startsWith(date) && l.includes(quote(clean.B.name)));
    csv[ia] = csv[ia].replace(quote(clean.A.name), "@@"); csv[ib] = csv[ib].replace(quote(clean.B.name), quote(clean.A.name)); csv[ia] = csv[ia].replace("@@", quote(clean.B.name));
    // one more change so it is not the same as an earlier upload: the first open-able shift of someone else left open
    const r = await upload(R1, "no-backup.csv", Buffer.from(csv.join("\r\n")));
    if (r.error) console.log("     " + r.error.slice(0, 150));
    await go(r.url.split("?")[0]);
    const notes = r.error ? "" : await p.getByTestId("upload-notes").innerText();
    ok(/4 changes/.test(r.notice) && notes.includes("The file has no backup days, so the backup days of Run 1 were kept"), "a CSV with the backup rows taken out keeps the run's backup days, and says so");
  }

  // ── 3. the CSV download, edited and uploaded from the interval's Schedule tab, the run worked out from the file ──
  {
    const csv = (await download(R1, "csv")).toString("utf8").split("\r\n");
    const head = csv[0].split(","), iD = head.indexOf("Date"), iP = head.indexOf("Participant");
    const date = `2027-01-${String(4 + clean.d).padStart(2, "0")}`;
    const quote = (s) => (/[",]/.test(s) ? `"${s}"` : s);
    const ia = csv.findIndex((l) => l.startsWith(date) && l.includes(quote(clean.A.name)) && !l.includes("Backup"));
    const ib = csv.findIndex((l) => l.startsWith(date) && l.includes(quote(clean.B.name)) && !l.includes("Backup"));
    csv[ia] = csv[ia].replace(quote(clean.A.name), "@@"); csv[ib] = csv[ib].replace(quote(clean.B.name), quote(clean.A.name)); csv[ia] = csv[ia].replace("@@", quote(clean.B.name));
    void iD; void iP;
    const file = Buffer.from(csv.join("\r\n"));
    r = await upload("/intervals/iv_7?tab=schedule", "Block 7.csv", file);
    ok(/is the same as .*\(uploaded/.test(r.error), `a CSV with the same swap, uploaded from the Schedule tab, is matched to the uploaded draft it equals, and refused as unchanged (${r.error.slice(0, 70)}…)`);
    r = await upload("/intervals/iv_7?tab=schedule", "Block 7.csv", file, label1);
    await go(r.url.split("?")[0]);
    const en2 = await p.getByTestId("edited-notice").innerText();
    ok(/\(uploaded \d+\)/.test(await p.locator("h1").innerText()) && en2.includes("Block 7.csv") && en2.includes("4 changes"), `with "Downloaded from: ${label1}" chosen, the CSV is saved with the same 4 changes (${r.notice.slice(0, 80)}…)`);
    ok(await p.locator(`a[href="${R1}"]`).count() >= 1, "... and links to that run");
  }
  // ── 4. the workbook uploaded from the Schedule tab: the run named in its title is used ──
  {
    const wb = await load(original), ws = wb.getWorksheet("By person");
    cellOf(ws, clean.A.rn, clean.d).value = clean.z; cellOf(ws, clean.B.rn, clean.d).value = clean.a;
    r = await upload("/intervals/iv_7?tab=schedule", "title.xlsx", await save(wb));
    ok(/4 changes from/.test(r.notice) && r.notice.includes(label1), `an Excel file from the Schedule tab is compared with the run named in its title (${label1})`);
  }

  await b.close(); await pg.end();
  console.log(`\n${pass} passed, ${fails.length} failed`);
  if (errors.length) console.log("BROWSER ERRORS:\n" + errors.join("\n"));
  process.exit(fails.length || errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
