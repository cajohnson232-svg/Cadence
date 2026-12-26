// System administration: the groups of a system and who administers them. For system administrators and Cadence staff.
// A system administrator for every group sees and does everything here; one limited to some groups sees only those
// groups, and can rename them and choose their group administrators.
import Link from "@/components/glink";
import { redirect } from "@/lib/nav";
import { requireAccount } from "@/lib/auth";
import { db } from "@/lib/db";
import {
  addGroupAdmin, addSystemAdmin, archiveGroup, clearGroup, createGroup, setPostedShifts, removeGroupAdmin, removeSystemAdmin, renameGroup, renameSystem, setSystemAdminGroups, switchGroup,
} from "@/app/org-actions";
import { ConsoleShell, TimezoneSelect } from "@/components/console-shell";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Badge, Card, td, th } from "@/components/ui/misc";
import { TIMEZONES } from "@/lib/domain";
import { inGroup } from "@/lib/group-path";

/** Every group, or a chosen few: used when adding a system administrator and when changing one's groups. */
function GroupScope({ groups, all, chosen, prefix }: { groups: { id: string; name: string }[]; all: boolean; chosen: string[]; prefix: string }) {
  return (
    <fieldset className="text-sm">
      <label className="mr-4"><input type="radio" name="scope" value="all" defaultChecked={all} /> Every group</label>
      <label><input type="radio" name="scope" value="some" defaultChecked={!all} /> Only these:</label>
      <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 pl-1">
        {groups.map((g) => (
          <label key={g.id} className="text-[13px]"><input type="checkbox" name="groups" value={g.id} defaultChecked={chosen.includes(g.id)} aria-label={`${prefix} ${g.name}`} /> {g.name}</label>
        ))}
      </div>
    </fieldset>
  );
}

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

  const full = acc.companyAdmin || acc.fullSystemAdminOf.includes(id);
  const sys = await db.system.findUniqueOrThrow({
    where: { id },
    include: {
      programs: {
        where: full ? {} : { id: { in: acc.adminOfGroups } },
        orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
        include: { memberships: { where: { access: "ADMIN" }, include: { user: true } }, _count: { select: { participants: true, institutions: true } } },
      },
      admins: { include: { user: true, groups: true }, orderBy: { createdAt: "asc" } },
    },
  });
  const live = sys.programs.filter((p) => !p.archivedAt);
  const allGroups = await db.program.findMany({ where: { systemId: id, archivedAt: null }, orderBy: { name: "asc" }, select: { id: true, name: true } });
  return (
    <ConsoleShell acc={acc} title={`System administration · ${sys.name}`} sp={sp}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight" data-testid="system-name">{sys.name}</h1>
          <p className="mt-1 text-sm text-muted">
            {live.length} group{live.length === 1 ? "" : "s"}{full ? "" : " that you look after"}. Each group has its own institutions, roles, people, shifts, intervals, time off, swaps and rules.
          </p>
        </div>
        {full && <form action={renameSystem.bind(null, sys.id)} className="flex gap-2"><Input name="name" defaultValue={sys.name} className="w-full sm:w-64" aria-label="System name" /><Button variant="outline">Rename system</Button></form>}
      </div>

      <h2 className="mt-6 text-base font-semibold">Groups</h2>
      <div className="mt-2 space-y-3" data-testid="groups">
        {sys.programs.map((p) => (
          <Card key={p.id} className={`p-4 ${p.archivedAt ? "opacity-70" : ""}`} data-testid={`group-${p.shortCode}`}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                {p.archivedAt
                  ? <span className="font-medium">{p.name}</span>
                  : <form action={switchGroup.bind(null, p.id)}><button className="font-medium text-brand hover:underline">{p.name}</button></form>}
                <div className="text-xs text-muted">{p.shortCode} · {p.timezone.replace("America/", "").replace(/_/g, " ")} · {p._count.participants} participants · {p._count.institutions} institutions</div>
                {p.archivedAt && <Badge>Archived</Badge>}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {!p.archivedAt && <form action={renameGroup.bind(null, p.id)} className="flex gap-2"><Input name="name" defaultValue={p.name} className="w-52" aria-label={`New name for ${p.name}`} /><Button size="sm" variant="outline">Rename</Button></form>}
                {!p.archivedAt && <a href={inGroup("/import/block-schedule", p.shortCode.toLowerCase())} className="text-sm text-brand hover:underline" data-testid={`block-upload-${p.shortCode}`}>Bulk upload block schedule</a>}
                {full && <form action={archiveGroup.bind(null, p.id, !p.archivedAt)}><Button size="sm" variant="outline">{p.archivedAt ? "Restore" : "Archive"}</Button></form>}
              </div>
            </div>
            {!p.archivedAt && <form action={setPostedShifts.bind(null, p.id)} className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3 text-sm" data-testid={`posted-${p.shortCode}`}>
              <input type="hidden" name="on" value={p.allowPostedShifts ? "0" : "1"} />
              <span><span className="font-medium">Posted shifts:</span> {p.allowPostedShifts ? "participants can post a shift to the group (it stays theirs; the calendar marks it and swap searches look at it first)." : "off. Participants cannot post their shifts to the group."}</span>
              <Button size="sm" variant="outline" aria-label={`${p.allowPostedShifts ? "Turn off" : "Turn on"} posted shifts for ${p.name}`}>{p.allowPostedShifts ? "Turn off" : "Turn on"}</Button>
            </form>}
            {!p.archivedAt && <div className="mt-3 border-t border-line pt-3">
              <div className="text-[13px] font-medium">Group administrators</div>
              <ul className="mt-1 text-sm">
                {p.memberships.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-3 py-0.5">
                    <span>{m.user.name} <span className="text-xs text-muted">· {m.user.email}</span></span>
                    <form action={removeGroupAdmin.bind(null, p.id, m.userId)}><button className="text-xs text-red-700 hover:underline" aria-label={`Remove ${m.user.name} as administrator of ${p.name}`}>Remove</button></form>
                  </li>
                ))}
                {!p.memberships.length && <li className="text-muted">None yet.</li>}
              </ul>
              <form action={addGroupAdmin.bind(null, p.id)} className="mt-2 flex flex-wrap items-center gap-2">
                <Input name="name" placeholder="Name" required className="w-40" aria-label={`Name, for ${p.name}`} />
                <Input name="email" type="email" placeholder="Email" required className="w-full sm:w-56" aria-label={`Email, for ${p.name}`} />
                <Button size="sm" variant="outline">Add group administrator</Button>
              </form>
              {full && <details className="mt-3 text-sm">
                <summary className="cursor-pointer text-xs text-red-700">Clear everything in this group…</summary>
                <form action={clearGroup.bind(null, p.id)} className="mt-2 rounded-md border border-red-200 bg-red-50 p-3">
                  <p className="text-red-900">Removes all of {p.name}&apos;s rules (the standard ones too), roles, shift categories, institutions, shifts, participants (and their sign-ins), intervals, schedules and time off, leaving it empty. Its group administrators keep their access. <b>This cannot be undone.</b></p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <Input name="confirm" placeholder={p.name} className="w-full sm:w-56" aria-label={`Type ${p.name} to confirm`} />
                    <Button size="sm" variant="danger">Clear {p.name}</Button>
                  </div>
                </form>
              </details>}
            </div>}
          </Card>
        ))}
      </div>

      {full && <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-base font-semibold">Add a group</h2>
          <p className="mt-1 text-sm text-muted">A group makes its own schedules, with everything of its own. It starts empty, to be built from scratch: no rules, roles, shift categories or institutions. Or start it with a copy of another group&apos;s institutions, roles, shift categories and shifts (no rules, people, intervals or schedules).</p>
          <form action={createGroup.bind(null, sys.id)} className="mt-4 space-y-3">
            <div><Label htmlFor="gName">Name</Label><Input id="gName" name="name" required placeholder="Pediatric EM" /></div>
            <div><Label htmlFor="gTz">Time zone</Label><TimezoneSelect zones={TIMEZONES} /></div>
            <div><Label htmlFor="copyFrom">Start with</Label>
              <select id="copyFrom" name="copyFrom" defaultValue="" className="h-9 w-full rounded-md border border-line bg-white px-2 text-sm">
                <option value="">Nothing: build it from scratch</option>
                {allGroups.map((g) => <option key={g.id} value={g.id}>A copy of {g.name}&apos;s setup</option>)}
              </select>
            </div>
            <Button>Add group</Button>
          </form>
        </Card>

        <Card className="p-5">
          <h2 className="text-base font-semibold">System administrators</h2>
          <p className="mt-1 text-sm text-muted">They can do everything a group administrator can in the groups they look after. Those who look after every group also add and archive groups and choose the system&apos;s administrators.</p>
          <ul className="mt-3 divide-y divide-line text-sm" data-testid="system-admins">
            {sys.admins.map((a) => (
              <li key={a.id} className="py-2">
                <div className="flex items-center justify-between gap-3">
                  <span>{a.user.name} <span className="text-muted">· {a.user.email}</span>{a.userId === acc.userId && <span className="text-muted"> (you)</span>}
                    <span className="block text-xs text-muted">{a.allGroups ? "Every group" : `Only: ${allGroups.filter((g) => a.groups.some((x) => x.programId === g.id)).map((g) => g.name).join(", ") || "no groups"}`}</span></span>
                  <form action={removeSystemAdmin.bind(null, sys.id, a.userId)}><button className="text-xs text-red-700 hover:underline" aria-label={`Remove ${a.user.name} as system administrator`}>Remove</button></form>
                </div>
                <details className="mt-1">
                  <summary className="cursor-pointer text-xs text-brand">Change groups</summary>
                  <form action={setSystemAdminGroups.bind(null, sys.id, a.id)} className="mt-2 space-y-2">
                    <GroupScope groups={allGroups} all={a.allGroups} chosen={a.groups.map((g) => g.programId)} prefix={`${a.user.name} looks after`} />
                    <Button size="sm" variant="outline">Save groups</Button>
                  </form>
                </details>
              </li>
            ))}
            {!sys.admins.length && <li className="py-2 text-muted">None yet.</li>}
          </ul>
          <form action={addSystemAdmin.bind(null, sys.id)} className="mt-4 space-y-3 border-t border-line pt-4">
            <div className="grid grid-cols-2 gap-2">
              <div><Label htmlFor="saName">Name</Label><Input id="saName" name="name" required /></div>
              <div><Label htmlFor="saEmail">Email</Label><Input id="saEmail" name="email" type="email" required /></div>
            </div>
            <GroupScope groups={allGroups} all chosen={[]} prefix="New system administrator looks after" />
            <Button variant="outline">Add system administrator</Button>
          </form>
        </Card>
      </div>}
    </ConsoleShell>
  );
}
