// New accounts and welcome messages.
//
// Every new account gets a temporary password. It is emailed when email is set up; otherwise the administrator who
// made the account sees it once (see revealOnce in auth.ts) and passes it on. A person who already has their own
// password (someone joining a second group) keeps it and is told about the new group instead.
import { db } from "./db";
import { siteOrigin } from "./auth";
import { grantAccess, issueTempPassword, TEMP_PASSWORD_DAYS } from "./accounts";
import { emailConfigured, sendEmail } from "./email";
import { notify, sendSoon } from "./notify";

export type Welcome =
  | { kind: "emailed"; email: string }
  | { kind: "reveal"; name: string; email: string; password: string; expires: string }
  | { kind: "existing"; email: string };

/** Give a brand-new account (or one that has never been used) a temporary password, and email it if possible. */
export async function welcomeNewAccount(userId: string, where: { groupName: string; byName: string }): Promise<Welcome> {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const { password, expiresAt } = await issueTempPassword(userId);
  const origin = await siteOrigin();
  if (emailConfigured()) {
    const sent = await sendEmail({
      to: user.email,
      subject: `Your Cadence account for ${where.groupName}`,
      text: [
        `Hello ${user.name},`, "",
        `${where.byName} has given you a Cadence account for ${where.groupName}, where you can see your schedule, ask for time off and request swaps.`, "",
        `Sign in at: ${origin}/login`, `Email: ${user.email}`, `Temporary password: ${password}`, "",
        `The first time you sign in you will choose your own password. The temporary password stops working after ${TEMP_PASSWORD_DAYS} days; if it has, ask ${where.byName} for a new one.`,
      ].join("\n"),
    });
    if (sent.ok) return { kind: "emailed", email: user.email };
  }
  return { kind: "reveal", name: user.name, email: user.email, password, expires: expiresAt.toISOString() };
}

/** Make sure a participant can sign in: an account (found by their email, or created) linked to them as a resident of
 *  their group, and a welcome. Used when a participant is added, and from Sign-in & access. */
export async function giveParticipantSignIn(participantId: string, by: { programId: string; programName: string; userId: string; userName: string },
  opts: { fresh?: boolean } = {}): Promise<{ ok: true; welcome: Welcome } | { ok: false; error: string }> {
  const p = await db.participant.findFirst({ where: { id: participantId, programId: by.programId } });
  if (!p) return { ok: false, error: "That participant does not exist." };
  if (!p.email?.trim()) return { ok: false, error: "Add an email address for this participant first." };
  const g = await grantAccess(by.programId, { name: `${p.firstName} ${p.lastName}`, email: p.email, access: "RESIDENT", participantId });
  if (!g.ok) return g;
  const user = await db.user.findUniqueOrThrow({ where: { id: g.userId } });
  // someone who already uses Cadence keeps their password and is told about the new group
  if (user.passwordHash && !user.mustChangePassword && !opts.fresh) {
    await notify([{ userId: user.id, programId: by.programId, kind: "account", title: `You now have access to ${by.programName}`,
      body: `${by.userName} added you to ${by.programName} in Cadence. Sign in with your usual password and choose ${by.programName} from the group menu.`, link: "/me" }]);
    sendSoon();
    return { ok: true, welcome: { kind: "existing", email: user.email } };
  }
  return { ok: true, welcome: await welcomeNewAccount(user.id, { groupName: by.programName, byName: by.userName }) };
}

/** The sentence an administrator sees after a welcome. */
export function welcomeWords(w: Welcome): string {
  if (w.kind === "emailed") return `Sign-in details were emailed to ${w.email}.`;
  if (w.kind === "existing") return `${w.email} already has a Cadence account; they were told about this group.`;
  return `Their account is ready. Email is not set up yet, so give them the temporary password shown on this page.`;
}
