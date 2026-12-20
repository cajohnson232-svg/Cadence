// The Calendar page, for administrators (inside the admin screens) and residents (from their own page): published
// shifts for the group or the whole system, by month or interval. Server part: loads the data and the filters in the address.
import { groupsFor, type Session } from "@/lib/auth";
import { db } from "@/lib/db";
import { openPublished } from "@/app/org-actions";
import { parseYmd } from "@/lib/util";
import { loadCalendar, monthLabel, shiftMonth } from "@/lib/published-calendar";
import { PublishedCalendar, type CalFilters } from "@/components/published-calendar";

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const many = (v: string | string[] | undefined) => (v === undefined ? [] : Array.isArray(v) ? v : [v]).filter(Boolean);

export async function CalendarPage({ s, sp, base }: { s: Session; sp: SP; base: string }) {
  const data = await loadCalendar(s, { view: one(sp.view), mode: one(sp.mode), m: one(sp.m), iv: one(sp.iv) });
  const ids = new Set(data.people.map((p) => p.id));
  const initial: CalFilters = {
    site: data.sites.some((x) => x.code === one(sp.site)) ? one(sp.site)! : "",
    cats: many(sp.cat).filter((c) => data.cats.some((x) => x.name === c)),
    shifts: many(sp.shift).filter((c) => data.shiftNames.includes(c)),
    roles: many(sp.role).filter((c) => data.roles.includes(c)),
    groups: many(sp.grp).filter((c) => data.groups.some((g) => g.name === c)),
    people: many(sp.person).filter((p) => ids.has(p)),
    hl: many(sp.hl).filter((p) => ids.has(p)),
    fade: one(sp.fade) === "1",
    open: one(sp.open) !== "0",
    posted: data.posting && one(sp.posted) === "1",
  };
  const month = (m: string) => `${base}?view=${data.view}&mode=month&m=${m}`;
  // published schedules in view that this person may change (an administrator of the group, or of its system)
  const canEdit = new Set((await groupsFor(s)).filter((g) => g.access === "ADMIN").map((g) => g.programId));
  const editable = canEdit.size ? await db.schedule.findMany({
    where: { status: "PUBLISHED", interval: { programId: { in: [...canEdit].filter((g) => data.groups.some((x) => x.id === g)) }, startDate: { lte: parseYmd(data.to) }, endDate: { gte: parseYmd(data.from) } } },
    include: { interval: { include: { program: { select: { name: true } } } } }, orderBy: [{ interval: { startDate: "asc" } }],
  }) : [];
  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight print:hidden">Calendar</h1>
      <p className="mb-4 mt-1 text-sm text-muted print:hidden">
        Published schedules only. {data.view === "system" ? `Every group in ${s.systemName}` : s.programName}; hospitals with the same short code are shown as one.
      </p>
      {editable.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-sm print:hidden" data-testid="calendar-edit">
          <span className="text-muted">Change a published schedule:</span>
          {editable.map((x) => (
            <span key={x.id} className="inline-flex items-center gap-1 rounded-md border border-line bg-white px-2 py-1">
              <span className="font-medium">{x.interval.name}{data.view === "system" ? ` (${x.interval.program.name})` : ""}</span>
              <form action={openPublished.bind(null, x.id, "edit")}><button className="text-brand hover:underline" data-testid="calendar-edit-button">Edit</button></form>
              <span className="text-muted">·</span>
              <form action={openPublished.bind(null, x.id, "history")}><button className="text-brand hover:underline" data-testid="calendar-history-button">History</button></form>
            </span>
          ))}
        </div>
      )}
      <PublishedCalendar key={`${data.view}|${data.mode}|${data.from}`} data={data} initial={initial} base={base}
        monthLabel={monthLabel(data.month)} prevHref={month(shiftMonth(data.month, -1))} nextHref={month(shiftMonth(data.month, 1))} />
    </div>
  );
}
