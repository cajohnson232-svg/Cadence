// Notifications: shown in the app (the bell), and emailed when email is set up and the person has not turned it off.
//
// notify() saves them, inside the caller's transaction when given one, so a notification exists exactly when the change
// it reports was saved. sendPending() then emails what is waiting; it is called after the change is saved and again on
// later requests, so an email that failed (or a server that restarted) is retried.
import { db, type Tx } from "./db";
import { emailConfigured, sendEmail } from "./email";
import { siteOrigin } from "./auth";

export type Note = { userId: string; programId?: string | null; kind: string; title: string; body: string; link?: string | null };

const MAX_TRIES = 5;

export async function notify(notes: Note[], tx?: Tx): Promise<void> {
  const list = notes.filter((n, i) => notes.findIndex((m) => m.userId === n.userId && m.kind === n.kind && m.title === n.title) === i);
  if (!list.length) return;
  const c = tx ?? db;
  const users = await c.user.findMany({ where: { id: { in: list.map((n) => n.userId) } }, select: { id: true, emailNotifications: true, disabledAt: true } });
  const pref = new Map(users.map((u) => [u.id, u]));
  const mail = emailConfigured();
  await c.notification.createMany({
    data: list.filter((n) => pref.has(n.userId)).map((n) => ({
      userId: n.userId, programId: n.programId ?? null, kind: n.kind, title: n.title.slice(0, 200), body: n.body.slice(0, 2000), link: n.link ?? null,
      emailStatus: pref.get(n.userId)!.disabledAt ? "NONE" : !mail ? "UNSET" : pref.get(n.userId)!.emailNotifications ? "PENDING" : "OFF",
    })),
  });
}

/** Email the notifications that are waiting (a few at a time). Safe to call from several requests at once: each one
 *  claims its rows before sending, so nothing is emailed twice. */
export async function sendPending(limit = 25): Promise<number> {
  if (!emailConfigured()) return 0;
  const waiting = await db.notification.findMany({ where: { emailStatus: "PENDING" }, orderBy: { createdAt: "asc" }, take: limit, include: { user: true } });
  let sent = 0;
  const origin = await siteOrigin().catch(() => process.env.SITE_URL ?? "");
  for (const n of waiting) {
    const claimed = await db.notification.updateMany({ where: { id: n.id, emailStatus: "PENDING" }, data: { emailStatus: "SENDING" } });
    if (!claimed.count) continue;
    const r = await sendEmail({
      to: n.user.email, subject: n.title,
      text: `${n.body}\n\n${n.link ? `Open it in Cadence: ${origin}${n.link}\n\n` : ""}You get these emails because you use Cadence. Turn them off on your account page: ${origin}/account`,
    });
    const tries = Number(/tries=(\d+)/.exec(n.emailError ?? "")?.[1] ?? 0) + 1;
    await db.notification.update({ where: { id: n.id }, data: r.ok
      ? { emailStatus: "SENT", emailedAt: new Date(), emailError: null }
      : { emailStatus: tries >= MAX_TRIES ? "FAILED" : "PENDING", emailError: `tries=${tries} ${r.error}` } });
    if (r.ok) sent++;
  }
  return sent;
}

/** Start sending without making the person wait for it. */
export function sendSoon() {
  if (!emailConfigured()) return;
  void sendPending().catch(() => undefined);
}

// ───────────────────────────── who to tell ─────────────────────────────

/** Everyone who can sign in to a group (optionally only some access levels). */
export async function groupPeople(programId: string, access?: ("ADMIN" | "CHIEF" | "RESIDENT")[]) {
  const ms = await db.membership.findMany({ where: { programId, ...(access ? { access: { in: access } } : {}), user: { disabledAt: null, passwordHash: { not: null } } }, select: { userId: true, participantId: true } });
  return ms;
}

/** The sign-in of the person behind a participant, if they have one. */
export async function userOfParticipant(participantId: string): Promise<string | null> {
  return (await db.membership.findUnique({ where: { participantId }, select: { userId: true } }))?.userId ?? null;
}
