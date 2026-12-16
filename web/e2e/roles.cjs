// Roles on interval assignments (16 Dec 2026), in a real browser: no role on a participant's profile; the role chosen on
// each interval assignment; a role's institutions and default shares, "Institution defined by role", and applying them to
// assignments; a role's own rules, made by talking to the AI on the role's page; and archiving an interval (off the list,
// still on the calendar).
//   npm run db:reset && node e2e/roles.cjs     (about 2 minutes)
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
  const p = await (await b.newContext({ viewport: { width: 1400, height: 950 } })).newPage();
  const errors = []; p.on("pageerror", (e) => errors.push(e.message));
  const go = async (u) => { await p.goto(BASE + u); await p.waitForLoadState("networkidle"); };
  const notice = async () => decodeURIComponent(new URL(p.url()).searchParams.get("notice") ?? new URL(p.url()).searchParams.get("error") ?? "");
  const { signIn } = require("./sign-in.cjs");
  await signIn(p, BASE, "Pat Coordinator");

  // ── no role on the profile ──
  await go("/participants/new");
  ok(!(await p.getByLabel("Role", { exact: true }).count()), "the participant form has no Role");
  await go("/participants");
  ok(/role \(current\)/i.test(await p.locator("table").first().innerText()), "the participants list shows each person's current role, from their assignment");

  // ── the role chosen on the interval assignment ──
  await go("/assignments");
  const list = await p.getByTestId("assignment-people").innerText();
  ok(/PGY-1/.test(list) && /Off-service rotator/.test(list), "the Assignments list shows each person's role in each interval");
  await go("/assignments/p01?interval=iv_7");
  ok((await p.getByTestId("interval-role").inputValue()) === "role_pgy1", "their assignment shows their role for the interval");
  await p.getByTestId("interval-role").selectOption("role_pgy2");
  await p.getByTestId("role-form").getByRole("button", { name: "Save role" }).click();
  await p.waitForURL(/notice=/);
  ok((await notice()).includes("Role for this interval: PGY-2"), "the role is changed for this interval");
  ok((await q(`select "roleId" from "Assignment" where "participantId" = 'p01' and "intervalId" = 'iv_7'`))[0].roleId === "role_pgy2", "and stored on the assignment");
  ok((await p.getByTestId("role-summary").innerText()).includes("PGY-2"), "the summary names the role, its counts, institutions and rules");
  await p.getByTestId("interval-role").selectOption("role_pgy1");
  await p.getByTestId("role-form").getByRole("button", { name: "Save role" }).click(); await p.waitForURL(/PGY-1/);

  // assigning to another interval asks for the role, starting from the one they had
  await go("/assignments/p01?interval=iv_6");
  ok(await p.getByTestId("not-assigned").isVisible() && (await p.getByTestId("assign-role").inputValue()) === "role_pgy1", "assigning to another interval asks for the role, starting from their last one");
  await p.getByTestId("assign-role").selectOption("role_pgy3");
  await p.getByRole("button", { name: "Assign to Block 6" }).click(); await p.waitForURL(/notice=/);
  ok((await notice()).includes("as PGY-3"), "assigned with the role chosen");
  ok((await q(`select "roleId" from "Assignment" where "participantId" = 'p01' and "intervalId" = 'iv_6'`))[0].roleId === "role_pgy3", "a person can have one role in one interval and another in the next");

  // ── a role's institutions ──
  // the rotator works at both institutions this interval, for now
  await q(`insert into "AssignmentInstitution" ("assignmentId", "institutionId") select a.id, 'inst_lbj' from "Assignment" a where a."participantId" = 'p18' and a."intervalId" = 'iv_7' on conflict do nothing`);
  await go("/roles/role_rot");
  await p.getByTestId("institution-by-role").click(); await p.waitForURL(/(notice|error)=/);
  ok((await notice()).includes("cannot be defined by role"), "Institution defined by role is refused while the role has shifts at two institutions");
  await q(`insert into "ShiftRole" ("shiftId", "roleId", eligible, "requiredCount") select s.id, 'role_rot', false, 0 from "Shift" s where s."institutionId" = 'inst_lbj' and s."programId" = 'prog_demo'
           on conflict ("shiftId", "roleId") do update set eligible = false`);
  await go("/roles/role_rot");
  await p.getByTestId("institution-by-role").click(); await p.waitForURL(/notice=/);
  const n1 = await notice();
  ok(n1.includes("Institution defined by role: Memorial Hermann"), `with shifts only at MHH, the institution is defined by the role (${n1.slice(0, 80)})`);
  ok(/no longer fit/.test(n1), "and it says which assignments in unpublished intervals no longer fit");
  await p.getByTestId("apply-role-sites").click(); await p.waitForURL(/now%20use|now\+use/);
  const got = await q(`select ai."institutionId" from "AssignmentInstitution" ai join "Assignment" a on a.id = ai."assignmentId" where a."participantId" = 'p18' and a."intervalId" = 'iv_7'`);
  ok(got.length === 1 && got[0].institutionId === "inst_mhh", "Apply to their assignments puts them at MHH only");
  await go("/assignments/p18?interval=iv_7");
  const box = p.getByTestId("institutions-form");
  ok((await box.locator('input[type="checkbox"]').count()) === 1 && await box.locator('input[type="checkbox"]').isDisabled(), "on their assignment, the institution is fixed by the role");
  ok((await p.getByTestId("role-summary").innerText()).includes("institution defined by role (MHH)"), "and the summary says so");

  // a split role: default shares, adjustable on the assignment among its institutions only
  await go("/roles/role_pgy2");
  for (const [id, pct] of [["inst_lbj", "40"], ["inst_mhh", "60"]]) {
    const nm = (await q(`select name from "Institution" where id = $1`, [id]))[0].name;
    await p.getByLabel(`PGY-2 at ${nm}`).check();
    await p.getByLabel(`Share at ${nm}`).fill(pct);
  }
  await p.getByTestId("save-role-sites").click(); await p.waitForURL(/notice=/);
  const shares = await q(`select "institutionId", "sharePercent" from "RoleInstitution" where "roleId" = 'role_pgy2' order by "institutionId"`);
  ok(shares.length === 2 && shares.map((x) => x.sharePercent).sort().join() === "40,60", `PGY-2's institutions and default shares are saved (${JSON.stringify(shares)})`);
  await go("/assignments/p08?interval=iv_7");
  ok((await p.getByTestId("institutions-form").innerText()).includes("(role: "), "a PGY-2 assignment shows the role's shares beside its own");

  // ── a role's own rules, made by talking to the AI on its page ──
  await go("/roles/role_pgy2");
  ok(await p.getByTestId("role-rules").isVisible() && (await p.locator("#role-rules").innerText()).includes("Add a rule for PGY-2"), "the role page has its rules and the AI conversation");
  await p.getByLabel("Describe the rule").fill("No more than 2 nights in a row");
  await p.getByRole("button", { name: "Send", exact: true }).click();
  await p.locator('[data-testid="describe-log"] .mr-6').last().waitFor();
  const proposed = await p.locator('[data-testid="proposed-rule"]').count();
  if (proposed) {
    const rb = await p.locator('[data-testid="read-back"]').innerText();
    ok(/PGY-2/.test(rb), `the proposal is for PGY-2 whatever was said (${rb})`);
    await p.getByTestId("confirm-publish").click(); await p.waitForURL(/\/roles\/role_pgy2\?notice=/);
    const rules = await q(`select r.scope, r.template, t."roleId" from "Rule" r join "RuleTarget" t on t."ruleId" = r.id where t."roleId" = 'role_pgy2' and r.status = 'PUBLISHED'`);
    ok(rules.some((x) => x.scope === "ROLE"), "confirmed: saved and published as a PGY-2 rule, and back on the role's page");
    ok((await p.getByTestId("role-rules").innerText()).includes("PGY-2"), "it is listed under the role's rules");
  } else ok(false, "the AI (or the built-in reader) proposed a rule from the role's page: " + (await p.getByTestId("describe-log").innerText()).slice(0, 200));

  // ── archiving an interval ──
  await go("/intervals/iv_6");
  await p.getByTestId("archive-interval").click(); await p.waitForURL(/\/intervals\?notice=/);
  ok(!(await p.locator("table").first().innerText()).includes("Block 6"), "an archived interval leaves the Intervals list");
  await go("/intervals?archived=1");
  ok((await p.locator("table").first().innerText()).includes("Block 6"), "Show archived brings it back");
  await go("/assignments");
  ok(!(await p.getByTestId("assignment-people").innerText()).includes("Block 6"), "and it is left off the Assignments columns");
  await go("/calendar?mode=interval&iv=iv_6");
  ok((await p.locator("body").innerText()).includes("Block 6"), "its schedule stays on the calendar");
  await go("/intervals/iv_6");
  ok((await p.locator("body").innerText()).includes("This interval is archived"), "its page says it is archived");
  await p.getByTestId("archive-interval").click(); await p.waitForURL(/notice=/);
  await go("/intervals");
  ok((await p.locator("table").first().innerText()).includes("Block 6"), "Restore to the list puts it back");

  ok(!errors.length, `no browser errors${errors.length ? ": " + errors.join(" | ") : ""}`);
  console.log(`\n${pass} passed, ${fails.length} failed`);
  await b.close(); await pg.end();
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
