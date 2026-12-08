// The frame around a resident's pages (/me, /me/calendar): their group, links, and messages in the address.
import Link from "next/link";
import type { Session } from "@/lib/auth";
import { signOut } from "@/app/actions";
import { Flash } from "@/components/entity-pages";
import { Bell, GroupMenu, SupportBar } from "@/components/org-bar";

export function ResidentShell({ s, sp, wide = false, children }: { s: Session; sp: Record<string, string | string[] | undefined>; wide?: boolean; children: React.ReactNode }) {
  return (
    <><SupportBar s={s} /><div className={wide ? "mx-auto max-w-7xl px-5 py-6" : "mx-auto max-w-5xl px-5 py-6"}>
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4 print:hidden">
        <div><div className="text-lg font-semibold tracking-tight text-brand-dark">Cadence</div><GroupMenu s={s} /></div>
        <nav className="flex flex-wrap items-center gap-4 text-sm" aria-label="Main">
          <Link href="/me" className="text-brand hover:underline">My schedule</Link>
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
    </div></>
  );
}
