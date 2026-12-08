// Swaps on a published schedule, in a real browser: a resident finds swaps for one of their shifts and sends one; a chief
// makes it (the published schedule changes and still breaks no hard rule); a chief finds and makes a swap for anyone
// (a backup day too); a request for cover declined; a request that went stale refused when made.
//   npm run db:reset && node e2e/swaps.cjs        (about 3 minutes)
const { chromium } = require("playwright");
const { Client } = require("pg");
const { execFileSync } = require("child_process");
const fs = require("fs"), os = require("os"), path = require("path");
require("dotenv/config");
const BASE = process.env.BASE || "http://localhost:3000";
let pass = 0; const fails = [];
const ok = (cond, what) => { if (cond) { pass++; console.log("ok   " + what); } else { fails.push(what); console.log("FAIL " + what); } };

(async () => {
  const pg = new Client({ connectionString: process.env.DATABASE_URL }); await pg.connect();
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1400, height: 950 } })).newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  const go = async (u) => { await p.goto(BASE + u); await p.waitForLoadState("networkidle"); };
  const { signIn } = require("./sign-in.cjs");
  const owner = async (rowId) => (await pg.query(`select "participantId" from "ScheduledShift" where id = $1`, [rowId])).rows[0]?.participantId;
  const rowsOf = async (sid) => (await pg.query(`select id, "participantId", name, backup, "dutyDate"::text d from "ScheduledShift" where "scheduleId" = $1`, [sid])).rows;
  // the engine's independent checker on the stored published schedule: hard-rule breaches, as a list
  const breaches = async (sid) => {
    const sch = (await pg.query(`select "inputSnapshot" c, i."startDate"::text s from "Schedule" x join "Interval" i on i.id = x."intervalId" where x.id = $1`, [sid])).rows[0];
    const rows = (await pg.query(`select * from "ScheduledShift" where "scheduleId" = $1 and "participantId" is not null`, [sid])).rows;
    const t0 = new Date(sch.s + "T00:00:00Z").getTime(), min = (d) => Math.round((d.getTime() - t0) / 60000), day = (d) => Math.round((d.getTime() - t0) / 86400000);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "swapchk-"));
    fs.writeFileSync(path.join(dir, "c.json"), JSON.stringify(sch.c));
    fs.writeFileSync(path.join(dir, "s.json"), JSON.stringify(rows.filter((r) => !r.backup).map((r) => ({ resident: r.participantId, ref: r.shiftId ?? undefined, day: day(r.dutyDate), name: r.name, start: min(r.startsAt), end: min(r.endsAt) }))));
    fs.writeFileSync(path.join(dir, "b.json"), JSON.stringify(rows.filter((r) => r.backup).map((r) => ({ resident: r.participantId, day: day(r.dutyDate), ref: r.shiftId ?? r.name }))));
    execFileSync("python3", ["check.py", path.join(dir, "c.json"), "--schedule", path.join(dir, "s.json"), "--backup", path.join(dir, "b.json"), "--result", path.join(dir, "o.json")], { cwd: path.resolve(__dirname, "../..") });
    const o = JSON.parse(fs.readFileSync(path.join(dir, "o.json"), "utf8"));
    return [...o.violations, ...o.backup].map((v) => v.text).sort();
  };

  // ── a published schedule ──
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
  ok((await p.getByTestId("schedule-status").innerText()) === "Published", "a schedule is generated and published");
  const before = await breaches(sid);

  // ── 1. a resident finds swaps for one of their shifts and sends one ──
  await signIn(p, BASE, "Dr. Adams");
  await go("/me");
  const links = p.getByTestId("find-swap");
  ok((await links.count()) > 3, `the resident's published shifts each have "Find a swap" (${await links.count()})`);
  let sent = null;
  // shifts of the schedule just published (the demo also has an imported Block 6)
  const hrefs = (await p.getByTestId("find-swap").evaluateAll((as) => as.map((a) => a.getAttribute("href"))));
  const ours = new Set((await rowsOf(sid)).map((r) => r.id));
  const mineHere = hrefs.filter((h) => ours.has(h.split("/").pop()));
  ok(mineHere.length > 3, `${mineHere.length} of them are on the schedule just published`);
  for (let i = 0; i < Math.min(8, mineHere.length) && !sent; i++) {
    const href = mineHere[i];
    await go(href);
    await p.getByTestId("swap-searching").waitFor({ state: "hidden", timeout: 60000 }).catch(() => {});
    await p.locator('[data-testid="swap-finder"], [role="alert"], .text-red-700').first().waitFor({ timeout: 60000 });
    const n = await p.getByTestId("swap-suggestion").count();
    if (!n) continue;
    const first = await p.getByTestId("swap-suggestion").first().innerText();
    sent = { rowId: href.split("/").pop(), n, first };
    await p.getByTestId("swap-suggestion").first().getByRole("button", { name: "Choose this one" }).click();
    await p.getByLabel("Note").fill("Family wedding that weekend");
    await p.getByRole("button", { name: "Send the chosen swap to your administrators" }).click();
    await p.waitForURL(/\/me\?notice=/, { timeout: 30000 }); await p.waitForLoadState("networkidle");
  }
  ok(sent, `suggestions are found (${sent?.n}); the first one reads: ${sent?.first.replace(/\n+/g, " | ").slice(0, 160)}`);
  ok(/you/i.test(sent?.first ?? "") && /score \d+\/100/.test(sent?.first ?? ""), "... written from the resident's point of view, with a score and tags");
  const mine = await p.getByTestId("my-swap").first().innerText();
  ok(mine.includes("Waiting for your administrators"), `the resident's page lists the request as waiting (${mine.slice(0, 120)})`);
  ok((await owner(sent.rowId)) !== null && (await rowsOf(sid)).find((r) => r.id === sent.rowId).participantId === (await owner(sent.rowId)), "nothing has changed on the schedule yet");
  const adamsId = await owner(sent.rowId);

  // ── 2. the chief makes it ──
  await signIn(p, BASE, "Pat Coordinator");
  await go("/swaps");
  ok((await p.getByTestId("swaps-waiting").innerText()) === "1", "the Swaps link shows 1 waiting");
  const card = p.getByTestId("swap-request").first();
  ok((await card.innerText()).includes("Family wedding"), "the chief sees the request with its note and the swap in words");
  await card.getByRole("button", { name: "Check the rules and make this swap" }).click();
  await p.waitForURL(/\/swaps\?notice=/, { timeout: 60000 }); await p.waitForLoadState("networkidle");
  ok((await owner(sent.rowId)) !== adamsId, `the shift now belongs to someone else on the published schedule`);
  const after = await breaches(sid);
  ok(JSON.stringify(after) === JSON.stringify(before), `the published schedule breaks no hard rule it did not break before (independent check: ${after.length} before and after)`);
  const rep = (await pg.query(`select report->'swaps' s from "Schedule" where id = $1`, [sid])).rows[0].s;
  ok(Array.isArray(rep) && rep.length === 1, "the schedule's report keeps the swap made");
  ok((await p.getByTestId("swap-decided").first().innerText()).includes("Made"), "it is listed under Decided as made");
  await signIn(p, BASE, "Dr. Adams"); await go("/me");
  ok((await p.getByTestId("my-swap").first().innerText()).includes("Made"), "the resident's page shows it as made");

  // ── 3. a chief finds and makes a swap for anyone; a backup day too ──
  await signIn(p, BASE, "Pat Coordinator");
  const someone = (await pg.query(`select "participantId" from "ScheduledShift" where "scheduleId" = $1 and backup and "participantId" is not null limit 1`, [sid])).rows[0].participantId;
  await go(`/swaps?participant=${someone}`);
  const bRow = await p.getByTestId("their-shifts").locator("tr", { hasText: "(backup)" }).first();
  const bHref = await bRow.getByRole("link", { name: "Find swaps" }).getAttribute("href");
  const bId = bHref.split("/").pop();
  await go(bHref);
  await p.locator('[data-testid="swap-finder"]').waitFor({ timeout: 60000 });
  const bn = await p.getByTestId("swap-suggestion").count();
  ok(bn > 0 && (await p.getByTestId("swap-suggestion").first().innerText()).includes("(backup)"), `a backup day gets backup swaps (${bn})`);
  await p.getByTestId("swap-suggestion").first().getByRole("button", { name: "Make this swap…" }).click();
  await p.getByTestId("swap-suggestion").first().getByRole("button", { name: "Make this swap now" }).click();
  await p.waitForURL(/\/swaps\?notice=/, { timeout: 60000 }); await p.waitForLoadState("networkidle");
  ok((await owner(bId)) !== someone, "the chief made it directly: the backup day changed hands");
  const after2 = await breaches(sid);
  ok(JSON.stringify(after2) === JSON.stringify(before), "still no new hard-rule breach (backup rules included)");

  // ── 4. a request for cover, declined with a note ──
  await signIn(p, BASE, "Dr. Adams"); await go("/me");
  const h2 = (await p.getByTestId("find-swap").evaluateAll((as) => as.map((a) => a.getAttribute("href")))).filter((h) => ours.has(h.split("/").pop())).slice(-1)[0];
  await go(h2);
  await p.locator('[data-testid="swap-finder"], .text-red-700').first().waitFor({ timeout: 60000 });
  await p.getByRole("button", { name: "Ask your administrators to find cover instead" }).click();
  await p.waitForURL(/\/me\?notice=/, { timeout: 30000 }); await p.waitForLoadState("networkidle");
  await signIn(p, BASE, "Pat Coordinator"); await go("/swaps");
  const c2 = p.getByTestId("swap-request").first();
  ok((await c2.innerText()).includes("find cover") && (await c2.getByRole("button", { name: /make this swap/ }).count()) === 0, "a cover request shows no swap to make, only find and decline");
  await c2.getByLabel("Decision note").fill("Ask Dr. Kim directly, then come back");
  await c2.getByRole("button", { name: "Decline" }).click();
  await p.waitForURL(/\/swaps\?notice=/, { timeout: 30000 });
  await signIn(p, BASE, "Dr. Adams"); await go("/me");
  ok((await p.getByTestId("my-swap").first().innerText()).match(/Declined.*Ask Dr\. Kim/), "the resident sees it declined, with the chief's note");

  // ── 5. a request that went stale is refused when made ──
  const h3 = (await p.getByTestId("find-swap").evaluateAll((as) => as.map((a) => a.getAttribute("href")))).filter((h) => ours.has(h.split("/").pop()))[2];
  const r3 = h3.split("/").pop();
  await go(h3);
  await p.locator('[data-testid="swap-finder"]').waitFor({ timeout: 60000 });
  const n3 = await p.getByTestId("swap-suggestion").count();
  if (n3 >= 2) {
    await p.getByTestId("swap-suggestion").nth(1).getByRole("button", { name: "Choose this one" }).click();
    await p.getByRole("button", { name: "Send the chosen swap to your administrators" }).click();
    await p.waitForURL(/\/me\?notice=/, { timeout: 30000 });
    // meanwhile a chief makes a different swap for the same shift
    await signIn(p, BASE, "Pat Coordinator");
    await go(`/swaps/find/${r3}`);
    await p.locator('[data-testid="swap-finder"]').waitFor({ timeout: 60000 });
    await p.getByTestId("swap-suggestion").first().getByRole("button", { name: "Make this swap…" }).click();
    await p.getByTestId("swap-suggestion").first().getByRole("button", { name: "Make this swap now" }).click();
    await p.waitForURL(/\/swaps\?notice=/, { timeout: 60000 }); await p.waitForLoadState("networkidle");
    const c3 = p.getByTestId("swap-request").first();
    await c3.getByRole("button", { name: "Check the rules and make this swap" }).click();
    await c3.locator(".text-red-700, [class*=red]").first().waitFor({ timeout: 60000 });
    const t3 = await c3.innerText();
    ok(/Not made/.test(t3), `the stale request is refused, nothing changed (${t3.match(/Not made[^\n]*/)?.[0]?.slice(0, 120)})`);
  } else console.log("     (fewer than 2 suggestions; stale case skipped)");

  // Cadence support, view-only: can search for swaps (a read) but cannot make one (refused before, and by, the database)
  await pg.query(`INSERT INTO "User" (id, email, name, "passwordHash", "passwordSetAt", "companyAdmin")
    SELECT 'u_cade', 'cade@example.org', 'Cade Support', "passwordHash", now(), true FROM "User" WHERE id = 'u_admin' ON CONFLICT DO NOTHING`);
  await signIn(p, BASE, "cade@example.org");
  await p.getByTestId("open-DEMO").click(); await p.waitForURL("**/intervals");
  // shifts in the middle of the block have the most swap options; try a few until one has some
  const mids = (await pg.query(`select ss.id from "ScheduledShift" ss where ss."scheduleId" = $1 and ss."participantId" is not null and not ss.backup
    order by abs(ss."dutyDate" - (select min("dutyDate") + 13 from "ScheduledShift" where "scheduleId" = $1)), ss.id limit 4`, [sid])).rows.map((r) => r.id);
  let sr = mids[0], nS = 0;
  for (const id of mids) {
    sr = id;
    await go(`/swaps/find/${sr}`);
    await p.locator('[data-testid="swap-finder"]').waitFor({ timeout: 90000 });
    nS = await p.getByTestId("swap-suggestion").count();
    if (nS) break;
  }
  const was = await owner(sr);
  ok(nS > 0, `Cadence support, view-only, can search for swaps (${nS} found)`);
  if (nS) {
    await p.getByTestId("swap-suggestion").first().getByRole("button", { name: "Make this swap…" }).click();
    await p.getByTestId("swap-suggestion").first().getByRole("button", { name: "Make this swap now" }).click();
    await p.waitForTimeout(4000);
    ok((await owner(sr)) === was, "but cannot make a swap while view-only");
  }

  ok(!errors.length, `no browser errors${errors.length ? ": " + errors.join("; ") : ""}`);
  await b.close(); await pg.end();
  console.log(`\n${pass} passed, ${fails.length} failed`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
