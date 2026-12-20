"use server";

// The schedule editor's server side: check a hand-edited schedule after every move, explain a broken rule, and save the
// edited schedule as a new draft (the one it came from is never changed).
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireAdmin } from "@/lib/auth";
import { checkRows, editInputs, editorRows, editorSlotsFor, forgetEditInputs, sanitize, toShiftData, type CheckResult, type EditRow } from "@/lib/schedule-edit";
import { recordChanges, type Change } from "@/lib/shift-history";
import { notify, sendSoon, type Note } from "@/lib/notify";
import { explainMove } from "@/lib/schedule-ai";
import { readUpload } from "@/lib/schedule-upload";
import { addDays, fmtShort } from "@/lib/util";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

async function load(sid: string) {
  const s = await requireAdmin();
  const sch = await db.schedule.findFirst({ where: { id: sid, interval: { programId: s.programId } }, include: { interval: true } });
  if (!sch || sch.runStatus !== "DONE" || !sch.inputSnapshot) return { s, sch: null };
  return { s, sch };
}

export async function checkEdit(sid: string, rows: EditRow[]): Promise<CheckResult | { error: string }> {
  const { s, sch } = await load(sid);
  if (!sch) return { error: "That schedule cannot be edited." };
  const { rows: original } = await editorRows(sid);
  const people = new Set((await db.participant.findMany({ where: { programId: s.programId }, select: { id: true } })).map((p) => p.id));
  const clean = sanitize(original, rows, people);
  if (typeof clean === "string") return { error: clean };
  try {
    const { config } = await editInputs(sch, original);
    const r = await checkRows(config, clean);
    return { violations: r.violations, backup: r.backup, over: r.over, short: r.short, open: r.open, unmatched: r.unmatched, goals: r.goals };
  } catch (e) {
    return { error: `The rule check could not run: ${(e as Error).message}` };
  }
}

/** A short explanation from the AI of why a move breaks a rule, with a way out. null when no AI key is set. */
export async function explainEdit(sid: string, move: string, issues: { who: string; text: string; rule: string; asks: string }[]): Promise<{ text: string; by: string } | null> {
  const { sch } = await load(sid);
  if (!sch || !issues.length) return null;
  return explainMove(move.slice(0, 500), issues.slice(0, 8));
}

/** The places an edit may use: the schedule's own and those of the inputs it is checked with. */
async function placesFor(sch: Loaded, original: EditRow[]) {
  const { config } = await editInputs(sch, original);
  const rep = await checkRows(config, original, true).catch(() => null);
  return { config, slots: await editorSlotsFor(sch, original, rep) };
}

export async function saveEdit(sid: string, rows: EditRow[], changes: string[]): Promise<{ id: string; url: string } | { error: string }> {
  const { s, sch } = await load(sid);
  if (!sch) return { error: "That schedule cannot be edited." };
  const { rows: original, start } = await editorRows(sid);
  const people = new Set((await db.participant.findMany({ where: { programId: s.programId }, select: { id: true } })).map((p) => p.id));
  const { config, slots } = await placesFor(sch, original);
  const clean = sanitize(original, rows, people, slots);
  if (typeof clean === "string") return { error: clean };
  let checked;
  try { checked = await checkRows(config, clean, true); } catch (e) { return { error: `The rule check could not run: ${(e as Error).message}` }; }
  const { id, label } = await newDraft(s, sch, start, clean, checked.report, "edited", { changes: changes.slice(0, 200) });
  return { id, url: `/intervals/${sch.intervalId}/schedules/${id}?notice=${encodeURIComponent(`Saved as ${label}, a new draft. ${sch.label ?? "The original"} is unchanged.`)}` };
}

/** Save a hand edit to the PUBLISHED schedule itself (14 Dec 2026): each changed shift is updated in place, everyone
 *  whose shifts change is told, and every change goes into the shift history. Breaking a hard rule needs `anyway`. */
export async function saveLiveEdit(sid: string, rows: EditRow[], changes: string[], anyway = false): Promise<{ url: string } | { error: string } | { confirm: string[] }> {
  const { s, sch } = await load(sid);
  if (!sch) return { error: "That schedule cannot be edited." };
  if (sch.status !== "PUBLISHED") return { error: "That schedule is not published any more. Edit it as a draft instead." };
  const { rows: original, start } = await editorRows(sid);
  const people = new Set((await db.participant.findMany({ where: { programId: s.programId }, select: { id: true } })).map((p) => p.id));
  const { config, slots } = await placesFor(sch, original);
  const clean = sanitize(original, rows, people, slots);
  if (typeof clean === "string") return { error: clean };
  let checked;
  try { checked = await checkRows(config, clean, true); } catch (e) { return { error: `The rule check could not run: ${(e as Error).message}` }; }
  const before = await checkRows(config, original).catch(() => null);
  const was = new Set((before?.violations ?? []).map((v) => v.text));
  const fresh = checked.violations.filter((v) => !was.has(v.text)).map((v) => v.text);
  if (fresh.length && !anyway) return { confirm: fresh };

  const at = (m: number) => new Date(start.getTime() + m * 60000);
  const placeKey = (r: EditRow) => [r.backup, r.shiftId ?? "", r.specialStaffingShiftId ?? "", r.name, r.day, r.start, r.end, r.categoryId, r.institutionId].join("|");
  const orig = new Map(original.map((r) => [r.key, r]));
  const kept = new Set<string>();
  const updates: { id: string; from: string | null; to: string | null; place: EditRow; moved: boolean }[] = [];
  const creates: EditRow[] = [];
  for (const r of clean) {
    const o = orig.get(r.key);
    if (!o) { creates.push(r); continue; }
    kept.add(r.key);
    if (o.participantId !== r.participantId || placeKey(o) !== placeKey(r)) updates.push({ id: r.key, from: o.participantId, to: r.participantId, place: r, moved: placeKey(o) !== placeKey(r) });
  }
  const removed = original.filter((r) => !kept.has(r.key));
  if (!updates.length && !creates.length && !removed.length) return { error: "Nothing changed." };

  const touched = new Set<string>();
  try {
    await db.$transaction(async (tx) => {
      // the same lock as swaps: a swap and an edit of one schedule never run at once
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"cadence-swap:" + sid}))`;
      const now = await tx.scheduledShift.findMany({ where: { scheduleId: sid } });
      const cur = new Map(now.map((r) => [r.id, r]));
      // nobody else changed these shifts since the editor opened
      for (const o of original) if (cur.get(o.key)?.participantId !== o.participantId || !cur.has(o.key))
        throw new Error("Someone else changed this schedule while you were editing (a swap, say). Open the editor again to see it as it is now.");
      const log: Change[] = [];
      for (const u of updates) {
        const p = u.place;
        // (19 Dec 2026) a posted shift that changes hands or moves is no longer posted
        const data = { participantId: u.to, ...(u.to !== u.from || u.moved ? { postedAt: null, postedNote: null } : {}), ...(u.moved ? { shiftId: p.shiftId, specialStaffingShiftId: p.specialStaffingShiftId, name: p.name, dutyDate: addDays(start, p.day), startsAt: at(p.start), endsAt: at(p.end), categoryId: p.categoryId, institutionId: p.institutionId } : {}) };
        const row = await tx.scheduledShift.update({ where: { id: u.id }, data });
        if (u.moved) {
          const o = cur.get(u.id)!;
          log.push({ row: { ...o, id: o.id }, from: o.participantId, to: null, how: "edited" });
          log.push({ row, from: null, to: u.to, how: "edited" });
        } else log.push({ row, from: u.from, to: u.to, how: "edited" });
        [u.from, u.to].forEach((x) => x && touched.add(x));
      }
      for (const r of creates) {
        const [d] = toShiftData(sid, start, [r]);
        const row = await tx.scheduledShift.create({ data: d });
        log.push({ row, from: null, to: r.participantId, how: "place added" });
        if (r.participantId) touched.add(r.participantId);
      }
      for (const r of removed) {
        const o = cur.get(r.key)!;
        await tx.scheduledShift.delete({ where: { id: r.key } });
        log.push({ row: o, from: o.participantId, to: null, how: "place removed" });
        if (o.participantId) touched.add(o.participantId);
      }
      await recordChanges(tx, s.programId, sid, s.userId, log, new Date());
      const old = (sch.report ?? {}) as Any;
      const report = { ...(checked.report ?? old), live_edits: [...(old.live_edits ?? []), { at: new Date().toISOString(), by: s.userId, changes: changes.slice(0, 200), ...(fresh.length ? { approvedBreaking: fresh } : {}) }] };
      delete (report as Any).slots;
      const ok = await tx.schedule.updateMany({ where: { id: sid, status: "PUBLISHED" }, data: { report } });
      if (ok.count !== 1) throw new Error("That schedule was unpublished a moment ago.");
      await tx.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Schedule", entityId: sid, action: "edit-published", changes: { changes: changes.length, people: touched.size, breaksHardRules: fresh.length } } });
      // everyone whose shifts changed hears about it
      const ms = await tx.membership.findMany({ where: { participantId: { in: [...touched] } }, select: { userId: true, participantId: true } });
      const notes: Note[] = ms.filter((m) => m.userId !== s.userId).map((m) => ({ userId: m.userId, programId: s.programId, kind: "shifts-changed",
        title: `Your ${sch.interval.name} shifts changed`, body: `${s.userName} changed the published ${sch.interval.name} schedule. Your page and calendar link show it now.`, link: "/me" }));
      await notify(notes, tx);
    }, { maxWait: 30_000, timeout: 120_000 });
  } catch (e) {
    return { error: (e as Error).message };
  }
  forgetEditInputs(sid);
  sendSoon();
  revalidatePath("/", "layout");
  return { url: `/intervals/${sch.intervalId}/schedules/${sid}?notice=${encodeURIComponent(`Saved to the published schedule: ${changes.length} change${changes.length === 1 ? "" : "s"}. ${touched.size} ${touched.size === 1 ? "person was" : "people were"} told.`)}` };
}

type Loaded = NonNullable<Awaited<ReturnType<typeof load>>["sch"]>;
/** Store rows as a new draft schedule made from `sch` ("Run 2 (edited)", "Run 2 (uploaded)"); the original is not touched. */
async function newDraft(s: { programId: string; userId: string }, sch: Loaded, start: Date, rows: EditRow[], report: Any, how: "edited" | "uploaded", extra: Record<string, unknown>) {
  const base = (sch.label ?? "Schedule").replace(/ \((edited|uploaded|optimized|AI fix)[^)]*\)$/, "");
  const taken = new Set((await db.schedule.findMany({ where: { intervalId: sch.intervalId }, select: { label: true } })).map((x) => x.label));
  let label = `${base} (${how})`;
  for (let i = 2; taken.has(label); i++) label = `${base} (${how} ${i})`;
  const created = await db.$transaction(async (tx) => {
    const n = await tx.schedule.create({ data: {
      intervalId: sch.intervalId, source: "MANUAL", status: "DRAFT", runStatus: "DONE", label, createdById: s.userId,
      inputSnapshot: sch.inputSnapshot as object, inputHash: sch.inputHash, report: { ...(report ?? {}), edited_from: sch.id, ...extra },
      startedAt: new Date(), finishedAt: new Date(),
    } });
    await tx.scheduledShift.createMany({ data: toShiftData(n.id, start, rows) });
    await tx.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Schedule", entityId: n.id, action: how === "edited" ? "edit" : "upload", changes: { from: sch.id, changes: Array.isArray(extra.changes) ? extra.changes.length : 0, ...(extra.uploaded_file ? { file: extra.uploaded_file } : {}) } } });
    return n;
  });
  revalidatePath("/", "layout");
  return { id: created.id, label };
}

/** An edited copy of this schedule, uploaded as an Excel or CSV file: read, checked with the engine's independent checker,
 *  and saved as a new draft to review and publish. Refused (nothing saved) when the file cannot be matched to this
 *  interval's shifts or puts more people on a shift than it can take. */
export async function uploadSchedule(sid: string, fd: FormData) {
  const { s, sch } = await load(sid);
  if (!sch) redirect("/intervals");
  const here = `/intervals/${sch.intervalId}/schedules/${sid}`;
  const fail = (text: string): never => redirect(`${here}?error=${encodeURIComponent(text)}#upload`);
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) fail("Choose a file to upload.");
  const f = file as File;
  if (/\.xls$/i.test(f.name)) fail("That is an old-style .xls file. Open it in Excel and use Save As → Excel Workbook (.xlsx), then upload that.");
  if (!/\.(xlsx|xlsm|csv)$/i.test(f.name)) fail("Upload an Excel workbook (.xlsx) or a .csv file.");
  if (f.size > 5 * 1024 * 1024) fail("That file is over 5 MB.");
  const up = await readUpload(Buffer.from(await f.arrayBuffer()), f.name, sid, s.programId);
  if ("error" in up) fail(up.error);
  const u = up as Exclude<typeof up, { error: string }>;
  let checked;
  try { checked = await checkRows(sch.inputSnapshot, u.rows, true); } catch (e) { fail(`The rule check could not run: ${(e as Error).message}`); }
  const c = checked!;
  const day = (d: number) => fmtShort(addDays(sch.interval.startDate, d));
  const people = new Map((await db.participant.findMany({ where: { programId: s.programId }, select: { id: true, firstName: true, lastName: true } })).map((p) => [p.id, `${p.lastName}, ${p.firstName}`]));
  const bad = [
    ...((c as Any).unmatched_entries ?? []).map((e: Any) => `${people.get(e.resident) ?? "?"} on ${e.name} ${day(e.day)}: ${e.why === "not in this interval" ? "not in this interval" : "that shift does not run that day"}`),
    ...c.over.map((o: Any) => {
      const on = u.rows.filter((r) => !r.backup && r.participantId && r.day === o.day && r.name === o.name && r.start === o.start).map((r) => people.get(r.participantId!) ?? "?");
      return `${o.name} on ${day(o.day)} has ${o.assigned} people (${on.join(" and ")}) but takes ${o.max === 1 ? "only 1" : `at most ${o.max}`}`;
    }),
    ...c.backup.filter((b) => /people, only \d+ needed/.test(b.text)).map((b) => `${b.text} (backup)`),
  ];
  if (bad.length) fail(`Nothing was saved. ${bad.length === 1 ? "This needs" : "These need"} fixing in the file first (change it in Excel and upload again): ${bad.slice(0, 8).join("; ")}${bad.length > 8 ? `; and ${bad.length - 8} more` : ""}.`);
  if ((c as Any).duplicates?.length) fail(`Nothing was saved. ${[...new Set<string>((c as Any).duplicates)].map((p) => people.get(p)).join("; ")} ${(c as Any).duplicates.length === 1 ? "is" : "are"} on the same shift twice in the file.`);
  const made = await newDraft(s, sch, sch.interval.startDate, u.rows, c.report, "uploaded", { changes: u.changes.slice(0, 300), uploaded_file: f.name.slice(0, 200), upload_notes: u.notes });
  const broken = (c.report?.validator?.hard_violations ?? []).length || c.violations.length + c.backup.length;   // backup rules count too
  redirect(`/intervals/${sch.intervalId}/schedules/${made.id}?notice=${encodeURIComponent(
    `Saved ${f.name} as ${made.label}, a new draft (${u.changes.length} change${u.changes.length === 1 ? "" : "s"} from ${sch.label ?? "the original"}, which is unchanged). ` +
    (broken ? `It breaks ${broken} hard rule${broken === 1 ? "" : "s"}, listed below. Publishing shows them first, with Publish anyway.` : "No hard rule is broken; review it and publish."))}`);
}

/** The same, from the interval's Schedule tab: the schedule it was downloaded from is the one chosen, or the one named in
 *  the file's title (Cadence's Excel download puts it there), or else the one the file differs from least. */
export async function uploadScheduleFor(intervalId: string, fd: FormData) {
  const s = await requireAdmin();
  const done = await db.schedule.findMany({ where: { intervalId, interval: { programId: s.programId }, runStatus: "DONE" }, orderBy: { createdAt: "desc" } });
  if (!done.length) redirect(`/intervals/${intervalId}?tab=schedule&error=${encodeURIComponent("Generate a schedule first: an uploaded schedule is checked against the inputs of the schedule it was downloaded from.")}`);
  let sid = String(fd.get("base") ?? "");
  if (!done.some((x) => x.id === sid)) {
    sid = "";
    const file = fd.get("file");
    if (file instanceof File && /\.xlsx?m?$/i.test(file.name)) {
      try {
        const { readGrids } = await import("@/lib/prior-import");
        const grids = await readGrids(Buffer.from(await file.arrayBuffer()), file.name);
        const title = grids.flatMap((g) => g.rows.slice(0, 2).flatMap((r) => (r ?? []).map((c) => String(c ?? "")))).join(" ");
        const named = done.filter((x) => x.label && title.includes(` · ${x.label} · `)).sort((a, b) => (b.label ?? "").length - (a.label ?? "").length)[0];
        if (named) sid = named.id;
      } catch { /* not readable: uploadSchedule says so */ }
    }
    if (!sid && file instanceof File) {                 // the schedule the file differs from least (a CSV has no title)
      const buf = Buffer.from(await file.arrayBuffer());
      let best = Infinity;
      for (const x of done.slice(0, 10)) {
        const u = await readUpload(buf, file.name, x.id, s.programId).catch(() => ({ error: "" }));
        const score = "error" in u ? (/is the same as/.test(u.error) ? 0 : Infinity) : u.changes.length;
        if (score < best) { best = score; sid = x.id; }
      }
    }
    sid ||= (done.find((x) => x.status === "PUBLISHED") ?? done[0]).id;
  }
  return uploadSchedule(sid, fd);
}
