// Company console: Cadence staff only. Every customer (system), its groups and administrators; opening any group as
// Cadence support; adding customers and company administrators; and a log of support work.
import Link from "@/components/glink";
import { requireCompanyAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { addCompanyAdmin, createSystem, launchResidency, removeCompanyAdmin, switchGroup } from "@/app/org-actions";
import { setDemoHandled } from "@/app/demo-actions";
import { planName } from "@/lib/demo";
import { ConsoleShell, TimezoneSelect } from "@/components/console-shell";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Badge, Card, td, th } from "@/components/ui/misc";
import { TIMEZONES } from "@/lib/domain";
import { emailConfigured } from "@/lib/email";
import { fmtWhen } from "@/lib/schedule-view";
import { LoadOnboarding } from "@/components/load-onboarding";

const TZ = "America/Chicago";

export default async function Company({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const sp = await searchParams;
  const acc = await requireCompanyAdmin();
  const q = (sp.q ?? "").trim();
  const [systems, staff, recent, mail, demos] = await Promise.all([
    db.system.findMany({
      where: q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { programs: { some: { name: { contains: q, mode: "insensitive" } } } }] } : {},
      orderBy: [{ archivedAt: { sort: "asc", nulls: "first" } }, { name: "asc" }],
      include: {
        programs: { orderBy: { name: "asc" }, include: { _count: { select: { memberships: true, participants: true, institutions: true } } } },
        admins: { include: { user: true } },
      },
    }),
    db.user.findMany({ where: { companyAdmin: true }, orderBy: { name: "asc" } }),
    db.supportLog.findMany({ orderBy: { createdAt: "desc" }, take: 25, include: { user: true, program: { include: { system: true } } } }),
    Promise.all([db.notification.count({ where: { emailStatus: "PENDING" } }), db.notification.count({ where: { emailStatus: "FAILED" } })]),
    db.demoRequest.findMany({ orderBy: [{ handledAt: { sort: "desc", nulls: "first" } }, { createdAt: "desc" }], take: 50 }),
  ]);
  const openDemos = demos.filter((d) => !d.handledAt).length;
  // every open group, for the Setup File (not just those matching the search)
  const setupGroups = (await db.program.findMany({ where: { archivedAt: null, system: { archivedAt: null } }, include: { system: { select: { name: true } } }, orderBy: [{ system: { name: "asc" } }, { name: "asc" }] }))
    .map((g) => ({ id: g.id, label: `${g.system.name}: ${g.name}` }));
  const what = { view: "opened", "edit-on": "turned Edit on in", "edit-off": "turned Edit off in", write: "changed" } as Record<string, string>;
  return (
    <ConsoleShell acc={acc} title="Company console" sp={sp}>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Customers</h1>
          <p className="mt-1 text-sm text-muted">{systems.length} system{systems.length === 1 ? "" : "s"}. Open any group to see it as its administrator would; you are view-only there until you turn on Edit.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <form className="flex gap-2"><Input name="q" defaultValue={q} placeholder="Find a system or group" className="w-full sm:w-64" /><Button variant="outline">Find</Button></form>
          <a href="?setup=1#setup" className="inline-flex h-10 items-center rounded-md border border-line bg-white px-4 text-sm font-medium hover:bg-surface md:h-9" data-testid="setup-button">Upload a Setup File</a>
          <a href="?launch=1#launch" className="inline-flex h-10 items-center rounded-md bg-brand px-4 text-sm font-medium text-white hover:bg-brand-dark md:h-9" data-testid="launch-button">Launch new residency program</a>
        </div>
      </div>

      <details id="launch" className="group mt-4 rounded-lg border border-line bg-white open:shadow-sm" data-testid="launch-card" open={sp.launch === "1" || undefined}>
        <summary className="cursor-pointer list-none px-5 py-4 text-base font-semibold marker:hidden">
          Launch new residency program <span className="ml-1 text-sm font-normal text-muted group-open:hidden">(open the form)</span>
        </summary>
        <div className="border-t border-line px-5 pb-5 pt-4">
          <p className="text-sm text-muted">
            Makes a system named for the program, with three groups ready to build: <b>Attendings/Fellows</b> (roles Fellow and Attending),
            <b> APP&apos;s</b> (no roles), and <b>Residents</b> (roles PGY-1, PGY-2, PGY-3, PGY-4 and Chief Resident, and the ACGME Rules Bundle).
            No institutions or shifts yet.
          </p>
          <details className="mt-2 text-sm" data-testid="acgme-bundle">
            <summary className="cursor-pointer text-brand">The ACGME Rules Bundle: 6 hard rules for the Residents group</summary>
            <ul className="mt-1 list-disc space-y-0.5 pl-5 text-muted">
              <li>No more than 60 scheduled clinical hours in any rolling 7-day period</li>
              <li>At least one continuous 24 hours free of shifts and academic time in every 7 days</li>
              <li>Time off after a shift is at least 1 x the length of that shift</li>
              <li>No more than 8 night shifts in the interval</li>
              <li>No more than 2 separate runs of night shifts in the interval</li>
              <li>No more than 6 days worked in a row; an academic day called Conference counts as a day worked, unless the person worked a night shift the night before</li>
            </ul>
            <p className="mt-1 text-xs text-muted">Whole program, hard, ongoing, published. They can be changed afterwards like any rule.</p>
          </details>
          <form action={launchResidency} className="mt-4 grid gap-3 md:grid-cols-2">
            <div><Label htmlFor="programName">Residency program name</Label><Input id="programName" name="programName" required maxLength={80} placeholder="Memorial Hermann EM" /></div>
            <div><Label>Time zone</Label><TimezoneSelect zones={TIMEZONES} /></div>
            <p className="text-xs text-muted md:col-span-2" data-testid="launch-preview">The groups will be named “<i>name</i> - Attendings/Fellows”, “<i>name</i> - APP&apos;s” and “<i>name</i> - Residents”.</p>
            <div><Label htmlFor="launchAdminName">First administrator&apos;s name (optional)</Label><Input id="launchAdminName" name="adminName" /></div>
            <div><Label htmlFor="launchAdminEmail">Their email</Label><Input id="launchAdminEmail" name="adminEmail" type="email" /></div>
            <fieldset className="text-sm md:col-span-2">
              <legend className="mb-1 text-[13px] font-medium">Their access level</legend>
              <label className="mr-4"><input type="radio" name="level" value="system" defaultChecked /> System Administrator (all three groups)</label>
              <label><input type="radio" name="level" value="group" /> Group Administrator (the Residents group only)</label>
            </fieldset>
            <div className="md:col-span-2"><Button>Launch program</Button></div>
          </form>
        </div>
      </details>

      {/* (26 Dec 2026) the Cadence Setup File: institutions, roles, participants, shifts and shift categories, into a group */}
      <details id="setup" className="group mt-4 rounded-lg border border-line bg-white open:shadow-sm" data-testid="setup-card" open={sp.setup === "1" || undefined}>
        <summary className="cursor-pointer list-none px-5 py-4 text-base font-semibold marker:hidden">
          Upload a Cadence Setup File <span className="ml-1 text-sm font-normal text-muted group-open:hidden">(open the form)</span>
        </summary>
        <div className="border-t border-line px-5 pb-5 pt-4">
          <p className="mb-4 text-sm text-muted">Sets up a group from the Setup File a customer filled in. Make the system and group first (Launch new residency program, or Add a customer), then choose the group here.</p>
          <LoadOnboarding kind="setup" groups={setupGroups} />
        </div>
      </details>

      <Card className="mt-4 overflow-x-auto">
        <table className="rtable w-full" data-testid="systems">
          <thead className="border-b border-line bg-surface"><tr><th className={th}>System</th><th className={th}>Groups</th><th className={th}>Institutions</th><th className={th}>System administrators</th><th className={th}></th></tr></thead>
          <tbody className="divide-y divide-line">
            {systems.map((sys) => (
              <tr key={sys.id}>
                <td className={td}><div className="font-medium">{sys.name}</div><div className="text-xs text-muted">{sys.shortCode} · since {fmtWhen(sys.createdAt, TZ).split(",")[0]}</div>{sys.archivedAt && <Badge>Archived</Badge>}</td>
                <td className={td}>
                  <ul className="space-y-1">
                    {sys.programs.map((p) => (
                      <li key={p.id} className="flex items-center gap-2">
                        <form action={switchGroup.bind(null, p.id)}><button className="text-brand hover:underline" data-testid={`open-${p.shortCode}`}>{p.name}</button></form>
                        <span className="text-xs text-muted">{p._count.participants} participants · {p._count.memberships} sign-ins</span>
                        {p.archivedAt && <Badge>Archived</Badge>}
                      </li>
                    ))}
                  </ul>
                </td>
                <td className={td}>{sys.programs.reduce((n, p) => n + p._count.institutions, 0)}</td>
                <td className={td}>{sys.admins.length ? sys.admins.map((a) => a.user.name).join(", ") : <span className="text-muted">None</span>}</td>
                <td className={td}><Link href={`/system?id=${sys.id}`} className="text-brand hover:underline">Manage</Link></td>
              </tr>
            ))}
            {!systems.length && <tr><td className={td} colSpan={5}><span className="text-muted">No systems match.</span></td></tr>}
          </tbody>
        </table>
      </Card>

      <h2 className="mt-8 text-base font-semibold">Demo requests{openDemos ? ` (${openDemos} to answer)` : ""}</h2>
      <p className="mt-1 text-sm text-muted">From the form on the landing page. Nothing is emailed: reply from your own email, then mark it handled.</p>
      <Card className="mt-2 overflow-x-auto">
        <table className="rtable w-full" data-testid="demo-requests">
          <thead className="border-b border-line bg-surface"><tr><th className={th}>When</th><th className={th}>Who</th><th className={th}>Program</th><th className={th}>Plan</th><th className={th}>Note</th><th className={th}></th></tr></thead>
          <tbody className="divide-y divide-line">
            {demos.map((d) => (
              <tr key={d.id} className={d.handledAt ? "text-muted" : ""}>
                <td className={td + " whitespace-nowrap"}>{fmtWhen(d.createdAt, TZ)}</td>
                <td className={td}><div className="font-medium">{d.name}</div><a className="text-brand underline" href={`mailto:${d.email}`}>{d.email}</a><div className="text-xs text-muted">{d.role}</div></td>
                <td className={td}>{d.organization}{d.peopleCount ? <div className="text-xs text-muted">{d.peopleCount} people scheduled</div> : null}</td>
                <td className={td}>{planName(d.plan)}</td>
                <td className={td + " max-w-md whitespace-pre-wrap"}>{d.message ?? ""}</td>
                <td className={td + " text-right"}>
                  {d.handledAt && <Badge tone="green" className="mr-2">Handled</Badge>}
                  <form action={setDemoHandled.bind(null, d.id, !d.handledAt)} className="inline">
                    <Button size="sm" variant="outline">{d.handledAt ? "Reopen" : "Mark handled"}</Button>
                  </form>
                </td>
              </tr>
            ))}
            {!demos.length && <tr><td className={td + " text-muted"} colSpan={6}>No demo requests yet. They appear here when someone sends the form on the landing page.</td></tr>}
          </tbody>
        </table>
      </Card>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Card className="p-5">
          <h2 className="text-base font-semibold">Add a customer</h2>
          <p className="mt-1 text-sm text-muted">Makes a system, its first group (empty, to be built from scratch), and its first administrator, who gets a temporary password.</p>
          <form action={createSystem} className="mt-4 space-y-3">
            <div><Label htmlFor="systemName">System name</Label><Input id="systemName" name="systemName" required placeholder="St. Luke's Emergency Medicine" /></div>
            <div><Label htmlFor="groupName">First group</Label><Input id="groupName" name="groupName" placeholder="Same as the system if left empty" /></div>
            <div><Label htmlFor="tz">Time zone</Label><TimezoneSelect zones={TIMEZONES} /></div>
            <div className="grid grid-cols-2 gap-3">
              <div><Label htmlFor="adminName">Administrator's name</Label><Input id="adminName" name="adminName" required /></div>
              <div><Label htmlFor="adminEmail">Their email</Label><Input id="adminEmail" name="adminEmail" type="email" required /></div>
            </div>
            <fieldset className="text-sm">
              <legend className="mb-1 text-[13px] font-medium">Their access level</legend>
              <label className="mr-4"><input type="radio" name="level" value="system" defaultChecked /> System Administrator (the whole system)</label>
              <label><input type="radio" name="level" value="group" /> Group Administrator (only the first group)</label>
            </fieldset>
            <Button>Add customer</Button>
          </form>
        </Card>

        <Card className="p-5">
          <h2 className="text-base font-semibold">Company administrators</h2>
          <p className="mt-1 text-sm text-muted">Cadence staff who can open every system and group.</p>
          <ul className="mt-3 divide-y divide-line text-sm" data-testid="company-admins">
            {staff.map((u) => (
              <li key={u.id} className="flex items-center justify-between py-2">
                <span>{u.name} <span className="text-muted">· {u.email}</span>{u.id === acc.userId && <span className="text-muted"> (you)</span>}</span>
                {u.id !== acc.userId && <form action={removeCompanyAdmin.bind(null, u.id)}><button className="text-xs text-red-700 hover:underline">Remove</button></form>}
              </li>
            ))}
          </ul>
          <form action={addCompanyAdmin} className="mt-3 grid grid-cols-[1fr_1fr_auto] items-end gap-2">
            <div><Label htmlFor="caName">Name</Label><Input id="caName" name="name" required /></div>
            <div><Label htmlFor="caEmail">Email</Label><Input id="caEmail" name="email" type="email" required /></div>
            <Button variant="outline">Add</Button>
          </form>
          <h3 className="mt-6 text-sm font-semibold">Email</h3>
          <p className="mt-1 text-sm text-muted">
            {emailConfigured() ? `Set up. ${mail[0]} waiting, ${mail[1]} failed.` : "Not set up: notifications only appear in the app, and temporary passwords are shown to the administrator who made the account. Add EMAIL_PROVIDER, EMAIL_API_KEY and EMAIL_FROM in Render to turn it on."}
          </p>
        </Card>
      </div>

      <h2 className="mt-8 text-base font-semibold">Recent support activity</h2>
      <Card className="mt-2 overflow-x-auto">
        <table className="rtable w-full" data-testid="support-log">
          <thead className="border-b border-line bg-surface"><tr><th className={th}>When</th><th className={th}>Who</th><th className={th}>What</th><th className={th}>Group</th></tr></thead>
          <tbody className="divide-y divide-line">
            {recent.map((r) => {
              const d = (r.detail ?? {}) as { model?: string; operation?: string };
              return (
                <tr key={r.id}>
                  <td className={td}>{fmtWhen(r.createdAt, TZ)}</td>
                  <td className={td}>{r.user.name}</td>
                  <td className={td}>{what[r.action] ?? r.action}{r.action === "write" && d.model ? <span className="text-muted"> ({d.operation} {d.model})</span> : null}</td>
                  <td className={td}>{r.program.name} <span className="text-xs text-muted">· {r.program.system.name}</span></td>
                </tr>
              );
            })}
            {!recent.length && <tr><td className={td} colSpan={4}><span className="text-muted">No support work yet.</span></td></tr>}
          </tbody>
        </table>
      </Card>
    </ConsoleShell>
  );
}
