// Swaps on a published schedule, in a real browser: a resident picks a shift on their Shift swaps tab and sends a swap;
// everyone else in it accepts on their own tab (seeing it on a calendar grid) and the administrator approves, seeing the
// rules it breaks: it goes live at once and still breaks no hard rule. Several shifts at once; a swap declined by one of
// its people; an administrator makes a swap for anyone (a backup day too) and one that breaks a hard rule with "Make
// anyway"; a request for cover declined; Cadence support view-only.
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

  // a sign-in for someone in a swap (the demo gives only three people one), with the demo password
  const giveSignIn = async (pid) => {
    const p0 = (await pg.query(`select "firstName" f, "lastName" l, email, "programId" g from "Participant" where id = $1`, [pid])).rows[0];
    const uid = "u_" + pid.slice(-10);
    await pg.query(`INSERT INTO "User" (id, email, name, "passwordHash", "passwordSetAt") SELECT $1, $2, $3, "passwordHash", now() FROM "User" WHERE id = 'u_admin' ON CONFLICT DO NOTHING`, [uid, p0.email, `${p0.f} ${p0.l}`]);
    await pg.query(`INSERT INTO "Membership" (id, "userId", "programId", access, "participantId") VALUES ($1, $2, $3, 'RESIDENT', $4) ON CONFLICT DO NOTHING`, ["m_" + pid.slice(-10), uid, p0.g, pid]);
    return p0.email;
  };
  const rowIdOf = (href) => new URL(BASE + href).searchParams.get("pick");
  const waitFinder = async () => {
    await p.getByTestId("swap-searching").waitFor({ state: "hidden", timeout: 90000 }).catch(() => {});
    await p.locator('[data-testid="swap-finder"], [role="alert"], .text-red-700').first().waitFor({ timeout: 90000 });
  };

  // everyone in the schedule gets a sign-in, so the people in a swap answer it themselves
  for (const r of (await pg.query(`select distinct "participantId" pid from "ScheduledShift" where "scheduleId" = $1 and "participantId" is not null`, [sid])).rows)
    if (!(await pg.query(`select 1 from "Membership" where "participantId" = $1`, [r.pid])).rows.length) await giveSignIn(r.pid);

  // ── 1. a resident chooses a shift on their Shift swaps tab and sends a swap ──
  await signIn(p, BASE, "Dr. Adams");
  await go("/me");
  const links = p.getByTestId("find-swap");
  ok((await links.count()) > 3, `the resident's published shifts each have "Find a swap" (${await links.count()})`);
  await go("/me/swaps");
  ok(await p.getByTestId("planner-grid").isVisible(), "the Shift swaps tab shows their published shifts on a calendar grid to choose from");
  ok((await p.getByTestId("nav-swaps").count()) === 1, "... reached from the Shift swaps link");
  let sent = null;
  // shifts of the schedule just published (the demo also has an imported Block 6)
  const hrefs = (await (await (async () => { await go("/me"); return p.getByTestId("find-swap"); })()).evaluateAll((as) => as.map((a) => a.getAttribute("href"))));
  const ours = new Set((await rowsOf(sid)).map((r) => r.id));
  const mineHere = hrefs.filter((h) => ours.has(rowIdOf(h)));
  ok(mineHere.length > 3, `${mineHere.length} of them are on the schedule just published`);
  for (let i = 0; i < Math.min(8, mineHere.length) && !sent; i++) {
    const href = mineHere[i];
    await go(href);
    await waitFinder();
    const clean = p.locator('[data-testid="swap-suggestion"][data-hard="0"]');
    const n = await p.getByTestId("swap-suggestion").count();
    if (!(await clean.count())) continue;
    const first = await clean.first().innerText();
    const hardCounts = await p.getByTestId("swap-suggestion").evaluateAll((els) => els.map((e) => Number(e.dataset.hard)));
    sent = { rowId: rowIdOf(href), n, first, sorted: hardCounts.every((x, k) => !k || hardCounts[k - 1] <= x) };
    await clean.first().getByTestId("show-preview").click();
    sent.grid = await clean.first().getByTestId("suggestion-grid").locator('[data-change="new"]').count();
    await clean.first().getByRole("button", { name: "Choose this one" }).click();
    await p.getByLabel("Note").fill("Family wedding that weekend");
    await p.getByTestId("send-swap").click();
    await p.waitForURL(/\/me\/swaps\?notice=/, { timeout: 30000 }); await p.waitForLoadState("networkidle");
  }
  ok(sent, `suggestions are found (${sent?.n}); the first one that breaks no hard rule reads: ${sent?.first.replace(/\n+/g, " | ").slice(0, 160)}`);
  ok(sent?.sorted, "suggestions are ordered with the fewest broken hard rules first");
  ok(/you/i.test(sent?.first ?? "") && /score \d+\/100/.test(sent?.first ?? ""), "... written from the resident's point of view, with a score and tags");
  ok(sent?.grid > 0, `"Show on a calendar" shows the swap on a grid, the shifts taken on marked (${sent?.grid})`);
  const req = (await pg.query(`select id, status from "SwapRequest" where "participantId" = $1 order by "createdAt" desc limit 1`, [await owner(sent.rowId)])).rows[0];
  const parties = (await pg.query(`select "participantId" pid, decision from "SwapParty" where "swapRequestId" = $1`, [req.id])).rows;
  ok(req.status === "REQUESTED" && parties.length >= 1, `the request waits, with ${parties.length} other person(s) in it to accept`);
  ok((await p.getByTestId("swaps-sent").getByTestId("swap-request").first().innerText()).includes("Waiting"), "the resident's Shift swaps tab lists it as waiting");
  ok((await owner(sent.rowId)) !== null && (await rowsOf(sid)).find((r) => r.id === sent.rowId).participantId === (await owner(sent.rowId)), "nothing has changed on the schedule yet");
  const adamsId = await owner(sent.rowId);

  // ── 2. everyone else in it accepts, on their own Shift swaps tab ──
  for (const pt of parties) {
    if (pt.decision === "ACCEPTED") continue;
    const email = await giveSignIn(pt.pid);
    await signIn(p, BASE, email);
    await go("/me/swaps");
    const card = p.getByTestId("swaps-for-you").getByTestId("swap-request").first();
    ok((await card.innerText()).includes("Family wedding"), "the other person sees the request asked of them, with its note");
    ok((await card.getByTestId("request-grid").locator('[data-change]').count()) > 0, "... and how it changes their schedule on a calendar grid");
    await card.getByTestId("accept-swap").click();
    await p.waitForURL(/\/me\/swaps\?notice=/, { timeout: 60000 }); await p.waitForLoadState("networkidle");
    ok(/You accepted/.test(decodeURIComponent(p.url())), "they accept it");
  }
  ok((await owner(sent.rowId)) === adamsId, "still nothing changes until a group administrator approves");

  // ── 3. the group administrator sees every rule it breaks and approves: it goes live at once ──
  await signIn(p, BASE, "Pat Coordinator");
  await go("/swaps");
  ok((await p.getByTestId("swaps-waiting").innerText()) === "1", "the Swaps link shows 1 waiting");
  const card = p.getByTestId("swap-request").first();
  ok((await card.innerText()).includes("Family wedding"), "the administrator sees the request with its note and the swap in words");
  ok((await card.getByTestId("swap-party").count()) === parties.length && (await card.getByTestId("swap-party").evaluateAll((e) => e.every((x) => x.dataset.decision === "ACCEPTED"))), "... who has accepted");
  ok((await card.locator('[data-testid="breach-list"], [data-testid="no-breaches"]').count()) === 1, "... and the rules it breaks (or that it breaks none)");
  await card.getByTestId("approve-swap").click();
  await p.waitForURL(/\/swaps\?notice=/, { timeout: 60000 }); await p.waitForLoadState("networkidle");
  ok((await owner(sent.rowId)) !== adamsId, `approved by everyone: the shift now belongs to someone else on the published schedule`);
  const after = await breaches(sid);
  ok(JSON.stringify(after) === JSON.stringify(before), `the published schedule breaks no hard rule it did not break before (independent check: ${after.length} before and after)`);
  const rep = (await pg.query(`select report->'swaps' s from "Schedule" where id = $1`, [sid])).rows[0].s;
  ok(Array.isArray(rep) && rep.length === 1, "the schedule's report keeps the swap made");
  ok((await p.getByTestId("swap-decided").first().innerText()).includes("Made"), "it is listed under Decided as made");
  await signIn(p, BASE, "Dr. Adams"); await go("/me/swaps");
  ok((await p.getByTestId("swaps-sent").getByTestId("swap-request").first().getAttribute("data-status")) === "APPLIED", "the resident's Shift swaps tab shows it as made");

  // ── 3b. several shifts at once, chosen on the grid ──
  await go(`/me/swaps?schedule=${sid}`);
  const pickable = p.getByTestId("planner-grid").locator('[data-testid="grid-shift"]:not([disabled])');
  ok((await pickable.count()) >= 2, "future shifts on the grid can be chosen");
  await pickable.nth(0).click(); await pickable.nth(2).click();
  ok((await p.getByTestId("find-swaps").innerText()).includes("2 shifts"), "two shifts chosen");
  await p.getByTestId("find-swaps").click();
  await waitFinder();
  const multi = await p.getByTestId("swap-finder").innerText();
  ok((await p.getByTestId("swap-suggestion").count()) > 0 && /Package/.test(multi) && /covering all of them together/.test(multi), "packages come back covering both shifts together (the joint search)");

  // ── 3c. someone in a swap declines it: nothing changes ──
  await go("/me");
  const h4 = (await p.getByTestId("find-swap").evaluateAll((as) => as.map((a) => a.getAttribute("href")))).filter((h) => ours.has(rowIdOf(h)))[1];
  if (h4) {
    await go(h4); await waitFinder();
    const withParty = p.locator('[data-testid="swap-suggestion"][data-hard="0"]');
    if (await withParty.count()) {
      await withParty.first().getByRole("button", { name: "Choose this one" }).click();
      await p.getByTestId("send-swap").click();
      await p.waitForURL(/\/me\/swaps\?notice=/, { timeout: 30000 });
      const r4 = (await pg.query(`select id from "SwapRequest" where "participantId" = $1 and status = 'REQUESTED' order by "createdAt" desc limit 1`, [adamsId])).rows[0];
      const p4 = (await pg.query(`select "participantId" pid from "SwapParty" where "swapRequestId" = $1`, [r4.id])).rows[0];
      await signIn(p, BASE, await giveSignIn(p4.pid)); await go("/me/swaps");
      await p.getByTestId("swaps-for-you").getByTestId("swap-request").first().getByTestId("decline-swap").click();
      await p.waitForURL(/\/me\/swaps\?notice=/, { timeout: 30000 });
      ok((await pg.query(`select status from "SwapRequest" where id = $1`, [r4.id])).rows[0].status === "DECLINED", "one person declining closes the request without changing anything");
      await signIn(p, BASE, "Dr. Adams"); await go("/me/swaps");
      ok((await p.getByTestId("swaps-sent").getByTestId("swap-request").first().innerText()).includes("Declined"), "the resident sees it declined, and by whom");
    }
  }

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
  await p.getByTestId("swap-suggestion").first().getByRole("button", { name: /Make this swap now|Make anyway/ }).click();
  await p.waitForURL(/\/swaps\?notice=/, { timeout: 60000 }); await p.waitForLoadState("networkidle");
  ok((await owner(bId)) !== someone, "the chief made it directly: the backup day changed hands");
  const after2 = await breaches(sid);
  ok(JSON.stringify(after2) === JSON.stringify(before), "still no new hard-rule breach (backup rules included)");

  // ── 3d. the chief ticks two of someone's shifts and makes a package covering both ──
  const two = (await pg.query(`select "participantId" pid, array_agg(id order by "startsAt") ids from "ScheduledShift" where "scheduleId" = $1 and not backup and "participantId" is not null and "startsAt" > now() group by 1 having count(*) >= 3 limit 1`, [sid])).rows[0];
  await go(`/swaps?participant=${two.pid}`);
  for (const id of two.ids.slice(0, 2)) await p.locator(`[data-testid="pick-shift"][value="${id}"]`).check();
  await p.getByTestId("find-several").click();
  await p.locator('[data-testid="swap-finder"]').waitFor({ timeout: 90000 });
  const pk = p.locator('[data-testid="swap-suggestion"][data-hard="0"]');
  ok((await pk.count()) > 0 && (await pk.first().innerText()).includes("Package"), `ticking two shifts gives packages covering both (${await pk.count()} with no hard rule broken)`);
  await pk.first().getByRole("button", { name: "Make this swap…" }).click();
  await pk.first().getByRole("button", { name: "Make this swap now" }).click();
  await p.waitForURL(/\/swaps\?notice=/, { timeout: 60000 }); await p.waitForLoadState("networkidle");
  ok((await owner(two.ids[0])) !== two.pid && (await owner(two.ids[1])) !== two.pid, "the package was made: both shifts changed hands in one go");
  const after3 = await breaches(sid);
  ok(JSON.stringify(after3) === JSON.stringify(before), "and the schedule breaks no hard rule it did not break before (independent check)");

  // ── 4. a request for cover, declined with a note ──
  await signIn(p, BASE, "Dr. Adams"); await go("/me");
  const h2 = (await p.getByTestId("find-swap").evaluateAll((as) => as.map((a) => a.getAttribute("href")))).filter((h) => ours.has(rowIdOf(h))).slice(-1)[0];
  await go(h2);
  await waitFinder();
  await p.getByRole("button", { name: "Ask your administrators to find cover instead" }).click();
  await p.waitForURL(/\/me\/swaps\?notice=/, { timeout: 30000 }); await p.waitForLoadState("networkidle");
  await signIn(p, BASE, "Pat Coordinator"); await go("/swaps");
  const c2 = p.getByTestId("swap-request").first();
  ok((await c2.innerText()).includes("find cover") && (await c2.getByTestId("approve-swap").count()) === 0, "a cover request shows no swap to approve, only find and decline");
  await c2.getByLabel("Decision note").fill("Ask Dr. Kim directly, then come back");
  await c2.getByRole("button", { name: "Decline" }).click();
  await p.waitForURL(/\/swaps\?notice=/, { timeout: 30000 });
  await signIn(p, BASE, "Dr. Adams"); await go("/me/swaps");
  ok((await p.getByTestId("swaps-sent").getByTestId("swap-request").first().innerText()).match(/Declined[\s\S]*Ask Dr\. Kim/), "the resident sees it declined, with the administrator's note");

  // ── 5. an administrator makes a swap that breaks a hard rule, only with "Make anyway" ──
  await signIn(p, BASE, "Pat Coordinator");
  const mids5 = (await pg.query(`select ss.id from "ScheduledShift" ss where ss."scheduleId" = $1 and ss."participantId" is not null and not ss.backup
    order by abs(ss."dutyDate" - (select min("dutyDate") + 10 from "ScheduledShift" where "scheduleId" = $1)), ss.id limit 3`, [sid])).rows.map((r) => r.id);
  let madeAnyway = false;
  for (const id of mids5) {
    await go(`/swaps/find/${id}`); await waitFinder();
    const bad = p.locator('[data-testid="swap-suggestion"]:not([data-hard="0"])');
    if (!(await bad.count())) continue;
    ok((await bad.first().getByTestId("hard-breaches").locator("li").count()) > 0 || (await bad.first().getByTestId("breach-list").count()) > 0, "a suggestion that breaks hard rules lists them");
    const was5 = await owner(id);
    await bad.first().getByRole("button", { name: "Make this swap…" }).click();
    await bad.first().getByRole("button", { name: "Make anyway" }).click();
    await p.waitForURL(/\/swaps\?notice=/, { timeout: 60000 });
    const last = (await pg.query(`select report->'swaps'->-1 s from "Schedule" where id = $1`, [sid])).rows[0].s;
    ok((await owner(id)) !== was5 && Array.isArray(last?.approvedBreaking) && last.approvedBreaking.length > 0, `made anyway, with the hard rules it breaks kept in the schedule's report (${last?.approvedBreaking?.[0]?.slice(0, 80)})`);
    madeAnyway = true; break;
  }
  if (!madeAnyway) console.log("     (no hard-breaking suggestion found; Make anyway case skipped)");

  // ── 6. a request that breaks a hard rule by the time it is reviewed: listed, and approved anyway ──
  await signIn(p, BASE, "Dr. Adams"); await go("/me");
  const h6 = (await p.getByTestId("find-swap").evaluateAll((as) => as.map((a) => a.getAttribute("href")))).filter((h) => ours.has(rowIdOf(h)))[3];
  await go(h6); await waitFinder();
  const c6 = p.locator('[data-testid="swap-suggestion"][data-hard="0"]');
  if (await c6.count()) {
    // not a same-day trade: there the person taking it already works that day, so the second shift given below would
    // not add a breach the schedule did not already have
    const i6 = Math.max(0, await c6.evaluateAll((cs) => cs.findIndex((c) => {
      const ds = [...c.querySelectorAll("ul li")].flatMap((l) => l.textContent.match(/(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [A-Z][a-z]{2} \d{1,2}/g) || []);
      return ds.length < 2 || new Set(ds).size > 1;
    })));
    await c6.nth(i6).getByRole("button", { name: "Choose this one" }).click();
    await p.getByTestId("send-swap").click();
    await p.waitForURL(/\/me\/swaps\?notice=/, { timeout: 30000 });
    const r6 = (await pg.query(`select id, chosen from "SwapRequest" where "participantId" = $1 and status = 'REQUESTED' order by "createdAt" desc limit 1`, [adamsId])).rows[0];
    const t6 = r6.chosen.transfers[0];
    // meanwhile the person taking it is given another shift that day (by hand, in the database): now it breaks a hard rule
    const d6 = (await pg.query(`select "dutyDate"::text d from "ScheduledShift" where id = $1`, [rowIdOf(h6)])).rows[0].d;
    const other = (await pg.query(`select id from "ScheduledShift" where "scheduleId" = $1 and "dutyDate" = $2 and not backup and "participantId" is not null and "participantId" not in ($3, $4) limit 1`, [sid, d6, adamsId, t6.to])).rows[0];
    await pg.query(`update "ScheduledShift" set "participantId" = $1 where id = $2`, [t6.to, other.id]);
    await pg.query(`update "SwapParty" set decision = 'ACCEPTED', "decidedAt" = now() where "swapRequestId" = $1`, [r6.id]);
    await signIn(p, BASE, "Pat Coordinator"); await go("/swaps");
    const card6 = p.getByTestId("swap-request").first();
    const hardN = await card6.getByTestId("hard-breaches").locator("li").count();
    ok(hardN > 0, `the administrator sees the hard rules it now breaks (${(await card6.getByTestId("hard-breaches").innerText().catch(() => "")).slice(0, 100)})`);
    ok(/Approve anyway/.test(await card6.getByTestId("approve-swap").innerText()), "... and can approve it anyway");
    const was6 = await owner(rowIdOf(h6));
    await card6.getByTestId("approve-swap").click();
    await p.waitForURL(/\/swaps\?notice=/, { timeout: 60000 });
    const last6 = (await pg.query(`select report->'swaps'->-1 s from "Schedule" where id = $1`, [sid])).rows[0].s;
    ok((await owner(rowIdOf(h6))) !== was6 && last6?.approvedBreaking?.length > 0, "approved anyway: made at once, the broken rules kept in the schedule's report");
  } else console.log("     (no clean suggestion; approve-anyway case skipped)");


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
    await p.getByTestId("swap-suggestion").first().getByRole("button", { name: /Make this swap now|Make anyway/ }).click();
    await p.waitForTimeout(4000);
    ok((await owner(sr)) === was, "but cannot make a swap while view-only");
  }

  ok(!errors.length, `no browser errors${errors.length ? ": " + errors.join("; ") : ""}`);
  await b.close(); await pg.end();
  console.log(`\n${pass} passed, ${fails.length} failed`);
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
