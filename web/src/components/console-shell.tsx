// The frame around the company and system consoles: pages above any one group.
import Link from "@/components/glink";
import { signOut } from "@/app/actions";
import { Bell, RevealBox } from "@/components/org-bar";
import { Flash } from "@/components/entity-pages";
import type { Account } from "@/lib/auth";

export function ConsoleShell({ acc, title, sp, children }: { acc: Account; title: string; sp: Record<string, string | undefined>; children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-6xl px-6 py-6">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-line pb-4">
        <div>
          <div className="text-lg font-semibold tracking-tight text-brand-dark">Cadence</div>
          <div className="text-xs text-muted">{title}</div>
        </div>
        <nav className="flex flex-wrap items-center gap-4 text-sm">
          {acc.companyAdmin && <Link href="/company" className="text-brand hover:underline">Company console</Link>}
          {(acc.systemAdminOf.length > 0 || acc.companyAdmin) && <Link href="/system" className="text-brand hover:underline">Systems</Link>}
          <span className="text-muted">{acc.userName}</span>
          <Bell acc={acc} />
          <Link href="/account" className="text-brand hover:underline">Your account</Link>
          <form action={signOut}><button className="text-brand hover:underline">Sign out</button></form>
        </nav>
      </header>
      <Flash sp={sp} />
      <RevealBox />
      {children}
    </div>
  );
}

export function TimezoneSelect({ name = "timezone", zones }: { name?: string; zones: string[] }) {
  return (
    <select name={name} defaultValue="America/Chicago" className="h-9 w-full rounded-md border border-line bg-white px-2 text-sm">
      {zones.map((z) => <option key={z} value={z}>{z.replace("America/", "").replace("Pacific/", "").replace(/_/g, " ")}</option>)}
    </select>
  );
}
