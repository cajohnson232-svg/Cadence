// Import people from a spreadsheet: a two-tab workbook (made up here, with the usual mess: blank rows, "Last, First",
// mixed-case emails, phone formats, a missing email, a repeated email, someone already in the group, a header row
// repeated down the sheet), the preview, a new role, adding, and that no sign-ins or notifications are made.
//   npm run db:reset && node e2e/import.cjs
require("dotenv/config");
const { chromium } = require("playwright");
const { Client } = require("pg");
const ExcelJS = require("exceljs");
const { signIn } = require("./sign-in.cjs");
const BASE = process.env.BASE || "http://localhost:3000";

let passed = 0, failed = 0;
const ok = (cond, what) => { if (cond) { passed++; console.log("ok  ", what); } else { failed++; console.log("FAIL", what); } };

(async () => {
  const file = "/tmp/cadence-roster-test.xlsx";
  const wb = new ExcelJS.Workbook();
  const a = wb.addWorksheet("Attendings");
  [["Faculty", "Cell", "Email"], ["Quill, Harper", "817-301-8323", "Harper.A.Quill@Hospital.org"], [], ["Ruiz, Mateo", "(706) 350-1956", "mateo.ruiz@hospital.org"],
   ["Stone, David J.", "1 (713) 208 9360", "david.stone@hospital.org"], ["O'Neal, Bryn", "", "bryn.oneal@hospital.org"], ["Van Dyke, Lee", "713-555-0100", ""],
   ["Twice, Terry", "713-555-0101", "MATEO.RUIZ@hospital.org"], ["Adams, Avery", "713-555-0102", "adams@example.org"], ["Cher", "713-555-0103", "cher@hospital.org"]].forEach((r) => a.addRow(r));
  const r = wb.addWorksheet("Residents");
  [["First Name", "Last Name", "Email", "Phone Number"], ["Uma", "Underwood", "uma@hospital.org", "7135550200"], ["First Name", "Last Name", "Email", "Phone Number"],
   ["Vic", "Vance", "vic@hospital.org", "713.555.0201"]].forEach((x) => r.addRow(x));
  await wb.xlsx.writeFile(file);

  const sql = new Client({ connectionString: process.env.DATABASE_URL });
  await sql.connect();
  const count = async (q) => Number((await sql.query(q)).rows[0].n);
  const before = { users: await count(`SELECT count(*) n FROM "User"`), members: await count(`SELECT count(*) n FROM "Membership"`), notes: await count(`SELECT count(*) n FROM "Notification"`) };

  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1300, height: 1000 } });
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));

  await signIn(p, BASE, "Pat Coordinator");
  await p.goto(BASE + "/participants");
  await p.getByRole("link", { name: "Import from a spreadsheet" }).click();
  await p.waitForURL(/\/import\/people/);
  ok(true, "Participants has Import from a spreadsheet");

  // a file that isn't a roster
  await p.getByLabel("Excel workbook (.xlsx) or .csv").setInputFiles({ name: "notes.csv", mimeType: "text/csv", buffer: Buffer.from("Shift,Date\nDay,1/1\n") });
  await p.getByRole("button", { name: "Read the list" }).click();
  await p.getByRole("alert").filter({ hasText: "No list of people" }).waitFor();
  ok(true, "a file with no name and email columns is refused, saying what it needs");

  await p.getByLabel("Excel workbook (.xlsx) or .csv").setInputFiles(file);
  await p.getByRole("button", { name: /Read/ }).click();
  await p.getByTestId("preview").waitFor();
  ok(await p.getByTestId("tab-Attendings").isVisible() && await p.getByTestId("tab-Residents").isVisible(), "both tabs are offered");
  const sum = await p.getByTestId("preview-summary").innerText();
  ok(sum.includes("5 people found") && sum.includes("“Faculty”, “Email”, “Cell”") && sum.includes("1 already in Demo EM Residency will be skipped"), `the summary counts people, names the columns and the person already here (${sum})`);
  const probs = await p.getByTestId("problems").innerText();
  ok(probs.includes("Row 7 (Van Dyke, Lee): there is no email address") && probs.includes("Row 8 (Twice, Terry): the same email is on row 4") && probs.includes("Row 10 (Cher): the name needs a first and a last name"),
    "rows that can't be used are listed with the reason");
  const table = await p.getByTestId("preview").locator("tbody").innerText();
  ok(table.includes("harper.a.quill@hospital.org") && table.includes("706-350-1956") && table.includes("713-208-9360") && table.includes("David J.\tStone"), "emails are lower-cased, phones tidied, names split");

  await p.getByTestId("tab-Residents").click();
  ok((await p.getByTestId("preview-summary").innerText()).startsWith("2 people found") && !(await p.getByTestId("problems").count()), "the Residents tab: two people, the repeated header row ignored");
  await p.getByTestId("tab-Attendings").click();

  // add as a new role
  await p.getByLabel("Role", { exact: true }).selectOption("new");
  await p.getByRole("button", { name: "Add 4 people" }).click();
  await p.getByRole("alert").filter({ hasText: "Type a name for the new role" }).waitFor();
  ok(true, "a new role needs a name");
  ok((await p.getByLabel("Role", { exact: true }).inputValue()) === "new", "after that message, the Role list still says New role");
  await p.getByLabel("New role's name").fill("Attending");
  await p.getByRole("button", { name: "Add 4 people" }).click();
  await p.waitForURL(/\/participants\?notice=/);
  const notice = decodeURIComponent(p.url());
  ok(notice.includes("4 people were added as Attending") && notice.includes("No sign-ins were made and nobody was notified"), "the notice says who was added, and that no sign-ins or notifications were made");

  const rows = (await sql.query(`SELECT p."firstName", p."lastName", p.email, p.phone, r.name role, r.level, p."calendarToken" FROM "Participant" p JOIN "Role" r ON r.id = p."roleId" WHERE r.name = 'Attending' ORDER BY p."lastName"`)).rows;
  ok(rows.length === 4 && rows.every((x) => x.role === "Attending"), "4 participants were added with the new role");
  ok(rows.find((x) => x.lastName === "Quill").email === "harper.a.quill@hospital.org" && rows.find((x) => x.lastName === "O'Neal").phone === null, "emails and empty phones are stored as shown");
  ok(rows[0].level === 4 && new Set(rows.map((x) => x.calendarToken)).size === 4 && rows.every((x) => x.calendarToken.length >= 30), "the new role ranks above the others, and everyone has their own calendar link secret");
  ok(await count(`SELECT count(*) n FROM "User"`) === before.users && await count(`SELECT count(*) n FROM "Membership"`) === before.members, "no sign-ins were made");
  ok(await count(`SELECT count(*) n FROM "Notification"`) === before.notes, "nobody was notified");
  ok(await count(`SELECT count(*) n FROM "AuditLog" WHERE action = 'import' AND entity = 'Participant'`) === 1, "the import is in the audit log");

  // again: everyone is already here; the existing role can be chosen
  await p.goto(BASE + "/import/people");
  await p.getByLabel("Excel workbook (.xlsx) or .csv").setInputFiles(file);
  await p.getByRole("button", { name: "Read the list" }).click();
  await p.getByTestId("preview").waitFor();
  ok((await p.getByTestId("preview-summary").innerText()).includes("5 already in Demo EM Residency will be skipped") && await p.getByRole("button", { name: "Nobody new to add" }).isDisabled(), "importing the same list again adds nobody");
  ok((await p.getByLabel("Role", { exact: true }).locator("option").allInnerTexts()).includes("Attending"), "the new role is offered next time");

  // pasted rows
  await p.getByText("Or paste rows from a spreadsheet").click();
  await p.getByLabel("Excel workbook (.xlsx) or .csv").setInputFiles([]);
  await p.getByLabel("Pasted rows").fill("Name\tEmail\tCell\nWren Yates\twren@hospital.org\t713 555 0300\n");
  await p.getByRole("button", { name: /Read/ }).click();
  await p.getByText("found in the pasted rows").waitFor();
  await p.getByLabel("Role", { exact: true }).selectOption({ label: "PGY-2" });
  await p.getByRole("button", { name: "Add 1 person" }).click();
  await p.waitForURL(/\/participants\?notice=/);
  const wren = (await sql.query(`SELECT p."firstName", p."lastName", p.phone, r.name FROM "Participant" p JOIN "Role" r ON r.id=p."roleId" WHERE email='wren@hospital.org'`)).rows[0];
  ok(wren && wren.firstName === "Wren" && wren.lastName === "Yates" && wren.phone === "713-555-0300" && wren.name === "PGY-2", "pasted rows work, with an existing role");

  // residents cannot import
  await signIn(p, BASE, "Dr. Adams");
  await p.goto(BASE + "/import/people");
  ok(new URL(p.url()).pathname === "/me", "a resident cannot open the import");

  ok(!errors.length, `no browser errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  console.log(`\n${passed} passed, ${failed} failed`);
  await b.close(); await sql.end();
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
