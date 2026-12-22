// The frame around a resident's pages (/me, /me/calendar): their group, links, and messages in the address.
// Desktop (1024px and up): the header with links. Phones and tablets: the top bar, a menu drawer and (phones) bottom tabs.
import Link from "@/components/glink";
import { keepGroupInAddress, type Session } from "@/lib/auth";
import { GroupBase } from "@/components/glink";
import { signOut } from "@/app/actions";
import { db } from "@/lib/db";
import { Flash } from "@/components/entity-pages";
import { MobileChrome } from "@/components/mobile-chrome";
import { Bell, GroupMenu, SupportBar } from "@/components/org-bar";
import { GroupStamp } from "@/components/group-stamp";

export async function ResidentShell({ s, sp, wide = false, children }: { s: Session; sp: Record<string, string | string[] | undefined>; wide?: boolean; children: React.ReactNode }) {
  await keepGroupInAddress(s);                     // the group in the web address (21 Dec 2026)
  const unread = await db.notification.count({ where: { userId: s.userId, readAt: null } });
  // swaps waiting on this person's answer
  const waiting = s.participantId ? await db.swapParty.count({ where: { participantId: s.participantId, decision: "PENDING", swapRequest: { status: "REQUESTED" } } }) : 0;
  return (
    <GroupBase code={s.programCode}>
      <GroupStamp programId={s.programId} programName={s.programName} programCode={s.programCode} scoped={s.scoped} />
      <SupportBar s={s} />
      <MobileChrome brand="Cadence" group={s.programName} bellHref="/notifications" unread={unread}
        tabs={[
          { href: "/me", label: "Schedule", icon: "home", testid: "tab-me" },
          { href: "/me/swaps", label: "Swaps", icon: "swaps", badge: waiting, testid: "tab-swaps" },
          { href: "/me/calendar", label: "Calendar", icon: "calendar", testid: "tab-calendar" },
          { href: "/notifications", label: "Alerts", icon: "bell", badge: unread, testid: "tab-alerts" },
          { href: "/account", label: "Account", icon: "account", testid: "tab-account" },
        ]}>
        <div className="mb-4 px-2.5"><GroupMenu s={s} /></div>
        <div className="space-y-1 px-1 [&_a]:block [&_a]:rounded-md [&_a]:px-2.5 [&_a:hover]:bg-surface">
          <Link href="/me">My schedule</Link>
          <Link href="/me/swaps">Shift swaps{waiting ? ` (${waiting})` : ""}</Link>
          <Link href="/me/calendar">Calendar</Link>
          <Link href="/notifications">Notifications{unread ? ` (${unread})` : ""}</Link>
          <Link href="/account">Your account</Link>
          {s.access !== "RESIDENT" && <Link href="/intervals">Admin screens</Link>}
        </div>
        <div className="mt-5 border-t border-line px-2.5 pt-4 text-sm">
          <div className="font-medium">{s.userName}</div>
          <form action={signOut}><button className="py-2.5 text-[15px] text-brand">Sign out</button></form>
        </div>
      </MobileChrome>
      <div className={(wide ? "max-w-7xl" : "max-w-5xl") + " mx-auto px-4 pb-[calc(5.5rem+env(safe-area-inset-bottom))] pt-4 md:px-5 md:pb-8 md:pt-6"}
        style={{ paddingLeft: "max(1rem, env(safe-area-inset-left))", paddingRight: "max(1rem, env(safe-area-inset-right))" }}>
        <header className="mb-6 hidden flex-wrap items-center justify-between gap-3 border-b border-line pb-4 lg:flex print:hidden">
          <div><div className="text-lg font-semibold tracking-tight text-brand-dark">Cadence</div><GroupMenu s={s} /></div>
          <nav className="flex flex-wrap items-center gap-4 text-sm" aria-label="Main">
            <Link href="/me" className="text-brand hover:underline">My schedule</Link>
            <Link href="/me/swaps" className="text-brand hover:underline" data-testid="nav-swaps">Shift swaps{waiting ? <span className="ml-1 rounded-full bg-amber-100 px-1.5 text-xs font-semibold text-amber-800">{waiting}</span> : null}</Link>
            <Link href="/me/calendar" className="text-brand hover:underline">Calendar</Link>
            {s.access !== "RESIDENT" && <Link href="/intervals" className="text-brand hover:underline">Admin screens</Link>}
            <span className="text-muted">{s.userName}</span>
            <Bell acc={s} />
            <Link href="/account" className="text-brand hover:underline">Your account</Link>
            <form action={signOut}><button className="text-brand hover:underline">Sign out</button></form>
          </nav>
        </header>
        <Flash sp={sp as Record<string, string | undefined>} />
        {children}
      </div>
    </GroupBase>
  );
}
