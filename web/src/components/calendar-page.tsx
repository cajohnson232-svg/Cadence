// The Calendar page, for administrators (inside the admin screens) and residents (from their own page): published
// shifts for the group or the whole system, by month or interval. Server part: loads the data and the filters in the address.
import type { Session } from "@/lib/auth";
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
  };
  const month = (m: string) => `${base}?view=${data.view}&mode=month&m=${m}`;
  return (
    <div>
      <h1 className="text-xl font-semibold tracking-tight print:hidden">Calendar</h1>
      <p className="mb-4 mt-1 text-sm text-muted print:hidden">
        Published schedules only. {data.view === "system" ? `Every group in ${s.systemName}` : s.programName}; hospitals with the same short code are shown as one.
      </p>
      <PublishedCalendar key={`${data.view}|${data.mode}|${data.from}`} data={data} initial={initial} base={base}
        monthLabel={monthLabel(data.month)} prevHref={month(shiftMonth(data.month, -1))} nextHref={month(shiftMonth(data.month, 1))} />
    </div>
  );
}
