// Every simple admin screen is described here once: its fields, its list columns and its
// validation. The list page, the form and the save/delete actions are generic (see crud.ts).
import { ProfileRequestsSection } from "@/components/profile-requests";
import { PeriodicSection } from "@/components/periodic-section";
import { syncPeriodic } from "@/lib/periodic";
import { currentRoleIds, peopleWithCurrentRoles } from "@/lib/roles";
import Link from "@/components/glink";
import { BackupRulesSection } from "@/components/backup-rules-section";
import { db } from "./db";
import type { Ctx, Entity, Opt, Row, Values } from "./crud";
import { DOW, addDays, dayDiff, fmtDate, fmtHours, fmtRange, overlaps, shiftTimes, hhmm } from "./util";
import { TIMEZONES, requestDays, timeOffConflicts } from "./domain";
import { Badge, type Tone } from "@/components/ui/misc";
import { AreasSection, EligibilitySection, SpecialLinesSection, AcademicExtras } from "@/components/children";
import { RequestStatusButtons } from "@/components/request-buttons";
import { RoleInstitutionsSection, RoleRulesSection } from "@/components/role-sections";
import { instOf } from "@/lib/scope";

// ---- option lists -------------------------------------------------------------
const opts = {
  participants: async (c: Ctx): Promise<Opt[]> =>
    (await peopleWithCurrentRoles(c.programId, { archivedAt: null }))
      .map((p) => ({ value: p.id, label: `${p.lastName}, ${p.firstName}${p.roleId ? ` (${p.role.name})` : ""}` })),
  roles: async (c: Ctx): Promise<Opt[]> =>
    (await db.role.findMany({ where: { programId: c.programId, archivedAt: null }, orderBy: { level: "asc" } })).map((r) => ({ value: r.id, label: r.name })),
  institutions: async (c: Ctx): Promise<Opt[]> =>
    (await db.institution.findMany({ where: { ...instOf(c.programId), archivedAt: null }, orderBy: { name: "asc" } })).map((i) => ({ value: i.id, label: `${i.shortCode} · ${i.name}` })),
  areas: async (c: Ctx): Promise<Opt[]> =>
    (await db.area.findMany({ where: { institution: instOf(c.programId) }, include: { institution: true }, orderBy: [{ institutionId: "asc" }, { name: "asc" }] }))
      .map((a) => ({ value: a.id, label: `${a.institution.shortCode} · ${a.name}` })),
  categories: async (c: Ctx): Promise<Opt[]> =>
    (await db.shiftCategory.findMany({ where: { programId: c.programId }, orderBy: { sortOrder: "asc" } })).map((x) => ({ value: x.id, label: x.name })),
  intervals: async (c: Ctx): Promise<Opt[]> =>
    (await db.interval.findMany({ where: { programId: c.programId, archivedAt: null }, orderBy: { startDate: "desc" } })).map((i) => ({ value: i.id, label: `${i.name} (${fmtRange(i.startDate, i.endDate)})` })),
  shifts: async (c: Ctx): Promise<Opt[]> =>
    (await db.shift.findMany({ where: { programId: c.programId, archivedAt: null }, include: { institution: true }, orderBy: [{ institutionId: "asc" }, { startMinute: "asc" }] }))
      .map((s) => ({ value: s.id, label: `${s.institution.shortCode} · ${s.name} (${shiftTimes(s.startMinute, s.durationMinutes)})` })),
};
/** (26 Dec 2026) Can this person set an academic day for every group of the system? A company administrator, or a system
 *  administrator of all its groups. */
async function canSetForSystem(ctx: { programId: string; userId: string }) {
  const [u, g] = await Promise.all([db.user.findUnique({ where: { id: ctx.userId }, select: { companyAdmin: true } }), db.program.findUnique({ where: { id: ctx.programId }, select: { systemId: true } })]);
  if (u?.companyAdmin) return true;
  return !!g && !!(await db.systemAdmin.findFirst({ where: { userId: ctx.userId, systemId: g.systemId, allGroups: true } }));
}
/** "Who" on the academic days list: the roles ticked, or the people named (a few by name, then a count). */
const academicWho = (r: Row) => {
  if (r.attendBy === "SYSTEM") return "Whole program";
  if (r.attendBy === "GROUP") return "Whole group";
  if (r.attendBy === "ROLES") return r.roles.map((x: Row) => x.role.name).join(", ") || "Whole group";
  const names = r.attendees.map((x: Row) => `${x.participant.firstName} ${x.participant.lastName}`).sort();
  return names.length <= 3 ? names.join(", ") : `${names.slice(0, 3).join(", ")} +${names.length - 3} more`;
};
const STATUS: Opt[] = [{ value: "APPROVED", label: "Approved" }, { value: "PENDING", label: "Pending" }, { value: "DENIED", label: "Denied" }];
const statusTone: Record<string, Tone> = { APPROVED: "green", PENDING: "amber", DENIED: "red", DRAFT: "gray", LOCKED: "amber", PUBLISHED: "green" };
const title = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");
const person = (p: Row) => `${p.lastName}, ${p.firstName}`;
const activeBadge = (r: Row) => (r.archivedAt ? <Badge>Archived</Badge> : r.active === false ? <Badge tone="amber">Inactive</Badge> : <Badge tone="green">Active</Badge>);
const active = { name: "active", label: "Active", type: "checkbox", default: "on" } as const;
const notes = (list?: string[]) =>
  list?.length ? <ul className="space-y-0.5 text-xs text-amber-800">{list.map((n, i) => <li key={i}>⚠ {n}</li>)}</ul> : <span className="text-xs text-muted">None</span>;
const errIf = (cond: unknown, field: string, msg: string) => ({ errors: (cond ? { [field]: msg } : {}) as Record<string, string> });
const endAfterStart = (v: Values, errors: Record<string, string>) => {
  if (v.startDate && v.endDate && v.endDate < v.startDate) errors.endDate = "Must be on or after the start date";
};

const list: Entity[] = [
  // ───────────────────────────── Setup ─────────────────────────────
  {
    slug: "institutions", model: "institution", title: "Institutions", singular: "institution", archivable: true, hasActive: true,
    description: "The hospitals and sites this group staffs. Areas are the pods inside one (Trauma / Medical, GP / CC).",
    fields: [
      { name: "name", label: "Name", type: "text", required: true },
      { name: "shortCode", label: "Short code", type: "text", required: true, help: "Shown on schedules, e.g. MHH" },
      { name: "timezone", label: "Timezone", type: "select", required: true, options: TIMEZONES.map((t) => ({ value: t, label: t })), default: "America/Chicago" },
      { name: "address", label: "Address", type: "textarea" },
      active,
    ],
    include: { areas: { orderBy: { name: "asc" } } }, orderBy: { name: "asc" }, search: ["name", "shortCode", "address"],
    columns: [
      { label: "Name", cell: (r) => r.name }, { label: "Code", cell: (r) => r.shortCode }, { label: "Timezone", cell: (r) => r.timezone },
      { label: "Areas", cell: (r) => r.areas.map((a: Row) => a.shortCode).join(", ") || "—" }, { label: "Status", cell: activeBadge },
    ],
    extra: async (row) => <AreasSection institution={row} />,
  },
  {
    slug: "roles", model: "role", title: "Roles", singular: "role", archivable: true, hasActive: true,
    description: "Scheduling roles such as PGY-1 or Attending, chosen for each person per interval on Assignments. Level orders them by seniority. Each role sets a number of shifts or hours per interval, the shifts it can work, its institutions (with default shares) and its own rules.",
    fields: [
      { name: "name", label: "Name", type: "text", required: true },
      { name: "level", label: "Level / order", type: "number", required: true, min: 0, help: "Higher = more senior" },
      { name: "contractUnit", label: "Count per interval in", type: "select", required: true, default: "SHIFTS", options: [
        { value: "SHIFTS", label: "Shifts (a minimum and maximum number of shifts)" },
        { value: "HOURS", label: "Hours (a minimum and maximum number of hours; shift lengths are counted)" }] },
      { name: "defaultMinShifts", label: "Min shifts per interval", type: "number", min: 0, help: "When counting in shifts" },
      { name: "defaultMaxShifts", label: "Max shifts per interval", type: "number", min: 0, help: "When counting in shifts" },
      { name: "defaultMinHours", label: "Min hours per interval", type: "number", min: 0, help: "When counting in hours" },
      { name: "defaultMaxHours", label: "Max hours per interval", type: "number", min: 0, help: "When counting in hours" },
      active,
    ],
    include: { assignments: { select: { participantId: true, startDate: true, endDate: true } }, shiftSettings: true, institutions: { include: { institution: { select: { shortCode: true } } } }, _count: { select: { rules: true } } },
    orderBy: { level: "asc" }, search: ["name"],
    columns: [
      { label: "Name", cell: (r) => r.name }, { label: "Level", cell: (r) => r.level },
      { label: "Per interval", cell: (r) => (r.contractUnit === "HOURS"
        ? (r.defaultMinHours == null ? "— hours" : `${r.defaultMinHours}–${r.defaultMaxHours ?? "?"} hours`)
        : (r.defaultMinShifts == null ? "—" : `${r.defaultMinShifts}–${r.defaultMaxShifts ?? "?"} shifts`)) },
      { label: "People now", cell: (r) => { const t = new Date(); return new Set(r.assignments.filter((a: Row) => a.startDate <= t && t <= new Date(a.endDate.getTime() + 86400000)).map((a: Row) => a.participantId)).size; } },
      { label: "Institutions", cell: (r) => (!r.institutions.length ? "Any" : r.institutions.length === 1 ? `${r.institutions[0].institution.shortCode} (by role)` : r.institutions.map((x: Row) => `${x.institution.shortCode} ${x.sharePercent ?? "?"}%`).join(" / ")) },
      { label: "Rules", cell: (r) => r._count.rules },
      { label: "Not eligible for", cell: (r) => `${r.shiftSettings.filter((s: Row) => !s.eligible).length} shift(s)` }, { label: "Status", cell: activeBadge },
    ],
    validate: async (v) => {
      const errors: Record<string, string> = {};
      if (v.defaultMinShifts != null && v.defaultMaxShifts != null && v.defaultMaxShifts < v.defaultMinShifts) errors.defaultMaxShifts = "Must be at least the minimum";
      if (v.defaultMinHours != null && v.defaultMaxHours != null && v.defaultMaxHours < v.defaultMinHours) errors.defaultMaxHours = "Must be at least the minimum";
      if (v.contractUnit === "HOURS" && (v.defaultMinHours == null || v.defaultMaxHours == null)) errors.defaultMaxHours = "Counting in hours: give a minimum and a maximum number of hours";
      return { errors };
    },
    extra: async (row, ctx) => (<>
      <RoleInstitutionsSection id={row.id} programId={ctx.programId} />
      <RoleRulesSection id={row.id} programId={ctx.programId} />
      <EligibilitySection side="role" id={row.id} programId={ctx.programId} />
    </>),
  },
  {
    slug: "participants", model: "participant", title: "Participants", singular: "participant", archivable: true, hasActive: true,
    description: "The people being scheduled. Their role is chosen for each interval on Assignments.",
    fields: [
      { name: "firstName", label: "First name", type: "text", required: true },
      { name: "lastName", label: "Last name", type: "text", required: true },
      { name: "email", label: "Email", type: "email", required: true },
      { name: "phone", label: "Phone", type: "tel" },
      { name: "graduationYear", label: "Graduation year", type: "number", min: 1990, max: 2100, step: 1, placeholder: "e.g. 2028",
        help: "Recommended for Data Tracking. The year they finish residency; the Equity Dashboard compares people with the same graduation year." },
      { name: "periodic", label: "This person is a periodic participant", type: "checkbox",
        help: "Around for a month or less, sporadically available, or on recurring but infrequent shifts. After saving, add their dates, date ranges and recurring days on their page: they are put on each interval those fall in automatically, with the Periodic Participant role (the only role they can have)." },
      active,
    ],
    // (16 Dec 2026) no role on the profile: it is chosen per interval on Assignments. The list shows the current one.
    include: { assignments: { select: { participantId: true, roleId: true, startDate: true, endDate: true, role: { select: { id: true, name: true } } } } },
    orderBy: [{ lastName: "asc" }, { firstName: "asc" }], search: ["firstName", "lastName", "email"],
    filters: [{ name: "role", label: "Role (current)", options: opts.roles, where: (v) => ({ assignments: { some: { roleId: v, startDate: { lte: new Date() }, endDate: { gte: addDays(new Date(), -1) } } } }) }],
    columns: [
      { label: "Name", cell: person }, { label: "Email", cell: (r) => r.email }, { label: "Phone", cell: (r) => r.phone || "—" },
      { label: "Role (current)", cell: (r) => { const id = currentRoleIds(r.assignments ?? []).get(r.id); return r.assignments?.find((a: Row) => a.roleId === id)?.role.name ?? (r.periodic ? <Badge tone="blue">Periodic</Badge> : "—"); } }, { label: "Graduates", cell: (r) => r.graduationYear ?? "—" }, { label: "Status", cell: activeBadge },
    ],
    after: async (id, ctx) => {
      const said = await syncPeriodic(ctx.programId, { participantId: id });
      return said.length ? said.join("; ") + "." : undefined;
    },
    extra: async (row) => (<>
      {row.periodic && <PeriodicSection participantId={row.id} />}
      <ProfileRequestsSection participantId={row.id} />
      <section className="mt-6 max-w-4xl text-sm">
        <h2 className="text-base font-semibold">Calendar export</h2>
        <p className="mt-1 text-muted">Their published shifts and academic time as a calendar feed for Google, Apple or Outlook. The link is private to them:</p>
        <code className="mt-1 block break-all rounded border border-line bg-white px-2 py-1 text-xs">/api/calendar/{row.calendarToken}</code>
      </section>
    </>),
  },
  {
    slug: "categories", model: "shiftCategory", title: "Shift categories", singular: "shift category",
    description: "Your day / evening / swing / night groupings, in forward (clockwise) rotation order. The engine uses the order for rotation and the night flag for night rules.",
    fields: [
      { name: "name", label: "Name", type: "text", required: true },
      { name: "sortOrder", label: "Position in the rotation", type: "number", required: true, min: 0, help: "0 = earliest in the day; shifts should move forward through these" },
      { name: "isNight", label: "Counts as a night shift", type: "checkbox" },
      { name: "balanceGroup", label: "Balance group", type: "text", help: "Categories with the same group are balanced together (e.g. Evening and Swing). Blank = on its own" },
      { name: "color", label: "Colour", type: "text", placeholder: "#fde68a" },
    ],
    include: { _count: { select: { shifts: true } } }, orderBy: { sortOrder: "asc" }, search: ["name"],
    columns: [
      { label: "Order", cell: (r) => r.sortOrder }, { label: "Name", cell: (r) => r.name }, { label: "Night", cell: (r) => (r.isNight ? <Badge tone="blue">Night</Badge> : "—") },
      { label: "Balance group", cell: (r) => r.balanceGroup || r.name }, { label: "Shifts", cell: (r) => r._count.shifts },
    ],
  },
  {
    slug: "shifts", model: "shift", title: "Shifts", singular: "shift", archivable: true, hasActive: true,
    description: "Reusable shift templates. The end time is worked out from the start and the length, so shifts that cross midnight just work. A backup shift is someone on call each day; its rules are set in plain words on its page.",
    fields: [
      { name: "name", label: "Name", type: "text", required: true },
      { name: "isBackup", label: "This is a backup shift (one person on call every day)", type: "checkbox", help: "After saving, describe its rules on this page. By default backup is on call only and does not count toward shifts or hours" },
      { name: "institutionId", label: "Institution", type: "select", required: true, options: opts.institutions },
      { name: "areaId", label: "Area", type: "select", options: opts.areas, help: "Optional. Must belong to the institution" },
      { name: "categoryId", label: "Category", type: "select", required: true, options: opts.categories },
      { name: "startMinute", label: "Start time", type: "time", required: true },
      { name: "durationMinutes", label: "Length (hours)", type: "hours", required: true, min: 0.25, max: 24, step: 0.25 },
      { name: "daysOfWeek", label: "Days of week active", type: "weekdays", required: true, default: ["0", "1", "2", "3", "4", "5", "6"], help: "The days the shift belongs to" },
      { name: "countsAsPreviousDay", label: "Starts after midnight but belongs to the evening before", type: "checkbox", help: "For overnight shifts that start at, say, 00:30" },
      { name: "countsTowardTotal", label: "Counts toward each person's shift total", type: "checkbox", default: "on", help: "Untick for an exam or the like: it shows on the schedule but is left out of everyone's shift count, contract and balance. It is still time they are busy: rest, days in a row, hours in 7 days and the day off in 7 all count it" },
      { name: "anyInstitution", label: "Open to everyone eligible by role, wherever they are assigned", type: "checkbox", help: "Anyone whose role is eligible may take it, whichever institutions they are assigned to for the interval (an exam, say)" },
      { name: "minParticipants", label: "Min participants", type: "number", required: true, min: 0, default: "1" },
      { name: "maxParticipants", label: "Max participants", type: "number", required: true, min: 0, default: "1" },
      active,
    ],
    include: { institution: true, area: true, category: true, roleSettings: { include: { role: true } } },
    orderBy: [{ institutionId: "asc" }, { startMinute: "asc" }, { name: "asc" }], search: ["name"],
    filters: [
      { name: "institution", label: "Institution", options: opts.institutions, where: (v) => ({ institutionId: v }) },
      { name: "category", label: "Category", options: opts.categories, where: (v) => ({ categoryId: v }) },
    ],
    columns: [
      { label: "Name", cell: (r) => <>{r.name}{r.isBackup && <Badge tone="blue" className="ml-2">Backup</Badge>}{r.countsTowardTotal === false && <Badge tone="gray" className="ml-2" data-testid="not-counted">Not counted</Badge>}</> }, { label: "Where", cell: (r) => `${r.institution.shortCode}${r.area ? " · " + r.area.shortCode : ""}` },
      { label: "Category", cell: (r) => r.category.name }, { label: "Time", cell: (r) => shiftTimes(r.startMinute, r.durationMinutes) },
      { label: "Length", cell: (r) => fmtHours(r.durationMinutes) },
      { label: "Days", cell: (r) => (r.daysOfWeek.length === 7 ? "Every day" : r.daysOfWeek.map((d: number) => DOW[d]).join(" ")) },
      { label: "Headcount", cell: (r) => (r.minParticipants === r.maxParticipants ? r.minParticipants : `${r.minParticipants}–${r.maxParticipants}`) },
      { label: "Roles", cell: (r) => { const no = r.roleSettings.filter((s: Row) => !s.eligible).map((s: Row) => s.role.name); return no.length ? `Not ${no.join(", ")}` : "All"; } },
      { label: "Status", cell: activeBadge },
    ],
    validate: async (v) => {
      const errors: Record<string, string> = {};
      if (v.maxParticipants < v.minParticipants) errors.maxParticipants = "Must be at least the minimum";
      if (v.areaId) {
        const a = await db.area.findUnique({ where: { id: v.areaId } });
        if (a && a.institutionId !== v.institutionId) errors.areaId = "That area belongs to a different institution";
      }
      return { errors };
    },
    extra: async (row, ctx) => <>{row.isBackup && <BackupRulesSection shiftId={row.id} programId={ctx.programId} />}<EligibilitySection side="shift" id={row.id} programId={ctx.programId} /></>,
  },

  // ──────────────────────────── Schedule ────────────────────────────
  {
    slug: "intervals", model: "interval", title: "Intervals", singular: "interval", archivable: true,
    description: "Date ranges the engine schedules at once.",
    fields: [
      { name: "name", label: "Name", type: "text", required: true, placeholder: "Block 8" },
      { name: "startDate", label: "Start date", type: "date", required: true },
      { name: "endDate", label: "End date", type: "date", required: true },
      { name: "requestsOpen", label: "Accepting requests off", type: "checkbox", default: "on", help: "Turn off to stop residents submitting requests for this interval" },
      { name: "requestDeadline", label: "Request deadline", type: "datetime", help: "Residents can submit until then" },
    ],
    orderBy: { startDate: "desc" }, search: ["name"], rowHref: (r) => `/intervals/${r.id}`,
    columns: [
      { label: "Name", cell: (r) => r.name }, { label: "Dates", cell: (r) => `${fmtRange(r.startDate, r.endDate)} (${dayDiff(r.startDate, r.endDate) + 1} days)` },
      { label: "Status", cell: (r) => <Badge tone={statusTone[r.status]}>{title(r.status)}</Badge> },
      { label: "Requests", cell: (r) => (r.requestsOpen ? <Badge tone="green">Open{r.requestDeadline ? ` until ${fmtDate(r.requestDeadline)}` : ""}</Badge> : <Badge>Closed</Badge>) },
    ],
    validate: async (v, ctx, id) => {
      const errors: Record<string, string> = {};
      endAfterStart(v, errors);
      if (v.startDate && v.endDate && !errors.endDate) {
        const clash = (await db.interval.findMany({ where: { programId: ctx.programId, ...(id ? { id: { not: id } } : {}) } }))
          .find((o) => overlaps(o.startDate, o.endDate, v.startDate, v.endDate));
        if (clash) errors.startDate = `Overlaps ${clash.name} (${fmtRange(clash.startDate, clash.endDate)})`;
      }
      return { errors };
    },
    // (19 Dec 2026) periodic participants whose availability falls in it are put on it (or taken off when it moves)
    after: async (id, ctx) => {
      const said = await syncPeriodic(ctx.programId, { intervalId: id });
      return said.length ? `Periodic participants: ${said.join("; ")}.` : undefined;
    },
  },
  {
    slug: "special-days", model: "specialStaffingDay", title: "Special staffing days", singular: "special staffing day",
    description: "Date-specific overrides of the normal shifts at one institution: holidays, conferences, events.",
    fields: [
      { name: "institutionId", label: "Institution", type: "select", required: true, options: opts.institutions },
      { name: "date", label: "Date", type: "date", required: true },
      { name: "name", label: "Name", type: "text", required: true, placeholder: "Thanksgiving" },
      { name: "mode", label: "What happens that day", type: "select", required: true, default: "MODIFY", options: [
        { value: "MODIFY", label: "Modify: normal shifts run, with the changes listed below" },
        { value: "REPLACE", label: "Replace: only the shifts listed below run" }] },
    ],
    include: { institution: true, shifts: { include: { shift: true }, orderBy: { id: "asc" } } }, orderBy: { date: "desc" }, search: ["name"],
    filters: [{ name: "institution", label: "Institution", options: opts.institutions, where: (v) => ({ institutionId: v }) }],
    columns: [
      { label: "Date", cell: (r) => fmtDate(r.date) }, { label: "Institution", cell: (r) => r.institution.shortCode }, { label: "Name", cell: (r) => r.name },
      { label: "Mode", cell: (r) => <Badge tone={r.mode === "REPLACE" ? "amber" : "blue"}>{title(r.mode)}</Badge> }, { label: "Lines", cell: (r) => r.shifts.length },
    ],
    validate: async (v, _ctx, id) => {
      const clash = v.institutionId && v.date ? await db.specialStaffingDay.findFirst({ where: { institutionId: v.institutionId, date: v.date, ...(id ? { id: { not: id } } : {}) } }) : null;
      return errIf(clash, "date", `${clash?.name} is already set up for that institution and date`);
    },
  },

  // ───────────────────── Time off and preferences ─────────────────────
  {
    slug: "academic-days", model: "academicDay", title: "Academic days", singular: "academic day", archivable: true, hasActive: true,
    where: { participantId: null }, fixed: { participantId: null },
    description: "Recurring protected academic time for the program. It is not a shift, but it appears on everyone's schedule. Dates it does not happen (holidays) are listed on each academic day's page. One person's own academic time is set on their page under Assignments.",
    fields: [
      { name: "name", label: "Name", type: "text", required: true, placeholder: "Wednesday conference" },
      { name: "dayOfWeek", label: "Day of week", type: "select", numeric: true, required: true, options: DOW.map((d, i) => ({ value: String(i), label: d })) },
      { name: "startMinute", label: "Usual start time", type: "time", required: true },
      { name: "durationMinutes", label: "Usual length (hours)", type: "hours", required: true, min: 0.25, max: 24, step: 0.25 },
      { name: "startDate", label: "First date", type: "date", help: "Blank = no start limit" },
      { name: "endDate", label: "Last date", type: "date", help: "Blank = ongoing" },
      { name: "overlapPolicy", label: "If a shift overlaps this session, the individual cannot work it", type: "select", required: true, default: "BLOCKED", options: [
        { value: "BLOCKED", label: "Yes: attendees are never given an overlapping shift (a hard rule)" },
        { value: "EXCUSED", label: "No: the shift is staffed and whoever works it misses the session" }] },
      { name: "protectBeforeMinutes", label: "Protected time before (hours)", type: "hours", min: 0, max: 24, step: 0.25, default: "0", required: true },
      { name: "protectAfterMinutes", label: "Protected time after (hours)", type: "hours", min: 0, max: 24, step: 0.25, default: "0", required: true },
      { name: "attendBy", label: "Who attends", type: "select", required: true, default: "GROUP", options: [
        { value: "SYSTEM", label: "Whole program (everyone in every group of the system)" }, { value: "GROUP", label: "Whole group (everyone in this group)" },
        { value: "ROLES", label: "Roles" }, { value: "PARTICIPANTS", label: "Individuals" }],
        help: "Whole program can be chosen by a system administrator; it shows on every group's calendar and schedules, and is changed from this group" },
      { name: "roles", label: "Roles that attend", type: "multi", options: opts.roles, join: { relation: "roles", key: "roleId" }, help: "Everyone with one of these roles on the day attends", showIf: { field: "attendBy", value: "ROLES" } },
      { name: "attendees", label: "Participants who attend", type: "multi", options: opts.participants, join: { relation: "attendees", key: "participantId" },
        help: "Only the people ticked attend, whatever their role", showIf: { field: "attendBy", value: "PARTICIPANTS" } },
      active,
    ],
    include: { roles: { include: { role: true } }, attendees: { include: { participant: true } }, _count: { select: { occurrences: true, exceptions: true } } }, orderBy: { name: "asc" }, search: ["name"],
    columns: [
      { label: "Name", cell: (r) => r.name }, { label: "When", cell: (r) => `${DOW[r.dayOfWeek]} ${hhmm(r.startMinute)}–${hhmm(r.startMinute + r.durationMinutes)}` },
      { label: "Dates", cell: (r) => (r.startDate || r.endDate ? `${r.startDate ? fmtDate(r.startDate) : "…"} to ${r.endDate ? fmtDate(r.endDate) : "ongoing"}` : "Ongoing") },
      { label: "Who", cell: (r) => academicWho(r) },
      { label: "Can't work an overlapping shift", cell: (r) => <Badge tone={r.overlapPolicy === "BLOCKED" ? "amber" : "blue"}>{r.overlapPolicy === "BLOCKED" ? "Yes" : "No"}</Badge> },
      { label: "Changes", cell: (r) => `${r._count.occurrences} date(s), ${r._count.exceptions} person exception(s)` }, { label: "Status", cell: activeBadge },
    ],
    validate: async (v, ctx) => {
      const errors: Record<string, string> = {};
      endAfterStart(v, errors);
      if (v.attendBy === "PARTICIPANTS" && !(v.attendees as string[]).length) errors.attendees = "Choose at least one participant";
      if (v.attendBy === "ROLES" && !(v.roles as string[]).length) errors.roles = "Choose at least one role";
      if (v.attendBy === "SYSTEM" && !(await canSetForSystem(ctx))) errors.attendBy = "Only a system administrator (of every group) can set an academic day for the whole program";
      // only the people or roles shown for the choice made are kept
      if (v.attendBy !== "ROLES") v.roles = [];
      if (v.attendBy !== "PARTICIPANTS") v.attendees = [];
      return { errors };
    },
    extra: async (row, ctx) => <AcademicExtras academicDayId={row.id} programId={ctx.programId} />,
  },
  {
    slug: "vacation", model: "timeOff", title: "Vacation", singular: "vacation", where: { kind: "VACATION" }, fixed: { kind: "VACATION", mandatory: false, priority: null }, stamp: true,
    description: "Approved vacation is never scheduled. Pending or denied vacation is not sent to the engine.",
    fields: [
      { name: "participantId", label: "Participant", type: "select", required: true, options: opts.participants },
      { name: "startDate", label: "First day", type: "date", required: true },
      { name: "endDate", label: "Last day", type: "date", required: true },
      { name: "status", label: "Status", type: "select", required: true, options: STATUS, default: "APPROVED" },
      { name: "reason", label: "Reason", type: "text" },
    ],
    include: { participant: true, interval: true }, orderBy: { startDate: "desc" }, search: ["participant.lastName", "participant.firstName", "reason"],
    filters: [{ name: "status", label: "Status", options: STATUS, where: (v) => ({ status: v }) }],
    columns: [
      { label: "Participant", cell: (r) => person(r.participant) }, { label: "Dates", cell: (r) => `${fmtRange(r.startDate, r.endDate)} (${requestDays(r)} days)` },
      { label: "Status", cell: (r) => <Badge tone={statusTone[r.status]}>{title(r.status)}</Badge> }, { label: "Reason", cell: (r) => r.reason || "—" },
      { label: "Conflicts", cell: (r) => notes(r._conflicts) },
    ],
    decorate: async (rows, ctx) => { const m = await timeOffConflicts(ctx.programId, rows); rows.forEach((r) => (r._conflicts = m.get(r.id))); },
    validate: async (v, _ctx, id) => {
      const errors: Record<string, string> = {};
      endAfterStart(v, errors);
      if (v.participantId && v.startDate && v.endDate && !errors.endDate) {
        const clash = (await db.timeOff.findMany({ where: { participantId: v.participantId, kind: "VACATION", status: { not: "DENIED" }, ...(id ? { id: { not: id } } : {}) } }))
          .find((o) => overlaps(o.startDate, o.endDate, v.startDate, v.endDate));
        if (clash) errors.startDate = `Overlaps their vacation ${fmtRange(clash.startDate, clash.endDate)}`;
      }
      return { errors };
    },
  },
  {
    slug: "requests", model: "timeOff", title: "Requests off", singular: "request off", stamp: true,
    where: { kind: "REQUEST_OFF" }, fixed: { kind: "REQUEST_OFF" },
    description: "A request off is stored by its dates: any interval that covers those days takes it into account. Only approved requests reach the engine.",
    fields: [
      { name: "participantId", label: "Participant", type: "select", required: true, options: opts.participants },
      { name: "startDate", label: "First day", type: "date", required: true },
      { name: "endDate", label: "Last day", type: "date", help: "Leave blank for a single day" },
      { name: "priority", label: "Priority", type: "select", options: [{ value: "HIGH", label: "High" }, { value: "MEDIUM", label: "Medium" }, { value: "LOW", label: "Low" }], default: "MEDIUM" },
      { name: "mandatory", label: "Mandatory (becomes a hard rule: never scheduled)", type: "checkbox" },
      { name: "status", label: "Status", type: "select", required: true, options: STATUS, default: "APPROVED" },
      { name: "reason", label: "Reason", type: "text" },
    ],
    include: { participant: true }, orderBy: [{ startDate: "desc" }], search: ["participant.lastName", "participant.firstName", "reason"],
    filters: [
      { name: "status", label: "Status", options: STATUS, where: (v) => ({ status: v }) },
    ],
    columns: [
      { label: "Participant", cell: (r) => person(r.participant) },
      { label: "Dates", cell: (r) => `${fmtRange(r.startDate, r.endDate)}${requestDays(r) > 1 ? ` (${requestDays(r)} days)` : ""}` },
      { label: "Priority", cell: (r) => (r.mandatory ? <Badge tone="red">Mandatory</Badge> : <Badge tone={r.priority === "HIGH" ? "amber" : "gray"}>{title(r.priority ?? "—")}</Badge>) },
      { label: "Status", cell: (r) => <div className="flex flex-wrap items-center gap-1.5"><Badge tone={statusTone[r.status]}>{title(r.status)}</Badge><RequestStatusButtons id={r.id} status={r.status} /></div> },
      { label: "Conflicts", cell: (r) => notes(r._conflicts) },
    ],
    decorate: async (rows, ctx) => {
      const m = await timeOffConflicts(ctx.programId, rows);
      for (const r of rows) r._conflicts = m.get(r.id);
    },
    prepare: async (v) => {
      if (v.startDate && !v.endDate) v.endDate = v.startDate;
      if (v.mandatory) v.priority = null;
    },
    validate: async (v) => {
      const errors: Record<string, string> = {};
      if (!v.startDate) errors.startDate = "Required for a request off";
      endAfterStart(v, errors);
      if (!v.mandatory && !v.priority) errors.priority = "Choose a priority, or tick Mandatory";
      return { errors };
    },
  },
];

export const ENTITIES: Record<string, Entity> = Object.fromEntries(list.map((e) => [e.slug, e]));
