"use server";
// The participant's assignment page: everything about one person in one interval.
// Every action checks who is asking, that the participant and interval belong to the program,
// and answers by sending the browser back to the page with a message.

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { adjText } from "@/lib/adjust";
import { requireAdmin } from "@/lib/auth";
import { overlaps, parseYmd, toMinutes } from "@/lib/util";
import { instOf } from "@/lib/scope";
import { defaultRows, roleSites, siteProblem } from "@/lib/role-institutions";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const page = (pid: string, iv: string) => `/assignments/${pid}?interval=${iv}`;
const back = (pid: string, iv: string, kind: "notice" | "error", text: string, anchor = ""): never =>
  redirect(`${page(pid, iv)}&${kind}=${encodeURIComponent(text)}${anchor ? `#${anchor}` : ""}`);
const date = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? parseYmd(v) : null);
const minutes = (v: string) => { if (!/^\d{1,2}:\d{2}$/.test(v)) return null; const m = toMinutes(v); return m >= 0 && m < 1440 ? m : null; };

/** The participant and interval, both checked to belong to the signed-in program, and this person's assignment for it (if any). */
async function scope(pid: string, iv: string) {
  const s = await requireAdmin();
  const [p, interval] = await Promise.all([
    db.participant.findFirst({ where: { id: pid, programId: s.programId } }),
    db.interval.findFirst({ where: { id: iv, programId: s.programId } }),
  ]);
  if (!p || !interval) redirect("/assignments?error=" + encodeURIComponent("That participant or interval does not exist."));
  const a = await db.assignment.findFirst({ where: { participantId: pid, startDate: { lte: interval.endDate }, endDate: { gte: interval.startDate } }, include: { role: true }, orderBy: { startDate: "asc" } });
  return { s, p, interval, a };
}
const inside = (d: Date | null, iv: { startDate: Date; endDate: Date }) => !d || (d >= iv.startDate && d <= iv.endDate);
const done = (pid: string, iv: string, text: string, anchor = "") => { revalidatePath("/", "layout"); back(pid, iv, "notice", text, anchor); };

/** The role chosen on a form: one of the program's, not archived. */
async function chosenRole(programId: string, fd: FormData) {
  const id = str(fd, "roleId");
  return id ? db.role.findFirst({ where: { id, programId, archivedAt: null } }) : null;
}

/** Put a participant on an interval with a role (16 Dec 2026): the whole interval, shift or hour counts from the role, and
 *  the role's institutions with its default shares (every institution when the role names none). */
export async function assignToInterval(pid: string, iv: string, fd: FormData) {
  const { s, p, interval, a } = await scope(pid, iv);
  if (a) back(pid, iv, "error", "Already assigned to this interval.");
  const role = await chosenRole(s.programId, fd);
  if (!role) back(pid, iv, "error", "Choose their role for this interval.");
  if (p.periodic !== !!role!.periodic) back(pid, iv, "error", p.periodic ? `${p.firstName} ${p.lastName} is a periodic participant: the ${role!.name} role is not for them. Use the Periodic Participant role.` : `The ${role!.name} role is for periodic participants only.`);
  const others = await db.assignment.findMany({ where: { participantId: pid } });
  if (others.some((o) => overlaps(o.startDate, o.endDate, interval.startDate, interval.endDate)))
    back(pid, iv, "error", "This person has an older assignment that overlaps the interval. Remove it first.");
  const insts = await db.institution.findMany({ where: { ...instOf(s.programId), active: true, archivedAt: null }, orderBy: [{ name: "asc" }, { id: "asc" }] });
  const rows = defaultRows(await roleSites(role!.id), insts.map((i) => i.id));
  await db.assignment.create({ data: {
    programId: s.programId, participantId: pid, roleId: role!.id, intervalId: iv, startDate: interval.startDate, endDate: interval.endDate,
    institutions: { create: rows },
  } });
  done(pid, iv, `${p.firstName} ${p.lastName} is assigned to ${interval.name} as ${role!.name}.`);
}

/** Change their role for this interval. When the new role names its institutions and the assignment's no longer fit,
 *  the institutions are reset to the role's (with its shares), and the message says so. */
export async function saveRole(pid: string, iv: string, fd: FormData) {
  const { s, a, p } = await scope(pid, iv);
  if (!a) back(pid, iv, "error", "Assign this person to the interval first.");
  const role = await chosenRole(s.programId, fd);
  if (!role) back(pid, iv, "error", "Choose a role.", "role");
  if (p.periodic !== !!role!.periodic) back(pid, iv, "error", p.periodic ? "A periodic participant can only have the Periodic Participant role." : `The ${role!.name} role is for periodic participants only.`, "role");
  if (role!.id === a!.roleId) back(pid, iv, "notice", `Already ${role!.name}.`, "role");
  const [sites, current, insts] = await Promise.all([
    roleSites(role!.id), db.assignmentInstitution.findMany({ where: { assignmentId: a!.id } }),
    db.institution.findMany({ where: { ...instOf(s.programId) } }),
  ]);
  const name = (id: string) => insts.find((i) => i.id === id)?.name ?? "that institution";
  const reset = !!siteProblem(sites, current.map((c) => c.institutionId), name, role!.name);
  await db.$transaction([
    db.assignment.update({ where: { id: a!.id }, data: { roleId: role!.id } }),
    ...(reset ? [
      db.assignmentInstitution.deleteMany({ where: { assignmentId: a!.id } }),
      db.assignmentInstitution.createMany({ data: defaultRows(sites, []).map((r) => ({ assignmentId: a!.id, ...r })) }),
    ] : []),
  ]);
  done(pid, iv, `Role for this interval: ${role!.name}.${reset ? ` Institutions set to ${role!.name}'s: ${sites.map((x) => name(x.institutionId)).join(", ")}.` : ""}`, "role");
}

export async function removeFromInterval(pid: string, iv: string) {
  const { a, p, interval } = await scope(pid, iv);
  if (!a) back(pid, iv, "error", "Not assigned to this interval.");
  await db.$transaction([
    db.timeOff.updateMany({ where: { assignmentId: a!.id }, data: { assignmentId: null } }),
    db.assignment.delete({ where: { id: a!.id } }),
  ]);
  done(pid, iv, `${p.firstName} ${p.lastName} is no longer assigned to ${interval.name}. Their time off, adjustments and notes for it are kept.`);
}

/** Institutions, with a target split when there are two or more, and optional dates at each. */
export async function saveInstitutions(pid: string, iv: string, fd: FormData) {
  const { s, a, interval } = await scope(pid, iv);
  if (!a) back(pid, iv, "error", "Assign this person to the interval first.");
  const insts = await db.institution.findMany({ where: { ...instOf(s.programId) }, orderBy: [{ name: "asc" }, { id: "asc" }] });
  const chosen = insts.filter((i) => fd.get(`inst_${i.id}`) === "on");
  if (!chosen.length) back(pid, iv, "error", "Choose at least one institution.", "institutions");
  // only among the role's institutions (16 Dec 2026); a role with one institution fixes it
  const why = siteProblem(await roleSites(a!.roleId), chosen.map((i) => i.id), (id) => insts.find((i) => i.id === id)?.name ?? "that institution", a!.role.name);
  if (why) back(pid, iv, "error", why, "institutions");
  const rows = [];
  for (const i of chosen) {
    const pct = str(fd, `pct_${i.id}`), from = str(fd, `from_${i.id}`), until = str(fd, `until_${i.id}`);
    const sharePercent = chosen.length > 1 ? (/^\d{1,3}$/.test(pct) ? Number(pct) : NaN) : null;
    if (chosen.length > 1 && !(sharePercent! >= 0 && sharePercent! <= 100)) back(pid, iv, "error", `Enter the percentage of shifts at ${i.name} (0 to 100).`, "institutions");
    const startDate = from ? date(from) : null, endDate = until ? date(until) : null;
    if ((from && !startDate) || (until && !endDate)) back(pid, iv, "error", `The dates at ${i.name} are not valid dates.`, "institutions");
    if (!inside(startDate, interval) || !inside(endDate, interval)) back(pid, iv, "error", `The dates at ${i.name} must be inside ${interval.name}.`, "institutions");
    if (startDate && endDate && endDate < startDate) back(pid, iv, "error", `At ${i.name}, "until" is before "from".`, "institutions");
    rows.push({ institutionId: i.id, sharePercent, startDate: startDate && startDate > interval.startDate ? startDate : null, endDate: endDate && endDate < interval.endDate ? endDate : null });
  }
  if (rows.length > 1) {
    const sum = rows.reduce((t, r) => t + (r.sharePercent ?? 0), 0);
    if (sum !== 100) back(pid, iv, "error", `The percentages add up to ${sum}%. They must add up to 100%.`, "institutions");
  }
  await db.$transaction([
    db.assignmentInstitution.deleteMany({ where: { assignmentId: a!.id } }),
    db.assignmentInstitution.createMany({ data: rows.map((r) => ({ assignmentId: a!.id, ...r })) }),
  ]);
  done(pid, iv, "Institutions saved.", "institutions");
}

export async function addAdjustment(pid: string, iv: string, fd: FormData) {
  const { s, a } = await scope(pid, iv);
  if (!a) back(pid, iv, "error", "Assign this person to the interval first.", "adjustments");
  // (20 Dec 2026) in shifts or in hours, as chosen; the role's unit if none is chosen
  const chosen = str(fd, "unit");
  const unit = chosen === "HOURS" || chosen === "SHIFTS" ? chosen : a!.role.contractUnit;
  const inHours = unit === "HOURS";
  const delta = Number(str(fd, "delta"));
  if (!Number.isInteger(delta) || delta === 0 || Math.abs(delta) > (inHours ? 400 : 31))
    back(pid, iv, "error", `Enter a whole number of ${inHours ? "hours" : "shifts"} to add (e.g. ${inHours ? 12 : 2}) or take away (e.g. -${inHours ? 12 : 2}).`, "adjustments");
  await db.shiftAdjustment.create({ data: { programId: s.programId, participantId: pid, intervalId: iv, delta, unit, reason: str(fd, "reason").slice(0, 500), createdById: s.userId } });
  done(pid, iv, `Adjustment of ${adjText({ delta, unit })} added.`, "adjustments");
}

export async function deleteAdjustment(pid: string, iv: string, id: string) {
  await scope(pid, iv);
  await db.shiftAdjustment.deleteMany({ where: { id, participantId: pid, intervalId: iv } });
  done(pid, iv, "Adjustment removed.", "adjustments");
}

/** Required time off: whole days, or the same time window on each of those days. Always enforced. */
/** Required time off (12 Dec 2026): one span, from a start date and time to an end date and time. The schedule never puts
 *  them on a shift that overlaps it, always. The reason is optional. */
export async function addRequiredOff(pid: string, iv: string, fd: FormData) {
  const { s, a, interval } = await scope(pid, iv);
  const from = date(str(fd, "from")), until = date(str(fd, "until") || str(fd, "from"));
  const startMinute = minutes(str(fd, "startTime") || "00:00"), endMinute = minutes(str(fd, "endTime") || "23:59");
  if (!from || !until) back(pid, iv, "error", "Enter the date it starts (and the date it ends, if later).", "time-off");
  if (startMinute == null || endMinute == null) back(pid, iv, "error", "Enter the time it starts and the time it ends.", "time-off");
  if (until!.getTime() + endMinute! * 60000 <= from!.getTime() + startMinute! * 60000) back(pid, iv, "error", "It ends before it starts.", "time-off");
  if (!overlaps(from!, until!, interval.startDate, interval.endDate)) back(pid, iv, "error", `The time off must fall at least partly inside ${interval.name}.`, "time-off");
  await db.timeOff.create({ data: {
    programId: s.programId, participantId: pid, intervalId: iv, assignmentId: a?.id ?? null, kind: "REQUIRED_OFF", startDate: from!, endDate: until!,
    startMinute, endMinute, continuous: true, mandatory: true, status: "APPROVED", reason: str(fd, "reason").slice(0, 500) || null, createdById: s.userId,
  } });
  done(pid, iv, "Required time off added. The schedule will never put them on a shift that overlaps it.", "time-off");
}

/** Specific shifts on or off on one day (12 Dec 2026): for each shift chosen, they must work it that day, or cannot.
 *  Refused when it cannot be met: a shift that does not run that day, one they are not eligible for, more than one shift
 *  to work on a day, or a shift to work on vacation or during required time off. */
export async function addShiftOnOff(pid: string, iv: string, fd: FormData) {
  const { s, a, interval } = await scope(pid, iv);
  if (!a) back(pid, iv, "error", "Assign this person to the interval first.", "shift-on-off");
  const day = date(str(fd, "date"));
  if (!day || day < interval.startDate || day > interval.endDate) back(pid, iv, "error", `Choose a day inside ${interval.name}.`, "shift-on-off");
  if (day! < a!.startDate || day! > a!.endDate) back(pid, iv, "error", "They are not assigned on that day.", "shift-on-off");
  const on = fd.getAll("on").map(String), off = fd.getAll("off").map(String).filter((x) => !on.includes(x));
  if (!on.length && !off.length) back(pid, iv, "error", "Choose at least one shift to work or not work that day.", "shift-on-off");
  const [shifts, roleRows, inst, existing, offs] = await Promise.all([
    db.shift.findMany({ where: { id: { in: [...on, ...off] }, programId: s.programId, archivedAt: null } }),
    db.shiftRole.findMany({ where: { roleId: a!.roleId } }),
    db.assignmentInstitution.findMany({ where: { assignmentId: a!.id } }),
    db.shiftOnOff.findMany({ where: { participantId: pid, date: day!, works: true }, include: { shift: true } }),
    db.timeOff.findMany({ where: { participantId: pid, status: "APPROVED", startDate: { lte: day! }, endDate: { gte: day! }, kind: { in: ["VACATION", "REQUIRED_OFF"] } } }),
  ]);
  if (shifts.length !== new Set([...on, ...off]).size) back(pid, iv, "error", "One of those shifts is not a shift of this group.", "shift-on-off");
  const wd = (day!.getUTCDay() + 6) % 7, label = day!.toISOString().slice(0, 10);
  const byId = new Map(shifts.map((x) => [x.id, x]));
  for (const id of [...on, ...off]) if (!byId.get(id)!.daysOfWeek.includes(wd)) back(pid, iv, "error", `${byId.get(id)!.name} does not run on ${label}.`, "shift-on-off");
  if (on.length > 1) back(pid, iv, "error", "Someone can work only one shift a day: choose one shift to work.", "shift-on-off");
  if (on.length) {
    const x = byId.get(on[0])!;
    const elig = roleRows.find((r) => r.shiftId === x.id)?.eligible ?? true;
    if (!elig) back(pid, iv, "error", `Their role cannot work ${x.name} (the shift's role grid).`, "shift-on-off");
    if (!inst.some((i) => i.institutionId === x.institutionId)) back(pid, iv, "error", `They are not assigned to ${x.name}'s institution this interval.`, "shift-on-off");
    const other = existing.find((e) => e.shiftId !== x.id);
    if (other) back(pid, iv, "error", `They are already set to work ${other.shift.name} that day. Remove that first.`, "shift-on-off");
    const t0 = day!.getTime() + ((x.countsAsPreviousDay ? 1440 : 0) + x.startMinute) * 60000, t1 = t0 + x.durationMinutes * 60000;   // an after-midnight shift belongs to the evening before
    for (const t of offs) {
      if (t.kind === "VACATION") back(pid, iv, "error", `They are on vacation on ${label}.`, "shift-on-off");
      const span = t.continuous && t.startMinute != null && t.endMinute != null
        ? [t.startDate.getTime() + t.startMinute * 60000, t.endDate.getTime() + t.endMinute * 60000] : [t.startDate.getTime(), t.endDate.getTime() + 86400000];
      if (t0 < span[1] && span[0] < t1) back(pid, iv, "error", `${x.name} on ${label} overlaps their required time off.`, "shift-on-off");
    }
  }
  const reason = str(fd, "reason").slice(0, 500) || null;
  await db.$transaction([...on.map((id) => [id, true] as const), ...off.map((id) => [id, false] as const)].map(([shiftId, works]) =>
    db.shiftOnOff.upsert({ where: { participantId_date_shiftId: { participantId: pid, date: day!, shiftId } },
      create: { programId: s.programId, participantId: pid, intervalId: iv, date: day!, shiftId, works, reason, createdById: s.userId },
      update: { works, reason, intervalId: iv } })));
  const words = [on.length ? `must work ${byId.get(on[0])!.name}` : "", off.length ? `cannot work ${off.map((id) => byId.get(id)!.name).join(", ")}` : ""].filter(Boolean).join("; ");
  done(pid, iv, `Saved for ${label}: ${words}.`, "shift-on-off");
}

export async function deleteShiftOnOff(pid: string, iv: string, id: string) {
  await scope(pid, iv);
  await db.shiftOnOff.deleteMany({ where: { id, participantId: pid } });
  done(pid, iv, "Removed.", "shift-on-off");
}

export async function deleteTimeOff(pid: string, iv: string, id: string) {
  await scope(pid, iv);
  await db.timeOff.deleteMany({ where: { id, participantId: pid, kind: "REQUIRED_OFF" } });
  done(pid, iv, "Required time off removed.", "time-off");
}

/** "No nights" and the administrator's notes, both on the assignment. */
export async function savePreferences(pid: string, iv: string, fd: FormData) {
  const { a } = await scope(pid, iv);
  if (!a) back(pid, iv, "error", "Assign this person to the interval first.");
  await db.assignment.update({ where: { id: a!.id }, data: { noNights: fd.get("noNights") === "on", notes: str(fd, "notes").slice(0, 4000) || null } });
  done(pid, iv, "Saved.", "preferences");
}

/** A personal academic day: like the program's academic days, but only for this person. */
export async function addPersonalAcademic(pid: string, iv: string, fd: FormData) {
  const { s, interval } = await scope(pid, iv);
  const name = str(fd, "name"), weekday = Number(str(fd, "dayOfWeek")), start = minutes(str(fd, "startTime"));
  const hours = Number(str(fd, "hours"));
  if (!name) back(pid, iv, "error", "Give the academic day a name.", "academic");
  if (!(weekday >= 0 && weekday <= 6) || start == null) back(pid, iv, "error", "Choose the weekday and start time.", "academic");
  if (!(hours > 0 && hours <= 24)) back(pid, iv, "error", "Enter how long it lasts, in hours (up to 24).", "academic");
  const from = date(str(fd, "from")) ?? interval.startDate, until = date(str(fd, "until")) ?? interval.endDate;
  if (until < from) back(pid, iv, "error", "The last date is before the first.", "academic");
  const skip = str(fd, "skip").split(/[\s,;]+/).filter(Boolean);
  const skipDates = skip.map(date);
  if (skipDates.some((d) => !d)) back(pid, iv, "error", "Dates it does not happen must be written as YYYY-MM-DD, separated by commas.", "academic");
  await db.academicDay.create({ data: {
    programId: s.programId, participantId: pid, name: name.slice(0, 120), dayOfWeek: weekday, startMinute: start!, durationMinutes: Math.round(hours * 60),
    startDate: from, endDate: until, overlapPolicy: fd.get("blocks") === "on" ? "BLOCKED" : "EXCUSED",
    occurrences: { create: [...new Set(skip)].map((d) => ({ date: parseYmd(d), cancelled: true })) },
  } });
  done(pid, iv, "Personal academic day added.", "academic");
}

export async function deletePersonalAcademic(pid: string, iv: string, id: string) {
  const { s } = await scope(pid, iv);
  await db.academicDay.deleteMany({ where: { id, participantId: pid, programId: s.programId } });
  done(pid, iv, "Personal academic day removed.", "academic");
}
