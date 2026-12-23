// Class equity in a real browser (23 Dec 2026): the Equity Dashboard's standard deviation columns, the spreadsheet view
// (dates, four tabs, one participant with a drop-down) and its Excel download.
//   npm run db:reset && node e2e/fixtures/equity-history.cjs && node e2e/equity-table.cjs
const { chromium } = require("playwright");
const ExcelJS = require("exceljs");
require("dotenv/config");
const BASE = process.env.BASE || "http://localhost:3000";
let pass = 0; const fails = [];
const ok = (cond, what) => { if (cond) { pass++; console.log("ok   " + what); } else { fails.push(what); console.log("FAIL " + what); } };

(async () => {
  require("child_process").execFileSync("node", ["e2e/fixtures/equity-history.cjs"], { stdio: "ignore" });
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 950 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errors = []; p.on("pageerror", (e) => errors.push(e.message));
  const go = async (u) => { await p.goto(BASE + u); await p.waitForLoadState("networkidle"); };
  const { signIn } = require("./sign-in.cjs");
  await signIn(p, BASE, "Pat Coordinator");

  // ── the dashboard: SD and the ±1 SD range ──
  await go("/equity");
  await p.getByTestId("equity-person").selectOption({ label: "Adams, Avery (class of 2027)" });
  await p.getByRole("button", { name: "Show" }).click();
  await p.getByTestId("equity-report").waitFor();
  const heads = await p.getByTestId("equity-types").locator("thead th").allInnerTexts();
  ok(heads.some((h) => /1 SD/i.test(h)) && heads.some((h) => /MEAN ± 1 SD/i.test(h)), `the dashboard has 1 SD and Mean ± 1 SD columns (${heads.join(" | ")})`);
  const sd = await p.getByTestId("type-line").filter({ has: p.locator("td", { hasText: /^Night$/ }) }).getByTestId("cohort-sd").innerText();
  ok(/^±\d+\.\d%/.test(sd) && /shifts/.test(sd), `nights: ${sd.replace(/\n/g, " ")}`);
  ok(await p.getByTestId("sd-note").isVisible(), "a line says what 1 SD means");
  ok(await p.locator("[data-outside='1']").count() > 0, "a share outside the range is marked");
  ok(await p.getByTestId("equity-table-link").isVisible(), "a link to the spreadsheet view");

  // ── the spreadsheet view ──
  await p.getByTestId("equity-table-link").getByRole("link").click();
  await p.waitForURL(/\/equity\/table/);
  ok(/\/g\/demo\/equity\/table/.test(p.url()), `in the group's address: ${new URL(p.url()).pathname}`);
  await p.getByTestId("table-from").fill("2026-08-17");
  await p.getByTestId("table-to").fill("2026-11-08");
  await p.getByRole("button", { name: "Show" }).click();
  await p.waitForURL(/from=2026-08-17/);
  await p.getByTestId("table-type").waitFor();
  ok(/804 shifts/.test(await p.getByTestId("table-span").innerText()), `the dates chosen: ${(await p.getByTestId("table-span").innerText()).split(".")[0]}`);
  const classes = await p.getByTestId("class-head").allInnerTexts();
  ok(classes.length === 3 && /2027/.test(classes[0]) && /2029/.test(classes[2]), `classes in order: ${classes.map((c) => c.split(" (")[0]).join(", ")}`);
  const names = await p.locator("[data-testid=person-row][data-class='2028']").evaluateAll((rs) => rs.map((r) => r.dataset.name));
  ok(names.length === 6 && names.every((n, i) => i === 0 || names[i - 1].localeCompare(n) <= 0), `alphabetical within the class of 2028: ${names.join("; ")}`);
  ok(await p.locator("[data-testid=stat-sd][data-class='2027']").count() === 1 && await p.locator("[data-testid=stat-lo]").count() === 3, "each class: mean, 1 SD, mean − 1 SD, mean + 1 SD");
  const cols = await p.getByTestId("table-type").locator("thead tr").first().locator("th").allInnerTexts();
  ok(["Day", "Evening", "Swing", "Night"].every((c) => cols.some((h) => h.toUpperCase() === c.toUpperCase())), "shift type columns");
  ok(await p.locator("[data-testid=cell-pct][data-outside='1']").count() > 0, "shares outside their class's range are shaded");
  await p.screenshot({ path: "/tmp/eq-type.png", fullPage: false });

  await p.getByTestId("tab-place").click();
  await p.getByTestId("table-place").waitFor();
  const insts = await p.getByTestId("table-place").locator("thead tr").first().locator("th").allInnerTexts();
  ok(insts.some((h) => /LBJ/.test(h)) && insts.some((h) => /MHH|Memorial/i.test(h)), "by shift at each institution: institutions above their shifts");
  ok(/from=2026-08-17/.test(p.url()), "the dates are kept from tab to tab");
  await p.screenshot({ path: "/tmp/eq-place.png", fullPage: false });
  await p.getByTestId("tab-institution").click();
  await p.getByTestId("table-institution").waitFor();
  ok(await p.getByTestId("table-institution").locator("[data-testid=person-row]").count() === 18, "by institution: everyone");

  await p.getByTestId("tab-person").click();
  await p.getByTestId("table-person").waitFor();
  await p.getByTestId("table-person").selectOption({ label: "Iyer, Indra" });
  await p.getByTestId("person-form").getByRole("button", { name: "Show" }).click();
  await p.getByTestId("person-record").waitFor();
  const total = Number(await p.getByTestId("person-total").innerText());
  ok(total > 20 && await p.getByTestId("person-shift").count() === total, `one participant: ${total} shifts, each listed`);
  ok(await p.locator("[data-testid=person-line][data-kind=type]").count() === 4 && await p.locator("[data-testid=person-line][data-kind=place]").count() > 5, "their numbers by type, institution and shift, with the class's");
  await p.screenshot({ path: "/tmp/eq-person.png", fullPage: false });

  // ── the Excel download ──
  const [dl] = await Promise.all([p.waitForEvent("download"), p.getByTestId("table-xlsx").click()]);
  const file = await dl.path();
  const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(file);
  ok(/\.xlsx$/.test(dl.suggestedFilename()) && wb.worksheets.slice(0, 4).map((w) => w.name).join("|") === "By shift type|By shift at institution|By institution|One participant", `the download: ${dl.suggestedFilename()}`);
  ok(String(wb.getWorksheet("One participant").getCell("B3").value).startsWith("Iyer, Indra"), "its One participant tab opens on the person being looked at");
  ok(wb.getWorksheet("All shifts").rowCount === 3 + 804, "All shifts holds the 804 shifts in the dates");

  // a From after the Through
  await go("/equity/table?from=2026-12-01&to=2026-11-01");
  ok(await p.getByText("The From date is after the Through date").isVisible(), "a From date after the Through date is explained");
  ok(!errors.length, `no page errors ${errors.slice(0, 2).join("; ")}`);
  await b.close();
  console.log(`\n${pass} passed, ${fails.length} failed`);
  if (fails.length) { console.log(fails.join("\n")); process.exit(1); }
})();
