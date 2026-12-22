// Pieces shown around every signed-in page: which group you are in (and switching), the notification bell, the bar
// that tells Cadence support whether they are view-only or editing, and a new account's temporary password, once.
import Link from "@/components/glink";
import { db } from "@/lib/db";
import { groupsFor, readReveals, type Account, type Session } from "@/lib/auth";
import { dismissReveal, setSupportEdit, switchGroup } from "@/app/org-actions";
import { fmtDate } from "@/lib/util";

/** The group you are in, and the others you can switch to. Also links to the system and company consoles. */
export async function GroupMenu({ s }: { s: Session }) {
  const groups = await groupsFor(s);
  const others = groups.filter((g) => g.programId !== s.programId);
  const consoles = [
    ...(s.systemAdminOf.length ? [{ href: "/system", label: s.systemAdminOf.length > 1 ? "Your systems" : "System administration" }] : []),
    ...(s.companyAdmin ? [{ href: "/company", label: "Company console" }] : []),
  ];
  const label = <><span className="font-medium text-ink">{s.programName}</span>{s.systemName !== s.programName && <span className="block text-[11px] text-muted">{s.systemName}</span>}</>;
  if (!others.length && !consoles.length) return <div className="text-xs">{label}</div>;
  return (
    <details className="group relative text-xs" data-testid="group-menu">
      <summary className="cursor-pointer list-none rounded-md px-1 py-0.5 hover:bg-surface">{label}<span className="text-muted"> ▾</span></summary>
      <div className="absolute z-20 mt-1 w-64 max-w-[calc(100vw-2rem)] rounded-md border border-line bg-white p-1 shadow-lg">
        {others.length > 0 && <div className="px-2 pb-1 pt-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted">Switch group</div>}
        {others.map((g) => (
          <form key={g.programId} action={switchGroup.bind(null, g.programId)}>
            <button className="block w-full rounded px-2 py-1.5 text-left hover:bg-surface">
              <span className="text-ink">{g.programName}</span>
              <span className="block text-[11px] text-muted">{g.systemName}{g.via === "system" ? " · as system administrator" : ""}</span>
            </button>
          </form>
        ))}
        {consoles.length > 0 && <div className="mt-1 border-t border-line pt-1">
          {consoles.map((c) => <Link key={c.href} href={c.href} className="block rounded px-2 py-1.5 text-brand hover:bg-surface">{c.label}</Link>)}
        </div>}
      </div>
    </details>
  );
}

/** A link to your notifications, with how many are unread. */
export async function Bell({ acc }: { acc: Account }) {
  const unread = await db.notification.count({ where: { userId: acc.userId, readAt: null } });
  return (
    <Link href="/notifications" className="text-brand hover:underline" data-testid="bell">
      Notifications{unread > 0 && <span className="ml-1 rounded-full bg-brand px-1.5 text-[11px] font-semibold text-white" data-testid="unread">{unread}</span>}
    </Link>
  );
}

/** Shown across the top while Cadence support is inside a customer's group. */
export function SupportBar({ s }: { s: Session }) {
  if (!s.support) return null;
  const edit = s.support.edit;
  return (
    <div className={`flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-sm print:hidden ${edit ? "bg-red-50 text-red-900" : "bg-amber-50 text-amber-900"}`} data-testid="support-bar">
      <span><strong>Cadence support</strong> · {s.programName} ({s.systemName}) · {edit ? "Editing: every change is logged under your name." : "View-only."}</span>
      <form action={setSupportEdit.bind(null, !edit)}>
        <button className="rounded border border-current px-2 py-0.5 text-xs font-medium hover:bg-white/60" data-testid="support-edit">{edit ? "Back to view-only" : "Turn on Edit"}</button>
      </form>
      <Link href="/company" className="text-xs underline">Company console</Link>
    </div>
  );
}

/** New accounts' temporary passwords (when they could not be emailed), for the administrator to pass on. Shown only
 *  where it is placed (Sign-in & access, the Participants list, the consoles): with a group, only that group's; each one
 *  until it is hidden or 10 minutes pass. */
export async function RevealBox({ programId }: { programId?: string } = {}) {
  const all = await readReveals();
  const list = programId === undefined ? all : all.filter((r) => r.programId === programId);
  if (!list.length) return null;
  const site = process.env.SITE_URL ? `${process.env.SITE_URL.replace(/\/+$/, "")}/login` : "this site's sign-in page";
  return (
    <div className="mb-5 space-y-3" data-testid="reveals">
      {list.map((r) => (
        <div key={r.id} className="rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm" role="status" data-testid="reveal">
          <div className="font-semibold">Sign-in details for {r.name}{programId === undefined && r.group ? <span className="font-normal text-muted"> · {r.group}</span> : null}</div>
          <p className="mt-1 text-amber-900">Email is not set up yet, so pass these on yourself (in person, by text, or by email from your own account). They stay here until you hide them, for 10 minutes at most; after that, give them a new temporary password from Sign-in &amp; access.</p>
          <dl className="mt-3 grid grid-cols-[8rem_1fr] gap-y-1">
            <dt className="text-muted">Sign in at</dt><dd>{site}</dd>
            <dt className="text-muted">Email</dt><dd>{r.email}</dd>
            <dt className="text-muted">Temporary password</dt><dd><code className="rounded bg-white px-1.5 py-0.5 text-base" data-testid="temp-password">{r.password}</code></dd>
            <dt className="text-muted">Works until</dt><dd>{fmtDate(new Date(r.expires))}; they choose their own password the first time they sign in.</dd>
          </dl>
          <form action={dismissReveal.bind(null, r.id ?? "")} className="mt-3"><button className="text-xs font-medium text-brand hover:underline">I have passed it on: hide it</button></form>
        </div>
      ))}
      {list.length > 1 && <form action={dismissReveal.bind(null, "")}><button className="text-xs font-medium text-brand hover:underline">Hide all {list.length}</button></form>}
    </div>
  );
}
