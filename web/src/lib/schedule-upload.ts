// Reading a schedule back in from a spreadsheet: a run downloaded with "Download Excel" (or CSV), edited in Excel, and
// uploaded to be published. The file is compared with the schedule it was downloaded from (the base): every shift of the
// base keeps its place, day and times; the file only decides who is on it. A person the file puts on a shift the base did
// not have that day gets a place built from the base's own rows for that shift (or the shift's definition), and the
// engine's checker then decides whether that place exists. Backup (on call) days are read the same way: a "BU" cell on
// "By person", a backup line on "By shift", a backup row of the CSV; they are checked against the backup rules too.
import { db } from "./db";
import { addDays, dayDiff, fmtShort } from "./util";
import { ANY_BACKUP, readGrids, readSheet, squash, type Found, type ShiftDef } from "./prior-import";
import { editorRows, type EditRow } from "./schedule-edit";
import { instOf } from "@/lib/scope";

/** Sheets of Cadence's own workbook that are views, not something to read a schedule from. */
const VIEW_SHEETS = /^(calendar|goals)/i;

export type Upload = {
  rows: EditRow[]; changes: string[]; notes: string[]; sheet: string; layout: string;
};

type Base = Awaited<ReturnType<typeof editorRows>>;
const typeOf = (r: { shiftId: string | null; specialStaffingShiftId: string | null; name: string; backup?: boolean }) =>
  (r.backup ? "bu:" : "") + (r.shiftId ?? (r.specialStaffingShiftId ? `ss:${r.specialStaffingShiftId}` : `name:${r.name}`));

export async function readUpload(buf: Buffer, filename: string, sid: string, programId: string): Promise<Upload | { error: string }> {
  const sch = await db.schedule.findUniqueOrThrow({ where: { id: sid }, include: { interval: true } });
  const iv = sch.interval, n = dayDiff(iv.startDate, iv.endDate) + 1;
  const base: Base = await editorRows(sid);
  const clinical = base.rows.filter((r) => !r.backup);
  const [people, insts, programShifts] = await Promise.all([
    db.participant.findMany({ where: { programId }, select: { id: true, firstName: true, lastName: true, email: true } }),
    db.institution.findMany({ where: { ...instOf(programId) }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
    db.shift.findMany({ where: { programId, archivedAt: null }, include: { institution: true } }),
  ]);
  const inst = new Map(insts.map((i) => [i.id, i]));
  const inInterval = new Set<string>(((sch.inputSnapshot as { residents?: { id: string }[] })?.residents ?? []).map((r) => r.id));
  const who = new Map(people.map((p) => [p.id, `${p.lastName}, ${p.firstName}`]));

  // The kinds of shift a cell can name: every shift in the base, then the program's other shifts (not used in this run).
  type Kind = { def: ShiftDef; proto: EditRow | null; offset: number; length: number; categoryId: string; institutionId: string; shiftId: string | null };
  const kinds = new Map<string, Kind>();
  const tally = new Map<string, Map<string, number>>();           // kind -> "offset|length" -> how often (the usual time)
  for (const r of base.rows) {
    const k = typeOf(r), i = inst.get(r.institutionId)!;
    if (!kinds.has(k)) kinds.set(k, { def: { id: k, name: r.name, institution: { name: i.name, shortCode: i.shortCode } }, proto: r, offset: 0, length: 0, categoryId: r.categoryId, institutionId: r.institutionId, shiftId: r.shiftId });
    const t = tally.get(k) ?? new Map(); tally.set(k, t);
    const key = `${r.start - r.day * 1440}|${r.end - r.start}`;
    t.set(key, (t.get(key) ?? 0) + 1);
  }
  for (const [k, t] of tally) {
    const [o, l] = [...t.entries()].sort((a, b) => b[1] - a[1])[0][0].split("|").map(Number);
    Object.assign(kinds.get(k)!, { offset: o, length: l });
  }
  for (const s of programShifts) if (!kinds.has((s.isBackup ? "bu:" : "") + s.id)) {
    kinds.set((s.isBackup ? "bu:" : "") + s.id, { def: { id: s.id, name: s.name, institution: { name: s.institution.name, shortCode: s.institution.shortCode } }, proto: null,
      offset: s.startMinute + (s.countsAsPreviousDay ? 1440 : 0), length: s.durationMinutes, categoryId: s.categoryId, institutionId: s.institutionId, shiftId: s.id });
  }
  // backup lines, read on their own: their names (as the downloads show them) -> kind
  const backupLines = new Map<string, string>();
  for (const [k, kd] of kinds) if (k.startsWith("bu:")) backupLines.set(squash(kd.def.name), k);

  // Read every sheet; keep those that read as a schedule of this interval.
  let grids;
  try { grids = await readGrids(buf, filename); } catch { return { error: "That file could not be read as a spreadsheet. Open it in Excel, save it as .xlsx (or .csv), and try again." }; }
  const window = { from: iv.startDate, to: addDays(iv.startDate, n - 1) };
  const defs = [...kinds].filter(([k]) => !k.startsWith("bu:")).map(([, k]) => k.def);
  const read = grids.filter((g) => !VIEW_SHEETS.test(g.name)).map((g) => readSheet(g, people, defs, window, iv.startDate, backupLines))
    .filter((r) => r.found.length > 0);
  const assigned = clinical.filter((r) => r.participantId).length;
  if (!read.length) return { error: `No shifts dated ${fmtShort(window.from)} to ${fmtShort(window.to)} for people in this program were found in ${filename}.` };

  // Day of each entry: the duty date for a grid (how Cadence's sheets show a night that starts after midnight), the date
  // the shift starts for a list (how the CSV download, and most hand-made lists, give it).
  const dayOf = (layout: string, f: Found) => {
    const d = dayDiff(iv.startDate, f.date), k = kinds.get(f.shiftId)!;
    return layout === "one shift per row" ? d - Math.floor(k.offset / 1440) : d;
  };
  // A "BU" cell when the program has more than one backup line (say one on Mon/Wed, another the other days): the line
  // that runs that day in the base schedule, or else the one whose days include that weekday.
  const backupKinds = [...kinds].filter(([k]) => k.startsWith("bu:"));
  const backupOn = (day: number) => {
    const inBase = [...new Set(base.rows.filter((r) => r.backup && r.day === day).map((r) => typeOf(r)))];
    if (inBase.length === 1) return inBase[0];
    const dow = (addDays(iv.startDate, day).getUTCDay() + 6) % 7;            // the shift's days: 0 = Mon ... 6 = Sun
    const running = backupKinds.filter(([k]) => programShifts.find((s) => "bu:" + s.id === k)?.daysOfWeek.includes(dow)).map(([k]) => k);
    return running.length === 1 ? running[0] : null;
  };
  const unresolved = new Set<string>();
  type Want = Map<string, string[]>;                             // "day|kind" -> people, in the order read
  const wanted = (layout: string, found: Found[]): Want => {
    const w: Want = new Map();
    for (const f0 of found) {
      let f = f0;
      if (f.shiftId === ANY_BACKUP) {
        const k = backupOn(dayDiff(iv.startDate, f.date));
        if (!k) { unresolved.add(fmtShort(f.date)); continue; }
        f = { ...f, shiftId: k };
      }
      const day = dayOf(layout, f);
      if (day < 0 || day >= n) continue;
      const k = `${day}|${f.shiftId}`, list = w.get(k) ?? [];
      if (!list.includes(f.participantId)) list.push(f.participantId);
      w.set(k, list);
      if (f.more) for (const r of clinical) if (r.participantId === f.participantId && r.day === day && typeOf(r) !== f.shiftId) {
        const k2 = `${day}|${typeOf(r)}`, l2 = w.get(k2) ?? [];    // "+": the person's other shift that day, kept as it was
        if (!l2.includes(f.participantId)) l2.push(f.participantId);
        w.set(k2, l2);
      }
    }
    return w;
  };
  const baseWant: Want = new Map();
  for (const r of base.rows) if (r.participantId) {
    const k = `${r.day}|${typeOf(r)}`;
    baseWant.set(k, [...(baseWant.get(k) ?? []), r.participantId]);
  }
  const same = (a: Want, b: Want) => {
    const keys = new Set([...a.keys(), ...b.keys()]);
    for (const k of keys) {
      const x = [...(a.get(k) ?? [])].sort().join(), y = [...(b.get(k) ?? [])].sort().join();
      if (x !== y) return false;
    }
    return true;
  };
  // a sheet that reads as a whole schedule: at least half as many shifts as the base has people on
  const full = read.filter((r) => r.found.length * 2 >= assigned);
  if (!full.length) {
    const best = read.sort((a, b) => b.found.length - a.found.length)[0];
    return { error: `${filename} looks like part of a schedule: the most found on one sheet ("${best.sheet}") was ${best.found.length} shift${best.found.length === 1 ? "" : "s"}, and ${sch.label ?? "this schedule"} has ${assigned}. Upload the whole schedule.${best.problems.length ? ` Could not read: ${best.problems.slice(0, 6).join("; ")}.` : ""}` };
  }
  const versions = full.map((r) => ({ r, w: wanted(r.layout, r.found) }));
  const changed = versions.filter((v) => !same(v.w, baseWant));
  const notes: string[] = [];
  let pick = versions[0];
  if (changed.length) {
    pick = changed[0];
    const other = changed.find((v) => !same(v.w, pick.w));
    if (other) return { error: `The sheets "${pick.r.sheet}" and "${other.r.sheet}" were both changed, differently. Make the changes on one sheet only (or delete the other sheet) and upload again.` };
    const untouched = versions.filter((v) => same(v.w, baseWant)).map((v) => `"${v.r.sheet}"`);
    if (untouched.length) notes.push(`Read the changes from "${pick.r.sheet}"; ${untouched.join(" and ")} ${untouched.length === 1 ? "was" : "were"} left as downloaded.`);
  }
  const w = pick.w, res = pick.r;
  if (unresolved.size) return { error: `"BU" on ${[...unresolved].slice(0, 6).join(", ")}: more than one backup line runs that day, so the file must say which (use the backup line's name, or the By shift sheet).` };
  const fileHasBackup = [...w.keys()].some((k) => k.split("|")[1].startsWith("bu:"));
  const baseHasBackup = base.rows.some((r) => r.backup && r.participantId);
  if (baseHasBackup && !fileHasBackup) {          // a file without backup at all (a hand-made list, say): not "nobody on backup"
    for (const [k, v] of baseWant) if (k.split("|")[1].startsWith("bu:")) w.set(k, [...v]);
    notes.push(`The file has no backup days, so the backup days of ${sch.label ?? "the original"} were kept.`);
  }
  if (res.problems.length) notes.push(`Not read, check these by hand: ${res.problems.slice(0, 8).join("; ")}${res.problems.length > 8 ? `; and ${res.problems.length - 8} more` : ""}.`);
  const notHere = [...new Set([...w.values()].flat().filter((p) => !inInterval.has(p)))];
  if (notHere.length) return { error: `${notHere.map((p) => who.get(p)).join("; ")} ${notHere.length === 1 ? "is" : "are"} not assigned to ${iv.name}. Assign them first, or take them out of the file.` };

  // Build the rows: each place of the base keeps its day and times; the file decides who is on it.
  const rows: EditRow[] = [];
  const groups = new Map<string, EditRow[]>();
  for (const r of base.rows) { const k = `${r.day}|${typeOf(r)}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  let fresh = 0;
  for (const k of new Set([...groups.keys(), ...w.keys()])) {
    const places = (groups.get(k) ?? []).map((r) => ({ ...r }));
    const want = w.get(k) ?? [];
    const kept = new Set<string>();
    for (const p of places) {
      if (p.participantId && want.includes(p.participantId) && !kept.has(p.participantId)) kept.add(p.participantId);
      else p.participantId = null;
    }
    for (const pid of want.filter((x) => !kept.has(x))) {
      const free = places.find((p) => !p.participantId);
      if (free) { free.participantId = pid; continue; }
      const [day, kind] = [Number(k.split("|")[0]), k.slice(k.indexOf("|") + 1)];
      const kd = kinds.get(kind)!, like = places[0];
      places.push(like ? { ...like, key: `new-${fresh++}`, participantId: pid } : {
        key: `new-${fresh++}`, participantId: pid, shiftId: kd.shiftId, specialStaffingShiftId: kd.proto?.specialStaffingShiftId ?? null, name: kd.def.name,
        day, start: day * 1440 + kd.offset, end: day * 1440 + kd.offset + kd.length, categoryId: kd.categoryId, institutionId: kd.institutionId, backup: kind.startsWith("bu:"),
      });
    }
    rows.push(...places);
  }

  // What changed, person by person, in date order.
  const dateOf = (day: number) => fmtShort(addDays(iv.startDate, day));
  const mine = (list: EditRow[]) => {
    const m = new Map<string, Set<string>>();
    for (const r of list) if (r.participantId) { const s = m.get(r.participantId) ?? new Set(); s.add(`${String(r.day).padStart(3, "0")}|${r.name}${r.backup && !/backup/i.test(r.name) ? " (backup)" : ""}`); m.set(r.participantId, s); }
    return m;
  };
  const before = mine(base.rows), after = mine(rows), changes: string[] = [];
  const everyone = [...new Set([...before.keys(), ...after.keys()])].sort((a, b) => (who.get(a) ?? "").localeCompare(who.get(b) ?? ""));
  for (const p of everyone) {
    const b = before.get(p) ?? new Set(), a = after.get(p) ?? new Set();
    const fmt = (x: string) => { const [d, name] = [Number(x.slice(0, 3)), x.slice(4)]; return `${name} ${dateOf(d)}`; };
    const off = [...b].filter((x) => !a.has(x)).sort(), on = [...a].filter((x) => !b.has(x)).sort();
    if (off.length) changes.push(`${who.get(p)}: off ${off.map(fmt).join(", ")}`);
    if (on.length) changes.push(`${who.get(p)}: now on ${on.map(fmt).join(", ")}`);
  }
  if (!changes.length) return { error: `${filename} is the same as ${sch.label ?? "this schedule"}: nobody's shifts changed. To publish it as it is, publish ${sch.label ?? "it"} itself.` };
  const worked = (list: EditRow[]) => new Set(list.filter((r) => !r.backup && r.participantId).map((r) => r.participantId!));
  const nowWorking = worked(rows), missingPeople = [...worked(clinical)].filter((p) => !nowWorking.has(p));
  if (missingPeople.length) notes.push(`${missingPeople.map((p) => who.get(p)).join("; ")} ${missingPeople.length === 1 ? "has" : "have"} no shifts in the file, so their shifts are now open. If that is a mistake, discard this draft and upload again with them in it.`);
  return { rows, changes, notes, sheet: res.sheet, layout: res.layout };
}

