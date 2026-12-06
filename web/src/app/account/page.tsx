// Your own account: who you are signed in as, your password, and email notifications. Also where a person who signed
// in with a temporary password chooses their own (they are sent here until they do).
import Link from "next/link";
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

export default async function Account({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const acc = await requireAccount({ tempPasswordOk: true });
  const s = await getSession();
  const user = await db.user.findUniqueOrThrow({ where: { id: acc.userId } });
  const tz = s ? (await db.program.findUniqueOrThrow({ where: { id: s.programId } })).timezone : "America/Chicago";
  const level = !s ? (acc.companyAdmin ? "Company administrator" : "System administrator")
    : s.support ? "Cadence support" : s.systemAdmin ? "System administrator" : s.access === "ADMIN" ? "Administrator" : s.access === "CHIEF" ? "Chief" : "Resident";
  const home = !s ? (acc.companyAdmin ? "/company" : "/system") : s.access === "RESIDENT" ? "/me" : "/intervals";
  const first = user.mustChangePassword;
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
        <Card className="mt-5 p-5">
          <h2 className="text-base font-semibold">Signed in somewhere you no longer use?</h2>
          <p className="mt-1 text-sm text-muted">This signs you out on every device, including this one. Your password stays the same.</p>
          <form action={signOutEverywhere} className="mt-3"><Button variant="outline">Sign out everywhere</Button></form>
        </Card>
      </>}
    </main>
  );
}
