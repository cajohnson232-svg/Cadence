// Assignments: one line per participant (not per participant per interval). Choose a person to set up
// their interval: institutions, adjustments, time off and preferences.
import { defaultInterval, todayIn, windowStart } from "@/lib/interval-window";
import Link from "@/components/glink";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { Flash } from "@/components/entity-pages";
import { Input, Select } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge, Card, PageHeader, td, th } from "@/components/ui/misc";
import { cn } from "@/lib/util";
import { rolesInSpan } from "@/lib/roles";

type SP = Record<string, string | undefined>;

export default async function Assignments({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await requireAdmin();
  const sp = await searchParams;
  const [roles, intervals, people] = await Promise.all([
    db.role.findMany({ where: { programId: s.programId, archivedAt: null }, orderBy: [{ level: "asc" }, { name: "asc" }] }),
    db.interval.findMany({ where: { programId: s.programId, archivedAt: null }, orderBy: { startDate: "desc" } }),
    db.participant.findMany({
      where: { programId: s.programId, archivedAt: null, ...(sp.role ? { assignments: { some: { roleId: sp.role } } } : {}),
        ...(sp.q ? { OR: [{ firstName: { contains: sp.q, mode: "insensitive" as const } }, { lastName: { contains: sp.q, mode: "insensitive" as const } }] } : {}) },
      include: { assignments: { select: { participantId: true, roleId: true, startDate: true, endDate: true, role: { select: { name: true } } } } },
    }),
  ]);
  const sort = sp.sort === "first" ? "first" : "last";
  people.sort((a, b) => sort === "first"
    ? a.firstName.localeCompare(b.firstName) || a.lastName.localeCompare(b.lastName)
    : a.lastName.localeCompare(b.lastName) || a.firstName.localeCompare(b.firstName));
  // (24 Dec 2026) one column for every interval from the one under way today onward (earlier ones stay stored and are
  // reached with "Intervals from", or from a person's interval picker)
  const asc = [...intervals].reverse();
  const program = await db.program.findUnique({ where: { id: s.programId }, select: { timezone: true } });
  const today = todayIn(program?.timezone);
  const fromIdx = asc.findIndex((i) => i.id === sp.from);
  const start = fromIdx >= 0 ? fromIdx : windowStart(asc, today, 1);
  const recent = asc.slice(start);
  const current = recent.find((i) => i.status !== "PUBLISHED") ?? defaultInterval(asc, today);
  // the role a person has in an interval (set on their assignment), or nothing when they are not assigned to it
  const roleIn = (p: (typeof people)[number], iv: (typeof intervals)[number]) => {
    const rid = rolesInSpan(p.assignments, iv.startDate, iv.endDate).get(p.id);
    return rid ? p.assignments.find((a) => a.roleId === rid)?.role.name ?? null : null;
  };
  return (
    <>
      <PageHeader title="Assignments" description="Choose a participant to set up an interval for them: their role for that interval, where they work, extra or fewer shifts, required time off, no nights and notes. Shift or hour counts, eligible shifts, institutions and the role's rules come from the role chosen.">
        {s.access === "ADMIN" && <Link href="/import/block-schedule" className="text-sm font-medium text-brand hover:underline" data-testid="block-upload-link">Bulk upload block schedule</Link>}
      </PageHeader>
      <Flash sp={sp} />
      <form className="mb-4 flex flex-wrap items-end gap-3" data-testid="assignment-filters">
        <label className="text-sm"><span className="mb-1 block font-medium">Search</span><Input name="q" defaultValue={sp.q ?? ""} placeholder="Name" className="w-full sm:w-56" /></label>
        <label className="text-sm"><span className="mb-1 block font-medium">Role (any interval)</span>
          <Select name="role" defaultValue={sp.role ?? ""} className="w-48"><option value="">All roles</option>{roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</Select></label>
        <label className="text-sm"><span className="mb-1 block font-medium">Sort by</span>
          <Select name="sort" defaultValue={sort} className="w-40"><option value="last">Last name</option><option value="first">First name</option></Select></label>
        {asc.length > 1 && <label className="text-sm"><span className="mb-1 block font-medium">Intervals from</span>
          <Select name="from" defaultValue={recent[0]?.id ?? ""} className="w-48" data-testid="assignment-from">{asc.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}</Select></label>}
        <Button variant="outline">Show</Button>
      </form>
      <Card className="overflow-x-auto">
        <table className="w-full" data-testid="assignment-people">
          <thead className="border-b border-line bg-surface"><tr>
            <th className={th}>Participant</th>
            {recent.map((iv) => <th key={iv.id} className={cn(th, "text-center")}>{iv.name}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-line">
            {people.map((p) => (
              <tr key={p.id} className={cn(!p.active && "text-muted")}>
                <td className={td}>
                  <Link href={`/assignments/${p.id}${current ? `?interval=${current.id}` : ""}`} className="font-medium text-brand hover:underline">
                    {sort === "first" ? `${p.firstName} ${p.lastName}` : `${p.lastName}, ${p.firstName}`}
                  </Link>{!p.active && <Badge className="ml-2">Inactive</Badge>}
                </td>
                {recent.map((iv) => (
                  <td key={iv.id} className={cn(td, "text-center")}>
                    <Link href={`/assignments/${p.id}?interval=${iv.id}`} className="hover:underline">
                      {roleIn(p, iv) ? <Badge tone="green">{roleIn(p, iv)}</Badge> : <span className="text-xs text-muted">–</span>}
                    </Link>
                  </td>
                ))}
              </tr>
            ))}
            {!people.length && <tr><td colSpan={1 + recent.length} className="px-3 py-6 text-center text-sm text-muted">Nobody matches. Add people under Participants.</td></tr>}
          </tbody>
        </table>
      </Card>
    </>
  );
}
