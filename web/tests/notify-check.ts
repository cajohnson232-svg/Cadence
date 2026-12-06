// Notifications and email: saved for the app, emailed only when email is set up and the person wants it, and a
// welcome email carries the temporary password (which is never saved anywhere but as a hash).
// npm run db:reset && npx tsx tests/notify-check.ts
import "dotenv/config";
import { readFileSync, rmSync } from "node:fs";
import { db } from "../src/lib/db";
import { notify, sendPending } from "../src/lib/notify";
import { welcomeNewAccount } from "../src/lib/onboarding";
import { signIn } from "../src/lib/accounts";

let failed = 0;
const ok = (c: boolean, what: string) => { console.log(c ? "ok  " : "FAIL", what); if (!c) failed++; };
const LOG = "/tmp/cadence-notify-check.jsonl";

async function main() {
  process.env.SITE_URL = "https://cadence.example.org";
  delete process.env.EMAIL_PROVIDER;
  const pat = await db.user.findUniqueOrThrow({ where: { email: "coordinator@example.org" } });
  const adams = await db.user.findUniqueOrThrow({ where: { email: "adams@example.org" } });

  await notify([{ userId: adams.id, programId: "prog_demo", kind: "test", title: "No email yet", body: "b" }]);
  ok((await db.notification.findFirstOrThrow({ where: { title: "No email yet" } })).emailStatus === "UNSET", "without email set up, a notification is kept for the app only");

  rmSync(LOG, { force: true });
  process.env.EMAIL_PROVIDER = "log"; process.env.EMAIL_LOG_FILE = LOG;
  await db.user.update({ where: { id: pat.id }, data: { emailNotifications: false } });
  await notify([
    { userId: adams.id, programId: "prog_demo", kind: "test", title: "Hello Adams", body: "Your shifts changed.", link: "/me" },
    { userId: pat.id, programId: "prog_demo", kind: "test", title: "Hello Pat", body: "x" },
    { userId: adams.id, programId: "prog_demo", kind: "test", title: "Hello Adams", body: "Your shifts changed.", link: "/me" },
  ]);
  ok((await db.notification.count({ where: { title: "Hello Adams" } })) === 1, "the same notice twice in one go is saved once");
  ok((await db.notification.findFirstOrThrow({ where: { title: "Hello Pat" } })).emailStatus === "OFF", "someone who turned email off is not emailed");
  const n = await sendPending();
  const mails = readFileSync(LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  ok(n === 1 && mails.length === 1 && mails[0].to === "adams@example.org" && mails[0].text.includes("https://cadence.example.org/me"), "a waiting notification is emailed once, with a link into the app");
  ok((await db.notification.findFirstOrThrow({ where: { title: "Hello Adams" } })).emailStatus === "SENT", "and marked sent");
  ok((await sendPending()) === 0, "sending again sends nothing twice");

  const fresh = await db.user.create({ data: { email: "newbie@example.org", name: "New Person" } });
  await db.membership.create({ data: { programId: "prog_demo", userId: fresh.id, access: "CHIEF" } });
  const w = await welcomeNewAccount(fresh.id, { groupName: "Demo EM Residency", byName: "Pat Coordinator" });
  const welcome = readFileSync(LOG, "utf8").trim().split("\n").map((l) => JSON.parse(l)).pop();
  const temp = /Temporary password: (\S+)/.exec(welcome.text)?.[1] ?? "";
  ok(w.kind === "emailed" && welcome.to === "newbie@example.org" && /^[a-z]+-[a-z]+-\d{4}$/.test(temp), "a new account's welcome is emailed with a temporary password");
  ok(!(JSON.stringify(await db.notification.findMany()) + JSON.stringify(await db.user.findUnique({ where: { id: fresh.id } }))).includes(temp), "the temporary password is not saved anywhere");
  const s = await signIn("newbie@example.org", temp, null);
  ok(s.ok && s.home === "/account?first=1", "signing in with it sends them to choose their own password");

  delete process.env.EMAIL_PROVIDER;
  const w2 = await welcomeNewAccount(fresh.id, { groupName: "Demo EM Residency", byName: "Pat Coordinator" });
  ok(w2.kind === "reveal" && /^[a-z]+-[a-z]+-\d{4}$/.test(w2.password), "without email, the new temporary password is handed back to show once");
  ok(!(await signIn("newbie@example.org", temp, null)).ok, "and the earlier temporary password stops working");

  console.log(failed ? `${failed} FAILED` : "NOTIFICATION CHECKS PASSED");
  process.exit(failed ? 1 : 0);
}
main();
