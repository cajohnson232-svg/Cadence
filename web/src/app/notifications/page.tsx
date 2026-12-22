// Your notifications: everything Cadence has told you, newest first.
import Link from "@/components/glink";
import { getSession, requireAccount } from "@/lib/auth";
import { db } from "@/lib/db";
import { markAllRead, openNotification } from "@/app/org-actions";
import { Card } from "@/components/ui/misc";
import { Button } from "@/components/ui/button";
import { fmtWhen } from "@/lib/schedule-view";
import { sendSoon } from "@/lib/notify";

export default async function Notifications() {
  const acc = await requireAccount();
  const s = await getSession();
  sendSoon();                                              // emails still waiting (a failure, a restart) go out now
  const list = await db.notification.findMany({ where: { userId: acc.userId }, orderBy: { createdAt: "desc" }, take: 100, include: { program: true } });
  const unread = list.filter((n) => !n.readAt).length;
  const tz = s ? (await db.program.findUnique({ where: { id: s.programId } }))?.timezone ?? "America/Chicago" : "America/Chicago";
  const home = !s ? (acc.companyAdmin ? "/company" : "/system") : s.access === "RESIDENT" ? "/me" : "/intervals";
  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <Link href={home} className="text-sm text-brand hover:underline">← Back</Link>
      <div className="mt-2 flex items-center justify-between">
        <h1 className="text-xl font-semibold tracking-tight">Notifications</h1>
        {unread > 0 && <form action={markAllRead}><Button variant="outline" size="sm">Mark all {unread} as read</Button></form>}
      </div>
      <p className="mt-1 text-sm text-muted">
        {acc.email} · <Link href="/account" className="text-brand hover:underline">Email settings</Link>
      </p>
      {!list.length && <Card className="mt-6 p-5 text-sm text-muted">Nothing yet. You will see published schedules, swaps and changes to your shifts here.</Card>}
      <ul className="mt-6 space-y-2" data-testid="notifications">
        {list.map((n) => (
          <li key={n.id}>
            <form action={openNotification.bind(null, n.id)}>
              <button className={`block w-full rounded-lg border px-4 py-3 text-left hover:bg-surface ${n.readAt ? "border-line bg-white" : "border-brand/40 bg-brand-soft/40"}`}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className={`text-sm ${n.readAt ? "" : "font-semibold"}`}>{n.title}</span>
                  <span className="shrink-0 text-xs text-muted">{fmtWhen(n.createdAt, tz)}</span>
                </div>
                <div className="mt-0.5 text-sm text-ink/80">{n.body}</div>
                {n.program && <div className="mt-1 text-[11px] text-muted">{n.program.name}</div>}
              </button>
            </form>
          </li>
        ))}
      </ul>
    </main>
  );
}
