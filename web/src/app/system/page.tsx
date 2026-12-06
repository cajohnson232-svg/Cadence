// System administration: the groups of a system, who administers the system and each group, and its institutions.
// For system administrators (their own systems) and Cadence staff (any system).
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireAccount } from "@/lib/auth";
import { db } from "@/lib/db";
import { addGroupAdmin, addSystemAdmin, createGroup, removeSystemAdmin, renameSystem, switchGroup } from "@/app/org-actions";
import { ConsoleShell, TimezoneSelect } from "@/components/console-shell";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Badge, Card, td, th } from "@/components/ui/misc";
import { TIMEZONES } from "@/lib/domain";

export default async function SystemPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const acc = await requireAccount();
  const mine = await db.system.findMany({ where: acc.companyAdmin ? {} : { id: { in: acc.systemAdminOf }, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  if (!mine.length) redirect("/");
  const id = sp.id && mine.some((m) => m.id === sp.id) ? sp.id : mine.length === 1 ? mine[0].id : null;

  if (!id) return (
    <ConsoleShell acc={acc} title="Systems" sp={sp}>
      <h1 className="text-xl font-semibold tracking-tight">Choose a system</h1>
      <ul className="mt-4 space-y-2">{mine.map((m) => <li key={m.id}><Link href={`/system?id=${m.id}`} className="text-brand hover:underline">{m.name}</Link></li>)}</ul>
    </ConsoleShell>
  );

  const sys = await db.system.findUniqueOrThrow({
    where: { id },
    include: {
      programs: { orderBy: { name: "asc" }, include: { memberships: { where: { access: { in: ["ADMIN", "CHIEF"] } }, include: { user: true } }, _count: { select: { participants: true } } } },
      admins: { include: { user: true }, orderBy: { createdAt: "asc" } },
      institutions: { where: { archivedAt: null }, orderBy: { name: "asc" } },
    },
  });
  return (
    <ConsoleShell acc={acc} title={`System administration · ${sys.name}`} sp={sp}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight" data-testid="system-name">{sys.name}</h1>
          <p className="mt-1 text-sm text-muted">{sys.programs.length} group{sys.programs.length === 1 ? "" : "s"} · {sys.institutions.length} institution{sys.institutions.length === 1 ? "" : "s"} · system administrators can work in every group here.</p>
        </div>
        <form action={renameSystem.bind(null, sys.id)} className="flex gap-2"><Input name="name" defaultValue={sys.name} className="w-64" aria-label="System name" /><Button variant="outline">Rename</Button></form>
      </div>

      <h2 className="mt-6 text-base font-semibold">Groups</h2>
      <Card className="mt-2 overflow-x-auto">
        <table className="w-full" data-testid="groups">
          <thead className="border-b border-line bg-surface"><tr><th className={th}>Group</th><th className={th}>Participants</th><th className={th}>Administrators and chiefs</th><th className={th}>Add an administrator or chief</th></tr></thead>
          <tbody className="divide-y divide-line">
            {sys.programs.map((p) => (
              <tr key={p.id}>
                <td className={td}>
                  <form action={switchGroup.bind(null, p.id)}><button className="font-medium text-brand hover:underline">{p.name}</button></form>
                  <div className="text-xs text-muted">{p.shortCode} · {p.timezone.replace("America/", "").replace(/_/g, " ")}</div>
                  {p.archivedAt && <Badge>Archived</Badge>}
                </td>
                <td className={td}>{p._count.participants}</td>
                <td className={td}>{p.memberships.length
                  ? <ul>{p.memberships.map((m) => <li key={m.id}>{m.user.name} <span className="text-xs text-muted">· {m.access === "ADMIN" ? "administrator" : "chief"}</span></li>)}</ul>
                  : <span className="text-muted">None yet</span>}</td>
                <td className={td}>
                  <form action={addGroupAdmin.bind(null, p.id)} className="flex flex-wrap items-center gap-2">
                    <Input name="name" placeholder="Name" required className="w-32" aria-label={`Name, for ${p.name}`} />
                    <Input name="email" type="email" placeholder="Email" required className="w-44" aria-label={`Email, for ${p.name}`} />
                    <select name="access" className="h-9 rounded-md border border-line bg-white px-2 text-sm" aria-label="Access"><option value="ADMIN">Administrator</option><option value="CHIEF">Chief</option></select>
                    <Button size="sm" variant="outline">Add</Button>
                  </form>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-base font-semibold">Add a group</h2>
          <p className="mt-1 text-sm text-muted">A group makes its own schedules: its own people, roles, shifts and rules. It works at this system&apos;s institutions. It starts with the standard rules, shift categories and PGY roles.</p>
          <form action={createGroup.bind(null, sys.id)} className="mt-4 space-y-3">
            <div><Label htmlFor="gName">Name</Label><Input id="gName" name="name" required placeholder="Pediatric EM" /></div>
            <div><Label htmlFor="gTz">Time zone</Label><TimezoneSelect zones={TIMEZONES} /></div>
            <Button>Add group</Button>
          </form>
        </Card>

        <Card className="p-5">
          <h2 className="text-base font-semibold">System administrators</h2>
          <p className="mt-1 text-sm text-muted">They can work in every group of {sys.name}, add groups, and decide who administers them.</p>
          <ul className="mt-3 divide-y divide-line text-sm" data-testid="system-admins">
            {sys.admins.map((a) => (
              <li key={a.id} className="flex items-center justify-between py-2">
                <span>{a.user.name} <span className="text-muted">· {a.user.email}</span>{a.userId === acc.userId && <span className="text-muted"> (you)</span>}</span>
                <form action={removeSystemAdmin.bind(null, sys.id, a.userId)}><button className="text-xs text-red-700 hover:underline">Remove</button></form>
              </li>
            ))}
            {!sys.admins.length && <li className="py-2 text-muted">None yet.</li>}
          </ul>
          <form action={addSystemAdmin.bind(null, sys.id)} className="mt-3 grid grid-cols-[1fr_1fr_auto] items-end gap-2">
            <div><Label htmlFor="saName">Name</Label><Input id="saName" name="name" required /></div>
            <div><Label htmlFor="saEmail">Email</Label><Input id="saEmail" name="email" type="email" required /></div>
            <Button variant="outline">Add</Button>
          </form>
        </Card>
      </div>

      <h2 className="mt-8 text-base font-semibold">Institutions</h2>
      <p className="mt-1 text-sm text-muted">Shared by every group in {sys.name}. Add or change them from Institutions inside any of its groups.</p>
      <ul className="mt-2 flex flex-wrap gap-2 text-sm">
        {sys.institutions.map((i) => <li key={i.id}><Badge>{i.shortCode} · {i.name}</Badge></li>)}
        {!sys.institutions.length && <li className="text-muted">None yet.</li>}
      </ul>
    </ConsoleShell>
  );
}
