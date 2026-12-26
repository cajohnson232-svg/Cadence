"use server";
// Load a workbook into a group: read it (a preview, nothing saved), then load it. Three workbooks, one loader:
//   onboarding (21 Dec 2026) the onboarding workbook, by a group administrator, into their group (lib/onboarding-import.ts)
//   setup      (26 Dec 2026) the Cadence Setup File, by Cadence staff on the Company console, into a group they choose (lib/setup-file.ts)
//   block      (26 Dec 2026) the Bulk Upload Block Schedule, by a group or system administrator, into the group (lib/block-upload.ts)
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "@/lib/nav";
import { requireAdmin, requireCompanyAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { readGrids } from "@/lib/prior-import";
import { planSummary, readOnboarding, standardParams, type Plan } from "@/lib/onboarding-import";
import { readSetupFile } from "@/lib/setup-file";
import { readBlockSchedule } from "@/lib/block-upload";
import { defaultRows, roleSites } from "@/lib/role-institutions";
import { ensurePeriodicRole, syncPeriodic } from "@/lib/periodic";
import { interpretWithFallback } from "@/lib/rule-interpreter";
import { aiConfigured } from "@/lib/ai";
import { targetRows } from "@/lib/rules";
import { SYSTEM_RULES, TEMPLATES } from "@/lib/rule-templates";
import { ymd } from "@/lib/util";

const MAX_UPLOAD = 5 * 1024 * 1024;

export type WorkbookKind = "onboarding" | "setup" | "block";
export type OnboardingRead = {
  error?: string; at?: number; source?: string; group?: string; groupName?: string;
  plan?: string;                       // the plan as JSON, sent back with "Load"
  summary?: string;
  problems?: Plan["problems"];
  news?: { what: string; add: string[]; update: string[] }[];   // what is new and what is already in the group, by kind
};

const D = (s: string) => new Date(s + "T00:00:00Z");
const key = (s: string) => s.trim().toLowerCase();

/** What the plan adds and updates in this group (for the preview). */
async function compare(pid: string, p: Plan) {
  const [insts, cats, roles, shifts, ivs, people] = await Promise.all([
    db.institution.findMany({ where: { programId: pid }, select: { shortCode: true } }),
    db.shiftCategory.findMany({ where: { programId: pid }, select: { name: true } }),
    db.role.findMany({ where: { programId: pid }, select: { name: true } }),
    db.shift.findMany({ where: { programId: pid }, select: { name: true, institution: { select: { name: true, shortCode: true } } } }),
    db.interval.findMany({ where: { programId: pid }, select: { name: true } }),
    db.participant.findMany({ where: { programId: pid }, select: { email: true, firstName: true, lastName: true } }),
  ]);
  const split = <T,>(what: string, items: T[], label: (x: T) => string, exists: (x: T) => boolean) =>
    ({ what, add: items.filter((x) => !exists(x)).map(label), update: items.filter(exists).map(label) });
  const has = (list: string[]) => { const set = new Set(list.map(key)); return (v: string) => set.has(key(v)); };
  const instHas = has(insts.map((i) => i.shortCode)), catHas = has(cats.map((c) => c.name)), roleHas = has(roles.map((r) => r.name));
  const ivHas = has(ivs.map((i) => i.name)), personHas = has(people.map((x) => x.email));
  const shiftHas = (x: { name: string; institution: string }) => shifts.some((sh) => key(sh.name) === key(x.name) && [sh.institution.name, sh.institution.shortCode].some((n) => key(n) === key(x.institution)));
  return [
    split("Institutions", p.institutions, (x) => `${x.name} (${x.shortCode})`, (x) => instHas(x.shortCode)),
    split("Shift types", p.categories, (x) => x.name, (x) => catHas(x.name)),
    split("Roles", p.roles, (x) => x.name, (x) => roleHas(x.name)),
    split("Shifts", p.shifts, (x) => `${x.name} (${x.institution})`, shiftHas),
    split("Intervals", p.intervals, (x) => x.name, (x) => ivHas(x.name)),
    split("Participants", p.people, (x) => `${x.firstName} ${x.lastName}`, (x) => personHas(x.email)),
    // (26 Dec 2026) the block schedule: roles in intervals and vacations, for people who must already be in the group
    ...(p.assignments.length || p.timeOff.length ? (() => {
      const names = new Set(people.map((x) => key(`${x.firstName} ${x.lastName}`))), emails = new Set(people.map((x) => key(x.email)));
      const inFile = new Set(p.people.flatMap((x) => [key(`${x.firstName} ${x.lastName}`), key(x.email)]));
      const known = (n: string) => names.has(key(n)) || emails.has(key(n)) || inFile.has(key(n));
      const missing = [...new Set([...p.assignments.map((a) => a.person), ...p.timeOff.map((t) => t.person)].filter((n) => !known(n)))];
      return [
        { what: "Roles in intervals", add: p.assignments.filter((a) => known(a.person)).map((a) => `${a.person}: ${a.interval} ${a.role}`), update: [] as string[] },
        { what: "Vacations", add: p.timeOff.filter((t) => known(t.person)).map((t) => `${t.person} ${t.start} to ${t.end}`), update: [] as string[] },
        { what: "Not participants of this group (left out)", add: missing, update: [] as string[] },
      ];
    })() : []),
  ];
}

/** The group a workbook goes into, and whether this person may load it there. */
async function target(kind: WorkbookKind, fd: FormData): Promise<{ pid: string; userId: string; name: string } | { error: string }> {
  if (kind === "setup") {
    const acc = await requireCompanyAdmin();
    const gid = String(fd.get("group") ?? "");
    const g = gid ? await db.program.findUnique({ where: { id: gid }, include: { system: { select: { name: true } } } }) : null;
    if (!g || g.archivedAt) return { error: "Choose the group to set up." };
    return { pid: g.id, userId: acc.userId, name: `${g.system.name}: ${g.name}` };
  }
  const s = await requireAdmin();
  if (s.access !== "ADMIN") return { error: "Only a group administrator can load a workbook." };
  return { pid: s.programId, userId: s.userId, name: s.programName };
}
const kindOf = (fd: FormData): WorkbookKind => (["setup", "block"].includes(String(fd.get("kind"))) ? String(fd.get("kind")) as WorkbookKind : "onboarding");
const WORKBOOK = { onboarding: "the Cadence onboarding workbook", setup: "the Cadence Setup File", block: "the Cadence Bulk Upload Block Schedule workbook" };

export async function readOnboardingFile(_prev: OnboardingRead, fd: FormData): Promise<OnboardingRead> {
  const kind = kindOf(fd);
  const t = await target(kind, fd);
  if ("error" in t) return { error: t.error, at: Date.now() };
  const file = fd.get("file");
  if (!(file instanceof File) || !file.size) return { error: `Choose ${WORKBOOK[kind]} (.xlsx), filled in.`, at: Date.now() };
  if (file.size > MAX_UPLOAD) return { error: "That file is over 5 MB.", at: Date.now() };
  if (!/\.xlsx$/i.test(file.name)) return { error: `Choose an Excel workbook (.xlsx): ${WORKBOOK[kind]}.`, at: Date.now() };
  let plan: Plan;
  try {
    const grids = await readGrids(Buffer.from(await file.arrayBuffer()), file.name);
    if (kind === "setup") plan = readSetupFile(grids);
    else if (kind === "block") {
      const ivs = await db.interval.findMany({ where: { programId: t.pid }, select: { name: true, startDate: true, endDate: true } });
      plan = readBlockSchedule(grids, ivs.map((i) => ({ name: i.name, start: ymd(i.startDate), end: ymd(i.endDate) })));
    } else plan = readOnboarding(grids);
  } catch { return { error: "That file could not be read. Open it in Excel, save it again as .xlsx, and try again.", at: Date.now() }; }
  return { source: file.name, group: t.pid, groupName: t.name, plan: JSON.stringify(plan), summary: planSummary(plan), problems: plan.problems, news: await compare(t.pid, plan), at: Date.now() };
}

export type OnboardingLoad = { error?: string; at?: number };

/** Load the plan read from the workbook into the group. Adds and updates; removes nothing but standard rules marked "Remove". */
export async function loadOnboarding(_prev: OnboardingLoad, fd: FormData): Promise<OnboardingLoad> {
  const kind = kindOf(fd);
  const t = await target(kind, fd);
  if ("error" in t) return { error: t.error, at: Date.now() };
  let p: Plan;
  try { p = JSON.parse(String(fd.get("plan") ?? "")) as Plan; } catch { return { error: "Read the workbook again; it was not understood.", at: Date.now() }; }
  if (!p || !Array.isArray(p.institutions) || !Array.isArray(p.shifts) || !Array.isArray(p.people)) return { error: "Read the workbook again; it was not understood.", at: Date.now() };
  for (const k of ["categories", "roles", "intervals", "assignments", "availability", "timeOff", "standard", "words"] as const) if (!Array.isArray(p[k])) p[k] = [];
  const { said, left } = await applyPlan(t.pid, t.userId, p, kind);
  revalidatePath("/", "layout");
  const what = { onboarding: "Onboarding workbook loaded", setup: `Setup File loaded into ${t.name}`, block: "Block schedule loaded" }[kind];
  const msg = encodeURIComponent(`${what}: ${said}.${left}`);
  if (kind === "setup") redirect(`/company?notice=${msg}`);
  if (kind === "block") redirect(`/assignments?notice=${msg}`);
  redirect(`/settings?notice=${msg}`);
}

/** Load a plan into group `pid`: everything the three workbooks can hold. Returns what was done, for the message. */
async function applyPlan(pid: string, userId: string, p: Plan, kind: WorkbookKind): Promise<{ said: string; left: string }> {
  const notes: string[] = [];
  const counts = { institutions: 0, categories: 0, roles: 0, shifts: 0, grid: 0, intervals: 0, people: 0, assignments: 0, availability: 0, timeOff: 0, standard: 0, drafts: 0 };

  await db.$transaction(async (tx) => {
    // the group
    if (p.program?.timezone || p.program?.requestsRequireApproval != null)
      await tx.program.update({ where: { id: pid }, data: { ...(p.program.timezone ? { timezone: p.program.timezone } : {}),
        ...(p.program.requestsRequireApproval != null ? { requestsRequireApproval: p.program.requestsRequireApproval } : {}) } });

    // institutions (by short code) and their areas (by name)
    const instId = new Map<string, string>();               // by short code and by name, lower case
    for (const i of await tx.institution.findMany({ where: { programId: pid } })) { instId.set(key(i.shortCode), i.id); instId.set(key(i.name), i.id); }
    for (const i of p.institutions) {
      const id = instId.get(key(i.shortCode));
      const row = id ? await tx.institution.update({ where: { id }, data: { name: i.name, timezone: i.timezone, address: i.address, active: true, archivedAt: null } })
        : await tx.institution.create({ data: { programId: pid, name: i.name, shortCode: i.shortCode, timezone: i.timezone, address: i.address } });
      instId.set(key(i.shortCode), row.id); instId.set(key(i.name), row.id); counts.institutions++;
      const areas = await tx.area.findMany({ where: { institutionId: row.id } });
      for (const a of i.areas) if (!areas.some((x) => key(x.name) === key(a)))
        await tx.area.create({ data: { institutionId: row.id, name: a, shortCode: a.replace(/[^A-Za-z0-9]/g, "").slice(0, 6).toUpperCase() || "AREA" } });
    }

    // shift types (by name)
    const catId = new Map((await tx.shiftCategory.findMany({ where: { programId: pid } })).map((c) => [key(c.name), c.id]));
    for (const c of p.categories) {
      const id = catId.get(key(c.name));
      const data = { name: c.name, sortOrder: c.sortOrder, isNight: c.isNight, balanceGroup: c.balanceGroup, color: c.color };
      const row = id ? await tx.shiftCategory.update({ where: { id }, data }) : await tx.shiftCategory.create({ data: { ...data, programId: pid } });
      catId.set(key(c.name), row.id); counts.categories++;
    }

    // roles (by name), counted in shifts or hours, and their institutions
    await ensurePeriodicRole(tx, pid);
    const roleRows = await tx.role.findMany({ where: { programId: pid } });
    const roleId = new Map(roleRows.map((r) => [key(r.name), r.id]));
    for (const r of p.roles) {
      const id = roleId.get(key(r.name));
      const hours = r.unit === "HOURS";
      const data = { name: r.name, level: r.level, contractUnit: r.unit, active: true, archivedAt: null,
        defaultMinShifts: hours ? null : r.min, defaultMaxShifts: hours ? null : r.max, defaultMinHours: hours ? r.min : null, defaultMaxHours: hours ? r.max : null };
      const row = id ? await tx.role.update({ where: { id }, data }) : await tx.role.create({ data: { ...data, programId: pid } });
      roleId.set(key(r.name), row.id); counts.roles++;
      if (r.sites.length) {
        const known = r.sites.map((x) => ({ ...x, id: instId.get(key(x.name)) }));
        const missing = known.filter((x) => !x.id).map((x) => x.name);
        if (missing.length) notes.push(`${r.name}: institution ${missing.join(", ")} is not in the group, so its institutions were left as they were.`);
        else {
          const shares = known.length > 1 ? known.map((x) => x.share ?? Math.floor(100 / known.length)) : [null];
          if (known.length > 1 && shares.reduce((t: number, x) => t + (x ?? 0), 0) !== 100) shares[0] = 100 - shares.slice(1).reduce((t: number, x) => t + (x ?? 0), 0);
          await tx.roleInstitution.deleteMany({ where: { roleId: row.id } });
          await tx.roleInstitution.createMany({ data: known.map((x, i) => ({ roleId: row.id, institutionId: x.id!, sharePercent: shares[i] })) });
        }
      }
    }

    // shifts (by name and institution)
    const shiftRows = await tx.shift.findMany({ where: { programId: pid } });
    const shiftId = new Map(shiftRows.map((x) => [`${key(x.name)}|${x.institutionId}`, x.id]));
    for (const x of p.shifts) {
      const inst = instId.get(key(x.institution)), cat = catId.get(key(x.category));
      if (!inst || !cat) { notes.push(`Shift ${x.name}: ${!inst ? `institution "${x.institution}"` : `shift type "${x.category}"`} is not in the group, so it was left out.`); continue; }
      let areaId: string | null = null;
      if (x.area) {
        const area = await tx.area.findFirst({ where: { institutionId: inst, name: { equals: x.area, mode: "insensitive" } } });
        areaId = area?.id ?? null;
        if (!area) notes.push(`Shift ${x.name}: area "${x.area}" is not one of its institution's areas, so it has no area.`);
      }
      const data = { name: x.name, institutionId: inst, categoryId: cat, areaId, startMinute: x.startMinute, durationMinutes: x.durationMinutes, daysOfWeek: x.days,
        countsAsPreviousDay: x.belongsToPreviousDay, countsTowardTotal: x.countsTowardTotal, anyInstitution: x.anyInstitution, isBackup: x.isBackup,
        minParticipants: x.min, maxParticipants: x.max, active: true, archivedAt: null };
      const id = shiftId.get(`${key(x.name)}|${inst}`);
      const row = id ? await tx.shift.update({ where: { id }, data }) : await tx.shift.create({ data: { ...data, programId: pid } });
      shiftId.set(`${key(x.name)}|${inst}`, row.id); counts.shifts++;
    }

    // who works which shift: the shifts on the tab get exactly what the tab says (blank = can work)
    if (p.grid) {
      const onTab = new Set<string>();
      for (const c of p.grid) {
        const inst = instId.get(key(c.institution)), sid = inst ? shiftId.get(`${key(c.shift)}|${inst}`) : undefined, rid = roleId.get(key(c.role));
        if (!sid || !rid) { notes.push(`Who works which shift: ${c.shift} / ${c.role} is not a shift and role of the group, so it was left out.`); continue; }
        onTab.add(sid);
        await tx.shiftRole.upsert({ where: { shiftId_roleId: { shiftId: sid, roleId: rid } }, create: { shiftId: sid, roleId: rid, eligible: c.eligible, requiredCount: c.requiredCount },
          update: { eligible: c.eligible, requiredCount: c.requiredCount } });
        counts.grid++;
      }
      // a blank cell means "can work": a setting left from before for a shift on the tab, and not on the tab now, goes
      const listed = new Set(p.grid.map((c) => `${shiftId.get(`${key(c.shift)}|${instId.get(key(c.institution))}`)}|${roleId.get(key(c.role))}`));
      const loaded = p.shifts.map((x) => shiftId.get(`${key(x.name)}|${instId.get(key(x.institution))}`)).filter((x): x is string => !!x);
      for (const r of await tx.shiftRole.findMany({ where: { shiftId: { in: loaded } } }))
        if (!listed.has(`${r.shiftId}|${r.roleId}`)) await tx.shiftRole.delete({ where: { shiftId_roleId: { shiftId: r.shiftId, roleId: r.roleId } } });
    }

    // intervals (by name)
    const ivRows = await tx.interval.findMany({ where: { programId: pid } });
    const ivId = new Map(ivRows.map((i) => [key(i.name), i]));
    for (const i of p.intervals) {
      if (ivId.has(key(i.name))) continue;
      if (ivRows.concat([...ivId.values()]).some((o) => o.startDate <= D(i.end) && o.endDate >= D(i.start) && key(o.name) !== key(i.name))) {
        notes.push(`Interval ${i.name}: its dates overlap another interval's, so it was left out.`); continue;
      }
      const row = await tx.interval.create({ data: { programId: pid, name: i.name, startDate: D(i.start), endDate: D(i.end), requestsOpen: i.requestsOpen, requestDeadline: i.deadline ? D(i.deadline) : null } });
      ivId.set(key(i.name), row); counts.intervals++;
    }

    // participants (by email): new ones are added; for those already here, phone and graduation year are filled in if missing
    const personRows = await tx.participant.findMany({ where: { programId: pid } });
    const byEmail = new Map(personRows.map((x) => [key(x.email), x]));
    const byName = new Map(personRows.map((x) => [key(`${x.firstName} ${x.lastName}`), x]));
    for (const x of p.people) {
      const have = byEmail.get(key(x.email));
      const row = have
        ? await tx.participant.update({ where: { id: have.id }, data: { phone: have.phone ?? x.phone, graduationYear: have.graduationYear ?? x.graduationYear } })
        : await tx.participant.create({ data: { programId: pid, firstName: x.firstName, lastName: x.lastName, email: x.email, phone: x.phone, graduationYear: x.graduationYear,
            periodic: x.periodic, calendarToken: randomBytes(24).toString("base64url") } });
      if (!have) counts.people++;
      byEmail.set(key(x.email), row); byName.set(key(`${x.firstName} ${x.lastName}`), row);
    }
    const person = (name: string) => byName.get(key(name)) ?? byEmail.get(key(name));

    // roles in each interval: the Participants tab's role is for the first interval; the Interval Assignments tab for any
    const allInsts = (await tx.institution.findMany({ where: { programId: pid, active: true, archivedAt: null }, orderBy: [{ name: "asc" }, { id: "asc" }] })).map((i) => i.id);
    const first = [...ivId.values()].sort((a, b) => +a.startDate - +b.startDate)[0];
    const wanted: { person: string; interval: string; role: string; sites: { name: string; share: number | null }[]; row: number; sheet: string }[] = [];
    if (first) for (const x of p.people) if (x.role && !x.periodic) wanted.push({ person: `${x.firstName} ${x.lastName}`, interval: first.name, role: x.role, sites: [], row: x.row, sheet: "Participants" });
    wanted.push(...p.assignments.map((a) => ({ ...a, sheet: "Interval Assignments" })));
    const seen = new Set<string>();
    for (const a of wanted.reverse()) {                              // the Interval Assignments tab wins over the Participants tab
      const who = person(a.person), iv = ivId.get(key(a.interval)), rid = roleId.get(key(a.role));
      if (!who || !iv || !rid) { notes.push(`${a.sheet} row ${a.row}: ${!who ? `"${a.person}" is not a participant` : !iv ? `"${a.interval}" is not an interval` : `"${a.role}" is not a role`}, so it was left out.`); continue; }
      if (seen.has(`${who.id}|${iv.id}`)) continue;
      seen.add(`${who.id}|${iv.id}`);
      if (who.periodic) { notes.push(`${a.person} is a periodic participant: Cadence assigns them to intervals itself, so line ${a.row} of ${a.sheet} was left out.`); continue; }
      const existing = await tx.assignment.findFirst({ where: { participantId: who.id, intervalId: iv.id } });
      const overlap = await tx.assignment.findFirst({ where: { participantId: who.id, NOT: { intervalId: iv.id }, startDate: { lte: iv.endDate }, endDate: { gte: iv.startDate } } });
      if (overlap) { notes.push(`${a.person}: an assignment overlapping ${iv.name} is already there, so ${a.sheet} row ${a.row} was left out.`); continue; }
      const sites = a.sites.map((x) => ({ ...x, id: instId.get(key(x.name)) }));
      const rows = sites.length && sites.every((x) => x.id)
        ? sites.map((x) => ({ institutionId: x.id!, sharePercent: sites.length > 1 ? x.share ?? Math.floor(100 / sites.length) : null }))
        : defaultRows(await roleSites(rid), allInsts);
      if (existing) {
        await tx.assignmentInstitution.deleteMany({ where: { assignmentId: existing.id } });
        await tx.assignment.update({ where: { id: existing.id }, data: { roleId: rid, institutions: { create: rows } } });
      } else {
        await tx.assignment.create({ data: { programId: pid, participantId: who.id, roleId: rid, intervalId: iv.id, startDate: iv.startDate, endDate: iv.endDate, institutions: { create: rows } } });
      }
      counts.assignments++;
    }

    // periodic availability and time off
    for (const a of p.availability) {
      const who = person(a.person);
      if (!who) { notes.push(`Periodic Availability row ${a.row}: "${a.person}" is not a participant, so it was left out.`); continue; }
      if (!who.periodic) await tx.participant.update({ where: { id: who.id }, data: { periodic: true } });
      await tx.periodicAvailability.create({ data: { participantId: who.id, kind: a.kind, startDate: a.start ? D(a.start) : null, endDate: a.end ? D(a.end) : null,
        weekdays: a.weekdays, nth: a.nth, minShifts: a.min, maxShifts: a.max, note: a.note } });
      counts.availability++;
    }
    for (const t of p.timeOff) {
      const who = person(t.person);
      if (!who) { notes.push(`Time Off row ${t.row}: "${t.person}" is not a participant, so it was left out.`); continue; }
      const dup = await tx.timeOff.findFirst({ where: { participantId: who.id, kind: t.kind, startDate: D(t.start), endDate: D(t.end) } });
      if (dup) continue;
      await tx.timeOff.create({ data: { programId: pid, participantId: who.id, kind: t.kind, startDate: D(t.start), endDate: D(t.end), reason: t.reason, status: "APPROVED",
        ...(t.kind === "REQUEST_OFF" ? { priority: "MEDIUM" as const } : {}) } });
      counts.timeOff++;
    }

    // standard rules: keep (made if missing), change, or remove
    for (const r of p.standard) {
      const there = await tx.rule.findMany({ where: { programId: pid, template: r.template, scope: "PROGRAM", archivedAt: null } });
      if (r.action === "REMOVE") { for (const x of there) await tx.rule.delete({ where: { id: x.id } }); counts.standard++; continue; }
      const base = SYSTEM_RULES.find((x) => x.template === r.template);
      const level = r.action === "CHANGE" && r.level ? r.level : (there[0]?.level ?? base?.level ?? "HARD");
      const params = r.action === "CHANGE" && r.value != null ? standardParams(r.template, r.value) : (there[0]?.params ?? base?.params ?? {});
      const priority = level === "SOFT" ? (r.action === "CHANGE" && r.priority ? r.priority : there[0]?.priority ?? base?.priority ?? 5) : null;
      const data = { params: params as object, level, priority, weight: level === "SOFT" ? (there[0]?.weight ?? base?.weight ?? 10) : null, enabled: true, status: "PUBLISHED" as const,
        publishedAt: new Date(), publishedById: userId };
      if (there[0]) await tx.rule.update({ where: { id: there[0].id }, data });
      else await tx.rule.create({ data: { ...data, programId: pid, scope: "PROGRAM", template: r.template, source: "SYSTEM", createdById: userId } });
      counts.standard++;
    }
    await tx.auditLog.create({ data: { programId: pid, userId, entity: "Program", entityId: pid, action: { onboarding: "onboarding-workbook", setup: "setup-file", block: "block-schedule-upload" }[kind], changes: counts } });
  }, { timeout: 120_000, maxWait: 20_000 });

  // rules in plain words: read the way the rule assistant reads them, saved as drafts to review (none enforced yet)
  if (p.words?.length) {
    const [roles, insts, cats, people, shifts] = await Promise.all([
      db.role.findMany({ where: { programId: pid } }), db.institution.findMany({ where: { programId: pid } }),
      db.shiftCategory.findMany({ where: { programId: pid } }), db.participant.findMany({ where: { programId: pid } }),
      db.shift.findMany({ where: { programId: pid }, include: { institution: true } }),
    ]);
    const ctx = { today: ymd(new Date()), roles: roles.map((r) => ({ id: r.id, name: r.name })), institutions: insts.map((i) => ({ id: i.id, name: i.name, shortCode: i.shortCode })),
      categories: cats.map((c) => ({ id: c.id, name: c.name, isNight: c.isNight })), shifts: shifts.map((x) => ({ id: x.id, name: x.name, institution: x.institution.name })),
      participants: people.map((x) => ({ id: x.id, name: `${x.firstName} ${x.lastName}`, lastName: x.lastName, roleId: null })) };
    const find = (scope: string, who: string | null) => {
      if (!who) return [];
      const k = key(who);
      if (scope === "ROLE") return roles.filter((r) => key(r.name) === k).map((r) => r.id);
      if (scope === "INSTITUTION") return insts.filter((i) => key(i.name) === k || key(i.shortCode) === k).map((i) => i.id);
      if (scope === "PARTICIPANT") return people.filter((x) => key(`${x.firstName} ${x.lastName}`) === k || key(x.email) === k).map((x) => x.id);
      return [];
    };
    const existingTexts = new Set((await db.rule.findMany({ where: { programId: pid, originalText: { not: null } }, select: { originalText: true } })).map((r) => key(r.originalText!)));
    for (const w of p.words) {
      if (existingTexts.has(key(w.text))) continue;                 // already loaded once
      const { proposal } = await interpretWithFallback(w.text, ctx);
      const scope = w.appliesTo;
      const ids = scope === "PROGRAM" ? [] : find(scope, w.who);
      const useOurs = scope === "PROGRAM" || ids.length;
      const known = TEMPLATES.some((t) => t.key === proposal.template);
      await db.rule.create({ data: {
        programId: pid, template: known ? proposal.template : "count", params: (known ? proposal.params : {}) as object,
        scope: useOurs ? scope : proposal.scope, level: w.level, priority: w.level === "SOFT" ? (w.priority ?? 3) : null, weight: w.level === "SOFT" ? (proposal.weight ?? 10) : null,
        originalText: w.text, notes: `From ${WORKBOOK[kind]} (${w.sheet}, row ${w.row}).${proposal.notes ? " " + proposal.notes : ""}`,
        source: aiConfigured() ? "AI_ASSISTED" : "MANUAL", needsReview: true, status: "DRAFT", enabled: true, createdById: userId,
        targets: { create: targetRows(useOurs ? scope : proposal.scope, useOurs ? ids : proposal.targetIds) },
      } });
      counts.drafts++;
    }
  }

  await syncPeriodic(pid);                                           // periodic participants into the draft intervals
  const n = (k: number, w: string, ws = `${w}s`) => `${k} ${k === 1 ? w : ws}`;
  const said = [n(counts.institutions, "institution"), n(counts.categories, "shift type"), n(counts.roles, "role"), n(counts.shifts, "shift"),
    n(counts.intervals, "new interval"), n(counts.people, "new participant"), n(counts.assignments, "interval assignment"),
    counts.availability ? n(counts.availability, "periodic availability line") : "", counts.timeOff ? n(counts.timeOff, "time-off line") : "",
    n(counts.standard, "standard rule"), counts.drafts ? `${n(counts.drafts, "rule in plain words", "rules in plain words")} saved as drafts to review on Rules` : ""].filter(Boolean).join(", ");
  const left = notes.length ? ` Left out or changed: ${notes.slice(0, 8).join(" ")}${notes.length > 8 ? ` (and ${notes.length - 8} more)` : ""}` : "";
  return { said, left };
}
