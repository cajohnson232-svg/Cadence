// Editing a generated schedule by hand, and the AI conversation about a schedule, in a real browser.
//   npm run db:reset && node e2e/editor.cjs        (app running on BASE; the engine on the same machine; about 3 minutes)
// Runs without an AI key: the warnings name the rule from the checker, and the conversation uses the keyword reader.
const { chromium } = require("playwright");
const BASE = process.env.BASE || "http://localhost:3000";
let pass = 0; const fails = [];
const ok = (cond, what) => { if (cond) { pass++; console.log("ok   " + what); } else { fails.push(what); console.log("FAIL " + what); } };

(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1500, height: 950 } })).newPage();
  const errors = [];
  p.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  const go = async (path) => { await p.goto(BASE + path); await p.waitForLoadState("networkidle"); };
  const text = () => p.locator("body").innerText();
  await require("./sign-in.cjs").signIn(p, BASE, "Pat Coordinator");

  // a quick schedule to work on
  const waitForReview = async () => { await p.waitForURL(/\/schedules\/[^/?]+$/, { timeout: 240000 }); await p.waitForLoadState("networkidle"); };
  await go("/intervals/iv_7?tab=schedule");
  await p.locator('select[name="budget"]').selectOption("quick");
  await p.getByTestId("generate-card").getByRole("button", { name: "Generate schedule" }).click();
  await waitForReview();
  const review = p.url().replace(BASE, "").split("?")[0];
  ok(await p.getByTestId("edit-by-hand").count() === 1, "a finished schedule has an Edit by hand button");
  ok(await p.getByTestId("schedule-chat").count() === 1, "... and a conversation box for fixes");

  // ── editing by hand ──
  await p.getByTestId("edit-by-hand").click(); await p.waitForURL(/\/edit$/); await p.waitForLoadState("networkidle");
  const status = () => p.getByTestId("editor-status").innerText();
  const settled = () => p.waitForFunction(() => !document.querySelector('[data-testid="editor-status"]').textContent.includes("Checking"), null, { timeout: 60000 });
  ok((await status()).includes("No hard rule broken"), "the editor opens with the schedule's own rule check (none broken)");
  const people = await p.locator("tr[data-person]").evaluateAll((rs) => rs.map((r) => r.getAttribute("data-person")).filter((x) => x !== "open"));
  const cell = (pid, day) => p.locator(`tr[data-person="${pid}"] td[data-day="${day}"]`);
  // find a same-day swap that breaks a hard rule, and one that does not
  let warned = false, clean = false;
  for (let d = 0; d < 28 && !(warned && clean); d++) {
    const on = []; for (const pid of people) if (await cell(pid, d).locator('[data-testid="chip"]').count()) on.push(pid);
    for (let i = 0; i + 1 < on.length && !(warned && clean); i++) {
      const a = cell(on[i], d).locator('[data-testid="chip"]'), z = cell(on[i + 1], d).locator('[data-testid="chip"]');
      if ((await a.innerText()) === (await z.innerText())) continue;
      const before = (await p.getByTestId("editor-bar").innerText()).match(/(\d+) changes?/)[1];
      await a.dragTo(cell(on[i + 1], d)); await settled();
      if (await p.getByTestId("rule-warning").count()) {
        if (!warned) {
          const w = await p.getByTestId("rule-warning").innerText();
          ok(/This change breaks/.test(w) && /Swapped/.test(w), "a move that breaks a hard rule brings up a warning saying what was moved");
          ok(/(ACGME|One shift a day|Max |Role eligibility|Day not available|Vacation|Institution|Cannot work|rule)/.test(w), `... naming the rule it breaks (${w.split("\n")[2]}: ${w.split("\n")[3]})`);
          await p.getByRole("button", { name: "Undo this change" }).click();
          ok((await status()).includes("No hard rule broken") && (await p.getByTestId("editor-bar").innerText()).match(/(\d+) changes?/)[1] === before, "Undo this change puts it back");
          warned = true;
        } else await p.getByRole("button", { name: "Undo this change" }).click();
      } else if (!clean) { clean = true; ok((await status()).includes("No hard rule broken"), "a move that breaks nothing is accepted quietly"); }
      else { await p.getByRole("button", { name: "Undo" }).click(); }
    }
  }
  ok(warned && clean, "found both kinds of move in the demo schedule");
  // click-to-move: leave one shift open
  const first = people.find(() => true); let d0 = 0;
  while (!(await cell(first, d0).locator('[data-testid="chip"]').count())) d0++;
  await cell(first, d0).locator('[data-testid="chip"]').click(); await p.locator(`tr[data-person="open"] td[data-day="${d0}"]`).click(); await settled();
  ok((await p.getByTestId("editor-bar").innerText()).includes("1 open"), "click a shift, then the Open row: the shift is left open");
  await p.getByTestId("save-edit").click(); await p.waitForURL(/schedules\/[^/]+\?notice/, { timeout: 60000, waitUntil: "commit" }); await p.waitForLoadState("networkidle");
  ok((await text()).includes("(edited)") && (await p.getByTestId("edited-notice").innerText()).includes("2 changes"), "saving makes a new draft, marked as changed by hand with its changes listed");
  ok((await p.getByTestId("open-count").innerText()) === "1", "the new draft shows the shift left open");
  await go(review); ok(!(await text()).includes("Changed by hand"), "the schedule it came from is unchanged");

  // ── asking the AI for a fix ──
  const chat = p.getByTestId("schedule-chat");
  const say = async (t, button) => { await chat.getByRole("textbox").fill(t); await chat.getByRole("button", { name: button, exact: true }).click();
    await p.waitForTimeout(300); await p.waitForFunction(() => !document.querySelector('[data-testid="schedule-chat"]').innerText.includes("Working…"), null, { timeout: 60000 }); };
  await say("Keep Adams off 1/12 and 1/13", "Send");
  ok((await chat.getByTestId("chat-plan").innerText()).includes("Keep Avery Adams off on Tue 1/12"), "a request becomes a plan with the people and days named");
  ok((await chat.innerText()).includes("Why does this need to change?") && !(await chat.getByTestId("run-fix").count()), "it asks why, and the fix cannot run until a reason is given");
  await say("Interns should not work more than 4 shifts in any 7 days", "Send reason");
  ok((await chat.getByTestId("chat-rule").innerText()).includes("No more than 4 shifts in any 7 days"), "the reason is turned into a proposed rule");
  await chat.getByRole("button", { name: "Save as a draft" }).click(); await p.waitForTimeout(1500);
  ok((await chat.innerText()).includes("Saved as a draft"), "the proposed rule can be saved (as a draft here)");
  await chat.getByRole("button", { name: "Make these changes" }).click(); await p.waitForURL(/tab=schedule/, { timeout: 60000 });
  await waitForReview();
  ok((await text()).includes("AI fix of"), "the fix runs as a new engine run, named after the schedule it fixes");
  const grid = p.locator('[data-testid="people-grid"] tr', { hasText: "Adams, Avery" });
  const cells = await grid.locator("td").allInnerTexts();
  ok(cells.length > 12 && !cells[3 + 8].match(/[A-Z]{2}/) && !cells[3 + 9].match(/[A-Z]{2}/), "the fix keeps Adams off Jan 12 and 13");
  ok((await p.getByTestId("rule-check").innerText()) === "None broken", "... and the result breaks no hard rule");

  console.log(`\n${pass} passed, ${fails.length} failed`);
  console.log(errors.length ? "BROWSER ERRORS:\n" + [...new Set(errors)].join("\n") : "no browser errors");
  await b.close();
  process.exit(fails.length || errors.length ? 1 : 0);
})().catch((e) => { console.error("CRASHED:", e.message.split("\n").slice(0, 6).join("\n")); process.exit(2); });
