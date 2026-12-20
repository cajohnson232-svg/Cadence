"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { endSession, requireAdmin, requireSession, revealOnce } from "@/lib/auth";
import { ENTITIES } from "@/lib/entities";
import { giveParticipantSignIn, welcomeWords } from "@/lib/onboarding";
import { groupPeople, notify, sendSoon } from "@/lib/notify";
import { friendlyDbError, ownedBy, ownerOf, parseForm, toData, type Field, type FormState, type Row } from "@/lib/crud";
import { dow, DOW, fmtRange, parseYmd, toMinutes, ymd } from "@/lib/util";
import { BUDGETS, cancelRun, startRun, stopRunEarly, type Budget } from "@/lib/engine";
import { otherGroupShifts, sameOtherGroups } from "@/lib/cross-group";
import { publish, publishChecks, unpublish } from "@/lib/schedules";
import { instOf } from "@/lib/scope";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const model = (name: string) => (db as any)[name];
const isFk = (e: unknown) => (e as { code?: string })?.code === "P2003" || /foreign key|violates RESTRICT/i.test(String((e as Error)?.message));
const back = (path: string, kind: "notice" | "error", text: string): never => redirect(`${path}?${kind}=${encodeURIComponent(text)}`);
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const num = (fd: FormData, k: string) => (str(fd, k) === "" ? null : Number(str(fd, k)));
const mins = (fd: FormData, k: string) => (str(fd, k) ? toMinutes(str(fd, k)) : null);
const hours = (fd: FormData, k: string) => (str(fd, k) === "" ? null : Math.round(Number(str(fd, k)) * 60));

// ───────────────────────────── sign out (signing in is in account-actions.ts) ─────────────────────────────
export async function signOut() {
  await endSession();
  redirect("/login");
}

// ───────────────────────────── generic create / update / delete ─────────────────────────────
export async function saveEntity(slug: string, id: string | null, _prev: FormState, fd: FormData): Promise<FormState> {
  const s = await requireAdmin();
  const e = ENTITIES[slug];
  if (!e) return { message: "Unknown screen" };
  const ctx = { programId: s.programId, userId: s.userId };
  const { values, errors, raw } = parseForm(e.fields, fd);
  if (!Object.keys(errors).length) Object.assign(errors, await offeredChoices(e.fields, values, ctx, id ? await model(e.model).findFirst({ where: { id, ...ownedBy(e, s.programId) }, include: joinsOf(e.fields) }) : null));
  if (!Object.keys(errors).length) {
    await e.prepare?.(values, ctx, id);
    Object.assign(errors, (await e.validate?.(values, ctx, id))?.errors ?? {});
  }
  if (Object.keys(errors).length) return { errors, values: raw, message: "Not saved. Please fix the highlighted fields.", at: Date.now() };
  let created: string | null = null;
  try {
    if (id) {
      if (!(await model(e.model).findFirst({ where: { id, ...ownedBy(e, s.programId) } }))) return { message: "Not found" };
      await model(e.model).update({ where: { id }, data: toData(e.fields, values, true) });
    } else {
      created = (await model(e.model).create({
        data: { ...toData(e.fields, values, false), ...e.fixed, ...ownerOf(e, s), ...(e.stamp ? { createdById: s.userId } : {}),
          // the secret in a participant's personal calendar link: 192 random bits, not a guessable id
          ...(slug === "participants" ? { calendarToken: randomBytes(24).toString("base64url") } : {}) },
      })).id;
    }
  } catch (err) {
    return { message: friendlyDbError(err), values: raw, at: Date.now() };
  }
  let said = `${e.singular.charAt(0).toUpperCase() + e.singular.slice(1)} saved.`;
  const afterWords = await e.after?.(id ?? created!, ctx).catch((err: Error) => `(${err.message})`);
  if (afterWords) said += ` ${afterWords}`;
  // a new participant gets their sign-in straight away: a temporary password, emailed or shown here once
  if (created && slug === "participants" && values.email) {
    const w = await giveParticipantSignIn(created, s);
    if (!w.ok) said += ` No sign-in was made for them: ${w.error}`;
    else {
      said += " " + welcomeWords(w.welcome);
      if (w.welcome.kind === "reveal") await revealOnce({ ...w.welcome, group: s.programName, programId: s.programId });
      if (w.welcome.kind !== "existing") await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Participant", entityId: created, action: "sign-in-made", changes: { emailed: w.welcome.kind === "emailed" } } });
    }
  }
  revalidatePath("/", "layout");
  redirect(`/${slug}?notice=${encodeURIComponent(said)}`);
}

/** Delete; if anything still references the row, archive it instead (when the table can be archived). */
export async function removeEntity(slug: string, id: string) {
  const s = await requireAdmin();
  const e = ENTITIES[slug];
  if (!(await model(e.model).findFirst({ where: { id, ...ownedBy(e, s.programId) } }))) back(`/${slug}`, "error", "Not found");
  let note = `Deleted the ${e.singular}.`;
  let kind: "notice" | "error" = "notice";
  try {
    await model(e.model).delete({ where: { id } });
  } catch (err) {
    if (isFk(err) && e.archivable) {
      await model(e.model).update({ where: { id }, data: { archivedAt: new Date(), ...(e.hasActive ? { active: false } : {}) } });
      note = `That ${e.singular} is used elsewhere, so it was archived instead of deleted.`;
    } else {
      kind = "error";
      note = friendlyDbError(err);
    }
  }
  revalidatePath("/", "layout");
  back(`/${slug}`, kind, note);
}
export async function restoreEntity(slug: string, id: string) {
  const s = await requireAdmin();
  const e = ENTITIES[slug];
  await model(e.model).updateMany({ where: { id, ...ownedBy(e, s.programId) }, data: { archivedAt: null, ...(e.hasActive ? { active: true } : {}) } });
  revalidatePath("/", "layout");
  back(`/${slug}/${id}`, "notice", "Restored.");
}

/** A list or tick-box choice must be one the form offered: a role, institution, participant or shift of this program, or
 *  one of the fixed choices. The browser cannot be trusted to send only those (a hand-made request could name another
 *  program's participant or an unknown status). A value the row already has is kept even if it is no longer offered (an
 *  archived role, say), so saving a form unchanged never fails. */
async function offeredChoices(fields: Field[], values: Record<string, unknown>, ctx: { programId: string; userId: string }, existing: Row | null) {
  const errors: Record<string, string> = {};
  for (const f of fields) {
    if ((f.type !== "select" && f.type !== "multi") || !f.options || f.virtual) continue;
    const v = values[f.name];
    if (v == null || (Array.isArray(v) && !v.length)) continue;
    const offered = new Set((typeof f.options === "function" ? await f.options(ctx) : f.options).map((o) => String(o.value)));
    const had = new Set<string>(existing == null ? [] : f.join ? (existing[f.join.relation] ?? []).map((x: Row) => String(x[f.join!.key])) : existing[f.name] == null ? [] : [String(existing[f.name])]);
    const bad = (Array.isArray(v) ? v : [v]).map(String).filter((x) => !offered.has(x) && !had.has(x));
    if (bad.length) errors[f.name] = "Choose from the list";
  }
  return errors;
}
const joinsOf = (fields: Field[]) => {
  const j = Object.fromEntries(fields.filter((f) => f.join).map((f) => [f.join!.relation, true]));
  return Object.keys(j).length ? j : undefined;
};

// ───────────────────────────── child rows on the setup screens ─────────────────────────────
export async function addArea(institutionId: string, fd: FormData) {
  const s = await requireAdmin();
  const path = `/institutions/${institutionId}`;
  if (!(await db.institution.findFirst({ where: { id: institutionId, ...instOf(s.programId) } }))) back(path, "error", "Not found");
  if (!str(fd, "name") || !str(fd, "shortCode")) back(path, "error", "An area needs a name and a short code.");
  try {
    await db.area.create({ data: { institutionId, name: str(fd, "name"), shortCode: str(fd, "shortCode") } });
  } catch (e) { back(path, "error", friendlyDbError(e)); }
  back(path, "notice", "Area added.");
}
export async function deleteArea(id: string) {
  const s = await requireAdmin();
  const a = await db.area.findFirst({ where: { id, institution: instOf(s.programId) } });
  if (!a) redirect("/institutions");
  try { await db.area.delete({ where: { id } }); } catch (e) { back(`/institutions/${a.institutionId}`, "error", friendlyDbError(e)); }
  back(`/institutions/${a.institutionId}`, "notice", "Area deleted.");
}

/** The shift x role grid, edited from either side. */
export async function saveEligibility(side: "shift" | "role", id: string, fd: FormData) {
  const s = await requireAdmin();
  const [shifts, roles] = await Promise.all([
    db.shift.findMany({ where: { programId: s.programId, archivedAt: null } }), db.role.findMany({ where: { programId: s.programId, archivedAt: null } })]);
  // only the rows the form shows (archived roles and shifts are not listed, so they keep what they had)
  const pairs = side === "shift" ? roles.map((r) => ({ shiftId: id, roleId: r.id, key: r.id })) : shifts.map((x) => ({ shiftId: x.id, roleId: id, key: x.id }));
  for (const p of pairs) {
    const eligible = fd.get(`elig_${p.key}`) === "on";
    const req = side === "shift" ? Math.max(0, num(fd, `req_${p.key}`) ?? 0) : undefined;
    await db.shiftRole.upsert({
      where: { shiftId_roleId: { shiftId: p.shiftId, roleId: p.roleId } },
      create: { shiftId: p.shiftId, roleId: p.roleId, eligible, requiredCount: eligible ? req ?? 0 : 0 },
      update: { eligible, ...(eligible ? (req === undefined ? {} : { requiredCount: req }) : { requiredCount: 0 }) },
    });
  }
  revalidatePath("/", "layout");
  back(`/${side === "shift" ? "shifts" : "roles"}/${id}`, "notice", "Eligibility saved.");
}

export async function addSpecialLine(dayId: string, fd: FormData) {
  const s = await requireAdmin();
  const path = `/special-days/${dayId}`;
  if (!(await db.specialStaffingDay.findFirst({ where: { id: dayId, programId: s.programId } }))) back(path, "error", "Not found");
  const action = str(fd, "action") as "ADD" | "CHANGE" | "REMOVE";
  const shiftId = str(fd, "shiftId") || null;
  const d = {
    name: str(fd, "name") || null, categoryId: str(fd, "categoryId") || null, startMinute: mins(fd, "start"),
    durationMinutes: hours(fd, "hours"), minParticipants: num(fd, "min"), maxParticipants: num(fd, "max"),
  };
  if (!["ADD", "CHANGE", "REMOVE"].includes(action)) back(path, "error", "Choose what to do with the shift.");
  if (shiftId && !(await db.shift.findFirst({ where: { id: shiftId, programId: s.programId } }))) back(path, "error", "Choose a shift from the list.");
  if (d.categoryId && !(await db.shiftCategory.findFirst({ where: { id: d.categoryId, programId: s.programId } }))) back(path, "error", "Choose a category from the list.");
  if (action !== "ADD" && !shiftId) back(path, "error", "Choose which normal shift to change or remove.");
  if (action === "ADD" && !shiftId && !(d.name && d.categoryId && d.startMinute != null && d.durationMinutes))
    back(path, "error", "A brand-new shift needs a name, category, start time and length (or pick a normal shift to copy).");
  if (d.minParticipants != null && d.maxParticipants != null && d.maxParticipants < d.minParticipants) back(path, "error", "Max headcount must be at least the minimum.");
  try {
    await db.specialStaffingShift.create({ data: { specialStaffingDayId: dayId, action, shiftId, ...(action === "REMOVE" ? {} : d) } });
  } catch (e) { back(path, "error", friendlyDbError(e)); }
  back(path, "notice", "Line added.");
}
export async function deleteSpecialLine(id: string) {
  const s = await requireAdmin();
  const l = await db.specialStaffingShift.findFirst({ where: { id, day: { programId: s.programId } } });
  if (!l) redirect("/special-days");
  try { await db.specialStaffingShift.delete({ where: { id } }); } catch (e) { back(`/special-days/${l.specialStaffingDayId}`, "error", friendlyDbError(e)); }
  back(`/special-days/${l.specialStaffingDayId}`, "notice", "Line removed.");
}

export async function addOccurrence(academicDayId: string, fd: FormData) {
  const s = await requireAdmin();
  const path = `/academic-days/${academicDayId}`;
  const a = await db.academicDay.findFirst({ where: { id: academicDayId, programId: s.programId } });
  if (!a) redirect("/academic-days");
  if (!str(fd, "date")) back(path, "error", "Pick the date.");
  const date = parseYmd(str(fd, "date"));
  if (dow(date) !== a.dayOfWeek) back(path, "error", `That date is a ${DOW[dow(date)]}; this series runs on ${DOW[a.dayOfWeek]}s.`);
  try {
    await db.academicDayOccurrence.create({
      data: { academicDayId, date, cancelled: fd.get("cancelled") === "on", startMinute: mins(fd, "start"), durationMinutes: hours(fd, "hours"),
        overlapPolicy: (str(fd, "policy") || null) as "BLOCKED" | "EXCUSED" | null },
    });
  } catch (e) { back(path, "error", friendlyDbError(e)); }
  back(path, "notice", fd.get("cancelled") === "on" ? `Saved: no session on ${DOW[dow(date)]} ${str(fd, "date")}.` : "Change saved for that week.");
}
export async function addException(academicDayId: string, fd: FormData) {
  const s = await requireAdmin();
  const path = `/academic-days/${academicDayId}`;
  if (!(await db.academicDay.findFirst({ where: { id: academicDayId, programId: s.programId } }))) redirect("/academic-days");
  if (!str(fd, "participantId") || !(await db.participant.findFirst({ where: { id: str(fd, "participantId"), programId: s.programId } }))) back(path, "error", "Choose a participant.");
  if (!["EXCUSED", "REQUIRED"].includes(str(fd, "type"))) back(path, "error", "Choose whether they are excused or required.");
  const a = str(fd, "startDate") ? parseYmd(str(fd, "startDate")) : null;
  const b = str(fd, "endDate") ? parseYmd(str(fd, "endDate")) : a;
  if (a && b && b < a) back(path, "error", "The last date must be on or after the first.");
  await db.academicDayException.create({
    data: { academicDayId, participantId: str(fd, "participantId"), type: str(fd, "type") as "EXCUSED" | "REQUIRED", startDate: a, endDate: b, reason: str(fd, "reason") || null },
  });
  back(path, "notice", "Exception added.");
}
export async function deleteAcademicChild(kind: "occurrence" | "exception", id: string) {
  const s = await requireAdmin();
  const row: Row = kind === "occurrence"
    ? await db.academicDayOccurrence.findFirst({ where: { id, academicDay: { programId: s.programId } } })
    : await db.academicDayException.findFirst({ where: { id, academicDay: { programId: s.programId } } });
  if (!row) redirect("/academic-days");
  if (kind === "occurrence") await db.academicDayOccurrence.delete({ where: { id } });
  else await db.academicDayException.delete({ where: { id } });
  back(`/academic-days/${row.academicDayId}`, "notice", "Removed.");
}

// ───────────────────────────── requests, intervals, settings ─────────────────────────────
export async function setRequestStatus(id: string, status: "APPROVED" | "DENIED" | "PENDING", returnTo: string) {
  const s = await requireAdmin();
  const before = await db.timeOff.findFirst({ where: { id, programId: s.programId } });
  await db.timeOff.updateMany({ where: { id, programId: s.programId }, data: { status } });
  if (before && before.status !== status && status !== "PENDING") {
    const who = await db.membership.findUnique({ where: { participantId: before.participantId } });
    const when = fmtRange(before.startDate, before.endDate);
    if (who && who.userId !== s.userId) {
      await notify([{ userId: who.userId, programId: s.programId, kind: "request-decided", title: `Your request off for ${when} was ${status === "APPROVED" ? "approved" : "denied"}`,
        body: `${s.userName} ${status === "APPROVED" ? "approved" : "denied"} your request off for ${when}.`, link: "/me" }]);
      sendSoon();
    }
  }
  revalidatePath("/", "layout");
  redirect(/^\/(?!\/)/.test(returnTo) ? returnTo : "/requests");      // only ever back to a page of this app
}

/** Lock or unlock an interval's inputs. Publishing is done from a schedule (publishSchedule), never on its own. */
export async function setIntervalStatus(id: string, status: "DRAFT" | "LOCKED") {
  const s = await requireAdmin();
  const done = await db.interval.updateMany({
    where: { id, programId: s.programId, status: { not: "PUBLISHED" } },
    data: { status, lockedAt: status === "DRAFT" ? null : new Date(), publishedAt: null },
  });
  revalidatePath("/", "layout");
  if (!done.count) back(`/intervals/${id}`, "error", "This interval is published. Unpublish its schedule first.");
  back(`/intervals/${id}`, "notice", status === "LOCKED" ? "Inputs are locked." : "Inputs are unlocked.");
}
export async function setRequestsOpen(id: string, open: boolean) {
  const s = await requireAdmin();
  await db.interval.updateMany({ where: { id, programId: s.programId }, data: { requestsOpen: open } });
  revalidatePath("/", "layout");
  back(`/intervals/${id}`, "notice", open ? "Requests are open for this interval." : "Requests are closed for this interval.");
}

/** Archive an interval (16 Dec 2026): it leaves the admin's Intervals list and the interval pickers, and nothing else
 *  changes: its published schedule stays on the calendar, people's pages, calendar feeds, swaps and history. */
export async function setIntervalArchived(id: string, archived: boolean) {
  const s = await requireAdmin();
  const iv = await db.interval.findFirst({ where: { id, programId: s.programId } });
  if (!iv) back("/intervals", "error", "That interval does not exist.");
  await db.interval.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Interval", entityId: id, action: archived ? "archive" : "restore" } });
  revalidatePath("/", "layout");
  if (archived) back("/intervals", "notice", `${iv!.name} is archived. Its schedule stays on the calendar. Show archived intervals to open it again.`);
  back(`/intervals/${id}`, "notice", `${iv!.name} is back on the Intervals list.`);
}

export async function saveSettings(fd: FormData) {
  const s = await requireAdmin();
  if (!str(fd, "name")) back("/settings", "error", "Enter a name.");
  await db.program.update({
    where: { id: s.programId },
    data: { name: str(fd, "name"), timezone: str(fd, "timezone"),
      requestsRequireApproval: fd.get("requestsRequireApproval") === "on" },
  });
  revalidatePath("/", "layout");
  back("/settings", "notice", "Settings saved.");
}

// ───────────────────────────── the resident's own requests ─────────────────────────────
const canSubmit = (iv: { requestsOpen: boolean; status: string; requestDeadline: Date | null }) =>
  iv.requestsOpen && iv.status === "DRAFT" && (!iv.requestDeadline || new Date() <= iv.requestDeadline);

/** A new secret for your calendar-feed link; the old link stops working at once. */
export async function resetCalendarLink() {
  const s = await requireSession();
  if (!s.participantId) redirect("/me");
  await db.participant.update({ where: { id: s.participantId }, data: { calendarToken: randomBytes(24).toString("base64url") } });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Participant", entityId: s.participantId, action: "reset-calendar-link" } });
  revalidatePath("/me");
  redirect("/me?notice=" + encodeURIComponent("Your calendar link is new. Subscribe again with the link below; the old one no longer works."));
}

export async function submitMyRequest(fd: FormData) {
  const s = await requireSession();
  if (!s.participantId) back("/me", "error", "This sign-in is not linked to a participant.");
  if (!str(fd, "startDate")) back("/me", "error", "Pick the day you are asking for.");
  const start = parseYmd(str(fd, "startDate")), end = str(fd, "endDate") ? parseYmd(str(fd, "endDate")) : start;
  if (end < start) back("/me", "error", "The last day must be on or after the first.");
  // stored by date (14 Dec 2026): every day asked for must fall in an interval of theirs that is taking requests
  const assignments = await db.assignment.findMany({ where: { participantId: s.participantId! } });
  const ivs = (await db.interval.findMany({ where: { programId: s.programId, startDate: { lte: end }, endDate: { gte: start } }, orderBy: { startDate: "asc" } }))
    .filter((i) => assignments.some((a) => a.startDate <= i.endDate && i.startDate <= a.endDate));
  for (let d = start; d <= end; d = new Date(d.getTime() + 86400000)) {
    const iv = ivs.find((i) => i.startDate <= d && d <= i.endDate);
    if (!iv) back("/me", "error", `${ymd(d)} is not in an interval you are assigned to.`);
    if (!canSubmit(iv!)) back("/me", "error", `${iv!.name} is not accepting requests${iv!.requestDeadline && new Date() > iv!.requestDeadline ? " (the deadline has passed)" : ""}.`);
  }
  const priority = str(fd, "priority") as "HIGH" | "MEDIUM" | "LOW";
  if (!["HIGH", "MEDIUM", "LOW"].includes(priority)) back("/me", "error", "Choose a priority.");
  const mine = await db.timeOff.findMany({ where: { participantId: s.participantId!, status: { not: "DENIED" } } });
  if (mine.some((t) => t.startDate <= end && start <= t.endDate)) back("/me", "error", "You already have time off or a request covering some of those days.");
  const program = await db.program.findUniqueOrThrow({ where: { id: s.programId } });
  const pending = program.requestsRequireApproval;
  await db.timeOff.create({
    data: { programId: s.programId, participantId: s.participantId!, kind: "REQUEST_OFF", startDate: start, endDate: end, priority,
      reason: str(fd, "reason") || null, status: pending ? "PENDING" : "APPROVED", createdById: s.userId },
  });
  revalidatePath("/", "layout");
  back("/me", "notice", pending ? "Request submitted. It counts once it has been approved." : "Request submitted.");
}
export async function withdrawMyRequest(id: string) {
  const s = await requireSession();
  const t = await db.timeOff.findFirst({ where: { id, participantId: s.participantId ?? "-", kind: "REQUEST_OFF" } });
  if (!t) back("/me", "error", "Not found.");
  // locked once any interval covering those days is past draft
  const locked = await db.interval.findFirst({ where: { programId: s.programId, status: { not: "DRAFT" }, startDate: { lte: t!.endDate }, endDate: { gte: t!.startDate } } });
  if (locked) back("/me", "error", `${locked.name} is locked; ask your group administrator.`);
  await db.timeOff.delete({ where: { id } });
  revalidatePath("/", "layout");
  back("/me", "notice", "Request withdrawn.");
}

// ───────────────────────────── schedules: generate, review, publish ─────────────────────────────
const go = (path: string, params: Record<string, string>): never => redirect(`${path}?${new URLSearchParams(params)}`);
const audit = (s: { programId: string; userId: string }, entityId: string, action: string, changes?: object) =>
  db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Schedule", entityId, action, changes } });
const mySchedule = (sid: string, programId: string) =>
  db.schedule.findFirst({ where: { id: sid, interval: { programId } }, include: { interval: true } });

export async function generateSchedule(intervalId: string, fd: FormData) {
  const s = await requireAdmin();
  const hub = `/intervals/${intervalId}`;
  if (!(await db.interval.findFirst({ where: { id: intervalId, programId: s.programId } }))) back("/intervals", "error", "That interval does not exist.");
  const key = str(fd, "budget");
  // someone here also works in another group that has published these dates: the administrator must say whether to account for it
  const o = await otherGroupShifts(intervalId);
  const choice = str(fd, "others");
  if (o.external.length && choice !== "include" && choice !== "ignore")
    return go(hub, { tab: "schedule", error: "Some people in this interval already have shifts in another group. Choose whether to account for them, then generate." });
  const others = o.external.length ? choice === "include" : undefined;
  const r = await startRun(intervalId, s.userId, (key in BUDGETS ? key : "standard") as Budget, undefined, undefined, others);
  revalidatePath("/", "layout");
  if (!r.ok) return go(hub, { tab: "schedule", error: r.error });
  await audit(s, r.scheduleId, "generate", { budget: key || "standard", ...(others !== undefined ? { otherGroups: others ? "accounted for" : "ignored" } : {}) });
  go(hub, { tab: "schedule" });
}

/** Stop a run early: it keeps the best schedule found so far and saves it as a draft, as a finished run does. */
export async function stopScheduleEarly(sid: string) {
  const s = await requireAdmin();
  const sch = await mySchedule(sid, s.programId);
  if (!sch) return back("/intervals", "error", "That schedule does not exist.");
  const ok = await stopRunEarly(sid);
  if (ok) await audit(s, sid, "stop early");
  revalidatePath("/", "layout");
  go(`/intervals/${sch.intervalId}`, { tab: "schedule", ...(ok ? { notice: "Stopping early: the engine is finishing with the best schedule it has found so far. It opens when saved (usually within a minute)." } : { error: "That run is not running any more." }) });
}

export async function cancelSchedule(sid: string) {
  const s = await requireAdmin();
  const sch = await mySchedule(sid, s.programId);
  if (!sch) return back("/intervals", "error", "That schedule does not exist.");
  const stopped = await cancelRun(sid);
  if (stopped) await audit(s, sid, "cancel");
  revalidatePath("/", "layout");
  go(`/intervals/${sch.intervalId}`, { tab: "schedule", ...(stopped ? { notice: "The run was cancelled. Nothing was saved." } : { error: "That run had already finished." }) });
}

export async function publishSchedule(sid: string, fd: FormData) {
  const s = await requireAdmin();
  const sch = await mySchedule(sid, s.programId);
  if (!sch) return back("/intervals", "error", "That schedule does not exist.");
  const here = `/intervals/${sch.intervalId}/schedules/${sid}`;
  const anyway = fd.get("anyway") === "on";
  const r = await publish(sid, s.programId, fd.get("confirm") === "on" || anyway, anyway, s.userId);
  if (!r.ok) return back(here, "error", r.error);
  await audit(s, sid, "publish", { openShifts: r.open, inputsChanged: r.stale });
  await notify((await groupPeople(s.programId)).filter((m) => m.userId !== s.userId).map((m) => ({
    userId: m.userId, programId: s.programId, kind: "schedule-published", title: `The ${r.intervalName} schedule is published`,
    body: m.participantId ? `Your shifts for ${r.intervalName} are ready. Your calendar link already has them.` : `${s.userName} published the ${r.intervalName} schedule.`,
    link: m.participantId ? "/me" : here })));
  sendSoon();
  revalidatePath("/", "layout");
  back(here, "notice", `${r.intervalName} is published${r.broken ? `, with ${r.broken} hard rule${r.broken === 1 ? "" : "s"} broken` : ""}. Participants can now see their shifts, and calendar links are updated.`);
}

export async function unpublishSchedule(intervalId: string, returnTo: string) {
  const s = await requireAdmin();
  if (!(await db.interval.findFirst({ where: { id: intervalId, programId: s.programId } }))) return back("/intervals", "error", "That interval does not exist.");
  const was = await unpublish(intervalId, s.programId);
  if (was) await audit(s, was, "unpublish");
  revalidatePath("/", "layout");
  back(returnTo.startsWith(`/intervals/${intervalId}`) ? returnTo : `/intervals/${intervalId}`, "notice", "Unpublished. Participants no longer see this schedule; it is kept as a draft.");
}

export async function discardSchedule(sid: string) {
  const s = await requireAdmin();
  const sch = await mySchedule(sid, s.programId);
  if (!sch) return back("/intervals", "error", "That schedule does not exist.");
  const hub = `/intervals/${sch.intervalId}`;
  if (sch.status === "PUBLISHED") return go(hub, { tab: "schedule", error: "A published schedule cannot be discarded. Unpublish it first." });
  await cancelRun(sid);
  await db.schedule.delete({ where: { id: sid } });
  await audit(s, sid, "discard", { label: sch.label });
  revalidatePath("/", "layout");
  go(hub, { tab: "schedule", notice: `${sch.label ?? "Schedule"} was discarded.` });
}

/** Optimize: a new engine run that starts from this schedule. Saved as a new draft; this one is untouched. */
export async function optimizeSchedule(sid: string, fd: FormData) {
  const s = await requireAdmin();
  const c = await publishChecks(sid, s.programId);
  if (!c) return back("/intervals", "error", "That schedule does not exist.");
  const here = `/intervals/${c.sch.intervalId}/schedules/${sid}`;
  if (c.sch.runStatus !== "DONE" || c.violations.length) return back(here, "error", "Only a finished schedule that breaks no hard rule can be optimized.");
  if (c.stale) return back(here, "error", "The inputs have changed since this schedule was made. Generate a new schedule instead.");
  const key = str(fd, "budget");
  const r = await startRun(c.sch.intervalId, s.userId, (key in BUDGETS ? key : "standard") as Budget, { scheduleId: sid, label: (c.sch.label ?? "the schedule").replace(/ \(optimized from .*\)$/, "") },
    undefined, sameOtherGroups(c.sch.inputSnapshot));
  revalidatePath("/", "layout");
  if (!r.ok) return back(here, "error", r.error);
  await audit(s, r.scheduleId, "optimize", { from: sid, budget: key || "standard" });
  go(`/intervals/${c.sch.intervalId}`, { tab: "schedule" });
}
