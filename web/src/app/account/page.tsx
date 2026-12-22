// Your own account: who you are signed in as, your password, and email notifications. Also where a person who signed
// in with a temporary password chooses their own (they are sent here until they do).
import Link from "@/components/glink";
import { getSession, requireAccount } from "@/lib/auth";
import { db } from "@/lib/db";
import { signOutEverywhere } from "@/app/account-actions";
import { setEmailNotifications } from "@/app/org-actions";
import { ChangePasswordForm } from "@/components/auth-forms";
import { Flash } from "@/components/entity-pages";
import { Button } from "@/components/ui/button";
import { Card, Notice } from "@/components/ui/misc";
import { fmtWhen } from "@/lib/schedule-view";
import { emailConfigured } from "@/lib/email";
import { requestProfileChange, withdrawProfileRequest } from "@/app/profile-request-actions";
import { Input, Label } from "@/components/ui/input";

export default async function Account({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const acc = await requireAccount({ tempPasswordOk: true });
  const s = await getSession();
  const user = await db.user.findUniqueOrThrow({ where: { id: acc.userId } });
  const tz = s ? (await db.program.findUniqueOrThrow({ where: { id: s.programId } })).timezone : "America/Chicago";
  const level = !s ? (acc.companyAdmin ? "Company administrator" : "System Administrator")
    : s.support ? "Cadence support" : s.systemAdmin ? "System Administrator" : s.access === "ADMIN" ? "Group Administrator" : "Participant";
  const home = !s ? (acc.companyAdmin ? "/company" : "/system") : s.access === "RESIDENT" ? "/me" : "/intervals";
  const first = user.mustChangePassword;
  // (19 Dec 2026) a participant asks their group administrators to change their name, email or phone
  const me = s?.participantId ? await db.participant.findUnique({ where: { id: s.participantId } }) : null;
  const pending = me ? await db.profileRequest.findFirst({ where: { participantId: me.id, status: "PENDING" }, orderBy: { createdAt: "desc" } }) : null;
  return (
    <main className="mx-auto max-w-xl px-4 py-10">
      {!first && <Link href={home} className="text-sm text-brand hover:underline">← Back</Link>}
      <h1 className="mt-2 text-xl font-semibold tracking-tight">{first ? "Choose your password" : "Your account"}</h1>
      <p className="mt-1 text-sm text-muted">{acc.userName} · {acc.email}{s && !first ? ` · ${level} at ${s.programName}` : ""}</p>
      <div className="mt-4"><Flash sp={sp} /></div>
      {first && <div className="mt-4"><Notice tone="amber">You signed in with a temporary password. Choose your own password to continue; type the temporary one as your current password.</Notice></div>}
      <Card className="mt-6 p-5">
        <h2 className="mb-3 text-base font-semibold">{first ? "Your new password" : "Change password"}</h2>
        <ChangePasswordForm email={acc.email} first={first} />
        {!first && user.passwordSetAt && <p className="mt-3 text-xs text-muted">Last changed {fmtWhen(user.passwordSetAt, tz)}.</p>}
      </Card>
      {!first && <>
        <Card className="mt-5 p-5">
          <h2 className="text-base font-semibold">Email notifications</h2>
          <p className="mt-1 text-sm text-muted">
            Published schedules, swaps and changes to your shifts always appear under Notifications.{" "}
            {user.emailNotifications ? "They are also emailed to you." : "They are not emailed to you."}
            {!emailConfigured() && " (Email is not set up on this site yet, so nothing is emailed for now.)"}
          </p>
          <form action={setEmailNotifications.bind(null, !user.emailNotifications)} className="mt-3">
            <Button variant="outline" data-testid="email-toggle">{user.emailNotifications ? "Stop emailing me" : "Email me as well"}</Button>
          </form>
        </Card>
        {me && (
          <Card className="mt-5 p-5" data-testid="profile-request">
            <h2 className="text-base font-semibold">Your name, email and phone</h2>
            <p className="mt-1 text-sm text-muted">On file: {me.firstName} {me.lastName} · {me.email} · {me.phone || "no phone"}. To change any of these, send a request: a group administrator approves it. A new email becomes the one you sign in with.</p>
            {pending && (
              <div className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm" data-testid="profile-pending">
                Waiting for approval: {[pending.firstName || pending.lastName ? `name ${pending.firstName ?? me.firstName} ${pending.lastName ?? me.lastName}` : "", pending.email ? `email ${pending.email}` : "", pending.phone !== null ? `phone ${pending.phone || "(none)"}` : ""].filter(Boolean).join(", ")}.{" "}
                <form action={withdrawProfileRequest.bind(null, pending.id)} className="inline"><button className="text-brand hover:underline">Withdraw</button></form>
              </div>
            )}
            <form action={requestProfileChange} className="mt-3 grid gap-3 sm:grid-cols-2">
              <div><Label htmlFor="pr-first">First name</Label><Input id="pr-first" name="firstName" defaultValue={me.firstName} maxLength={120} /></div>
              <div><Label htmlFor="pr-last">Last name</Label><Input id="pr-last" name="lastName" defaultValue={me.lastName} maxLength={120} /></div>
              <div><Label htmlFor="pr-email">Email</Label><Input id="pr-email" name="email" type="email" defaultValue={me.email} maxLength={200} /></div>
              <div><Label htmlFor="pr-phone">Phone</Label><Input id="pr-phone" name="phone" type="tel" defaultValue={me.phone ?? ""} maxLength={40} /></div>
              <div className="sm:col-span-2"><Label htmlFor="pr-note">Note for your administrators (optional)</Label><Input id="pr-note" name="note" maxLength={500} /></div>
              <div className="sm:col-span-2"><Button variant="outline" data-testid="profile-send">{pending ? "Replace the waiting request" : "Request the change"}</Button></div>
            </form>
          </Card>
        )}
        <Card className="mt-5 p-5">
          <h2 className="text-base font-semibold">Signed in somewhere you no longer use?</h2>
          <p className="mt-1 text-sm text-muted">This signs you out on every device, including this one. Your password stays the same.</p>
          <form action={signOutEverywhere} className="mt-3"><Button variant="outline">Sign out everywhere</Button></form>
        </Card>
      </>}
    </main>
  );
}
