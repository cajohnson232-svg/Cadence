import Link from "@/components/glink";
import { keepGroupInAddress, requireAdmin } from "@/lib/auth";
import { GroupBase } from "@/components/glink";
import { signOut } from "@/app/actions";
import { Nav } from "@/components/nav";
import { MobileChrome } from "@/components/mobile-chrome";
import { Bell, GroupMenu, SupportBar } from "@/components/org-bar";
import { GroupStamp } from "@/components/group-stamp";
import { db } from "@/lib/db";

// Desktop (1024px and up): the sidebar. Phones and tablets: a top bar, a menu drawer and (phones) bottom tabs.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const s = await requireAdmin();
  await keepGroupInAddress(s);                     // the group in the web address (21 Dec 2026)
  const [swaps, unread] = await Promise.all([
    db.swapRequest.count({ where: { programId: s.programId, status: "REQUESTED", approvedAt: null } }),
    db.notification.count({ where: { userId: s.userId, readAt: null } }),
  ]);
  const role = s.support ? "Cadence support" : s.systemAdmin ? "System Administrator" : "Group Administrator";
  const account = (
    <div className="text-xs text-muted">
      <div className="font-medium text-ink">{s.userName}</div>
      <div>{role}</div>
    </div>
  );
  return (
    <GroupBase code={s.programCode}>
    <div className="flex min-h-screen flex-col">
      <GroupStamp programId={s.programId} programName={s.programName} programCode={s.programCode} scoped={s.scoped} />
      <SupportBar s={s} />
      <MobileChrome brand="Cadence" group={s.programName} bellHref="/notifications" unread={unread}
        tabs={[
          { href: "/calendar", label: "Calendar", icon: "calendar", testid: "tab-calendar" },
          { href: "/intervals", label: "Intervals", icon: "intervals", testid: "tab-intervals" },
          { href: "/swaps", label: "Swaps", icon: "swaps", badge: swaps, testid: "tab-swaps" },
          { href: "/rules", label: "Rules", icon: "rules", testid: "tab-rules" },
        ]}>
        <div className="mb-4 px-2.5"><GroupMenu s={s} /></div>
        <Nav owner={s.access === "ADMIN"} swaps={swaps} />
        <div className="mt-5 space-y-2 border-t border-line px-2.5 pt-4">
          {account}
          <div className="flex flex-wrap gap-x-4 text-sm">
            <Link href="/notifications" className="text-brand">Notifications{unread ? ` (${unread})` : ""}</Link>
            <Link href="/account" className="text-brand">Your account</Link>
            <form action={signOut}><button className="py-2.5 text-[15px] text-brand">Sign out</button></form>
          </div>
        </div>
      </MobileChrome>
      <div className="flex flex-1">
        <aside className="hidden w-60 shrink-0 border-r border-line bg-white px-3 py-4 lg:block print:hidden">
          <div className="mb-5 px-2.5">
            <div className="text-lg font-semibold tracking-tight text-brand-dark">Cadence</div>
            <GroupMenu s={s} />
          </div>
          <Nav owner={s.access === "ADMIN"} swaps={swaps} />
          <div className="mt-6 border-t border-line px-2.5 pt-3 text-xs text-muted">
            <div className="font-medium text-ink">{s.userName}</div>
            <div>{role}</div>
            <div className="mt-1"><Bell acc={s} /></div>
            <div className="mt-1 flex gap-3">
              <Link href="/account" className="text-brand hover:underline">Your account</Link>
              <form action={signOut}><button className="text-brand hover:underline">Sign out</button></form>
            </div>
          </div>
        </aside>
        <main className="min-w-0 flex-1 px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-4 md:px-6 md:pb-8 md:pt-6 lg:px-8"
          style={{ paddingLeft: "max(1rem, env(safe-area-inset-left))", paddingRight: "max(1rem, env(safe-area-inset-right))" }}>
          {children}
        </main>
      </div>
    </div>
    </GroupBase>
  );
}
