// Load a filled-in onboarding workbook into a group (21 Dec 2026): the workbook a new program fills in
// (Cadence_Program_Onboarding.xlsx) becomes its institutions, shift types, roles, shifts, who works which shift,
// intervals, participants, their roles in each interval, periodic availability, time off and rules, in one go.
//
// Two steps, as with Import people: read (nothing saved; shows what would be made and what could not be read), then load.
// Loading only adds and updates: nothing already in the group is removed, except standard rules marked "Remove".
// Things are matched by name (institutions by short code, participants by email), so loading the same workbook twice
// changes nothing the second time. Rules written in plain words are saved as drafts to review: none is enforced
// until an administrator publishes it.
import type { Cell } from "./prior-import";
import { TEMPLATES, SYSTEM_RULES } from "./rule-templates";

// ───────────────────────────── what a workbook holds ─────────────────────────────
export type Problem = { sheet: string; row?: number; text: string };
export type PInstitution = { row: number; name: string; shortCode: string; timezone: string; address: string | null; areas: string[] };
export type PCategory = { row: number; name: string; sortOrder: number; isNight: boolean; balanceGroup: string | null; color: string | null };
export type PRole = { row: number; name: string; level: number; unit: "SHIFTS" | "HOURS"; min: number; max: number; sites: { name: string; share: number | null }[]; rules: string | null };
export type PShift = { row: number; name: string; institution: string; area: string | null; category: string; startMinute: number; durationMinutes: number;
  days: number[]; belongsToPreviousDay: boolean; countsTowardTotal: boolean; anyInstitution: boolean; isBackup: boolean; min: number; max: number };
export type PGrid = { shift: string; institution: string; role: string; eligible: boolean; requiredCount: number };
export type PPerson = { row: number; firstName: string; lastName: string; email: string; phone: string | null; graduationYear: number | null; role: string | null; periodic: boolean };
export type PInterval = { row: number; name: string; start: string; end: string; requestsOpen: boolean; deadline: string | null };
export type PAssignment = { row: number; person: string; interval: string; role: string; sites: { name: string; share: number | null }[] };
export type PAvail = { row: number; person: string; kind: "RANGE" | "RECURRING"; start: string | null; end: string | null; weekdays: number[]; nth: number | null; min: number; max: number; note: string | null };
export type PTimeOff = { row: number; person: string; start: string; end: string; kind: "VACATION" | "REQUEST_OFF" | "REQUIRED_OFF"; reason: string | null };
export type PStandard = { row: number; template: string; label: string; action: "KEEP" | "CHANGE" | "REMOVE"; value: number | null; level: "HARD" | "SOFT" | null; priority: number | null };
export type PWords = { row: number; sheet: string; appliesTo: "PROGRAM" | "INSTITUTION" | "ROLE" | "PARTICIPANT"; who: string | null; level: "HARD" | "SOFT"; priority: number | null; text: string };
export type Plan = {
  program: { timezone: string | null; requestsRequireApproval: boolean | null };
  institutions: PInstitution[]; categories: PCategory[]; roles: PRole[]; shifts: PShift[]; grid: PGrid[] | null;
  people: PPerson[]; intervals: PInterval[]; assignments: PAssignment[]; availability: PAvail[]; timeOff: PTimeOff[];
  standard: PStandard[]; words: PWords[];
  problems: Problem[];
};

// ───────────────────────────── reading cells ─────────────────────────────
export const TZ = ["America/New_York", "America/Chicago", "America/Denver", "America/Phoenix", "America/Los_Angeles", "America/Anchorage", "Pacific/Honolulu", "America/Puerto_Rico"];
export const norm = (v: Cell | undefined) => String(v ?? "").replace(/\s*\*\s*$/, "").replace(/\s+/g, " ").trim().toLowerCase();
export const str = (v: Cell | undefined): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v ?? "")).trim();
export const opt = (v: Cell | undefined) => str(v) || null;
export const yes = (v: Cell | undefined, dflt: boolean) => { const t = str(v).toLowerCase(); return t ? /^(y|yes|true|1|x)$/.test(t) : dflt; };
export const num = (v: Cell | undefined): number | null => { if (typeof v === "number") return v; const m = /-?\d+(\.\d+)?/.exec(str(v)); return m ? Number(m[0]) : null; };
export function dateOf(v: Cell | undefined): string | null {
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "number" && v > 20000 && v < 80000) return new Date(Date.UTC(1899, 11, 30) + v * 86400000).toISOString().slice(0, 10);  // an Excel date number
  const t = str(v);
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})/.exec(t);
  if (m) return `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/.exec(t);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  return null;
}
/** Minutes after midnight: a time cell (a Date or a day fraction), or "6:00 AM", "18:30", "1800". */
export function timeOf(v: Cell | undefined): number | null {
  if (v instanceof Date) return v.getUTCHours() * 60 + v.getUTCMinutes();
  if (typeof v === "number") return v >= 0 && v < 1 ? Math.round(v * 1440) % 1440 : v >= 0 && v <= 2400 && v % 100 < 60 ? Math.floor(v / 100) * 60 + (v % 100) : null;
  const t = str(v).toLowerCase().replace(/\s+/g, "");
  const m = /^(\d{1,2})(?::?(\d{2}))?(am|pm|a|p)?$/.exec(t);
  if (!m) return null;
  let h = Number(m[1]); const min = Number(m[2] ?? 0);
  if (m[3]?.startsWith("p") && h < 12) h += 12;
  if (m[3]?.startsWith("a") && h === 12) h = 0;
  return h < 24 && min < 60 ? h * 60 + min : null;
}
/** "LBJ 50%, MHH 50%" or "Memorial Hermann Hospital" or "" → [{ name, share }]. */
export function sitesOf(v: Cell | undefined) {
  const t = str(v);
  if (!t || /^(any|all|none|-)$/i.test(t)) return [];
  return t.split(/[,;/]+/).map((x) => x.trim()).filter(Boolean).map((x) => {
    const m = /^(.*?)\s*(\d{1,3})\s*%$/.exec(x);
    return m ? { name: m[1].trim(), share: Number(m[2]) } : { name: x, share: null };
  });
}
const DAYNAMES = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
function weekdaysOf(t: string): number[] {
  const lower = t.toLowerCase();
  if (/every\s*day|daily/.test(lower)) return [0, 1, 2, 3, 4, 5, 6];
  if (/weekday/.test(lower)) return [0, 1, 2, 3, 4];
  if (/weekend/.test(lower)) return [5, 6];
  return DAYNAMES.map((d, i) => (new RegExp(`\\b${d}`).test(lower) ? i : -1)).filter((i) => i >= 0);
}

export type Sheet = { name: string; rows: Cell[][] };
/** The table under a header row whose first heading is `first`: { row number, cell by heading } for each filled row. */
export function table(sheet: Sheet | undefined, first: string, from = 0, keepGoing = false): { rows: { n: number; get: (h: string) => Cell | undefined; cells: Cell[] }[]; heads: string[]; headRow: number } | null {
  if (!sheet) return null;
  const at = sheet.rows.findIndex((r, i) => i >= from && norm(r?.[0]) === first);
  if (at < 0) return null;
  const heads = (sheet.rows[at] ?? []).map(norm);
  const col = (h: string) => heads.findIndex((x) => x === h || x.startsWith(h));
  const out = [];
  for (let i = at + 1; i < sheet.rows.length; i++) {
    const r = sheet.rows[i] ?? [];
    if (!str(r[0]) && !r.slice(1, keepGoing ? undefined : 6).some((c) => str(c))) { if (!keepGoing && (out.length || i > at + 3)) break; continue; }   // the end of the table
    out.push({ n: i + 1, cells: r, get: (h: string) => { const c = col(h); return c >= 0 ? r[c] : undefined; } });
  }
  return { rows: out, heads, headRow: at };
}

const LABEL_TO_TEMPLATE = new Map(TEMPLATES.map((t) => [t.label.toLowerCase(), t.key]));

// ───────────────────────────── reading the workbook ─────────────────────────────
export function emptyPlan(problems: Problem[] = []): Plan {
  return { program: { timezone: null, requestsRequireApproval: null }, institutions: [], categories: [], roles: [], shifts: [], grid: null,
    people: [], intervals: [], assignments: [], availability: [], timeOff: [], standard: [], words: [], problems };
}

export function readOnboarding(grids: Sheet[]): Plan {
  const by = (n: string) => grids.find((g) => g.name.trim().toLowerCase() === n.toLowerCase());
  const problems: Problem[] = [];
  const bad = (sheet: string, row: number | undefined, text: string) => problems.push({ sheet, row, text });
  const plan: Plan = { program: { timezone: null, requestsRequireApproval: null }, institutions: [], categories: [], roles: [], shifts: [], grid: null,
    people: [], intervals: [], assignments: [], availability: [], timeOff: [], standard: [], words: [], problems };

  // Program: question in column A, answer in column B
  const prog = by("Program");
  for (const r of prog?.rows ?? []) {
    const q = norm(r?.[0]);
    if (q.startsWith("time zone") && str(r?.[1])) {
      const tz = TZ.find((z) => z.toLowerCase() === str(r[1]).toLowerCase());
      if (tz) plan.program.timezone = tz; else bad("Program", undefined, `Time zone "${str(r[1])}" is not one Cadence knows; the group's time zone is left as it is.`);
    }
    if (q.startsWith("requests off need") && str(r?.[1])) plan.program.requestsRequireApproval = yes(r[1], true);
  }

  // Institutions
  for (const r of table(by("Institutions"), "institution name")?.rows ?? []) {
    const name = str(r.get("institution name")), code = str(r.get("short code")).toUpperCase(), tz = str(r.get("time zone"));
    if (!name || !code) { bad("Institutions", r.n, "An institution needs a name and a short code."); continue; }
    const zone = TZ.find((z) => z.toLowerCase() === tz.toLowerCase()) ?? plan.program.timezone ?? "America/Chicago";
    if (tz && !TZ.some((z) => z.toLowerCase() === tz.toLowerCase())) bad("Institutions", r.n, `${name}: time zone "${tz}" is not one Cadence knows; ${zone} is used.`);
    plan.institutions.push({ row: r.n, name, shortCode: code.slice(0, 12), timezone: zone, address: opt(r.get("address")),
      areas: str(r.get("areas")).split(/[,;]+/).map((a) => a.trim()).filter(Boolean) });
  }

  // Shift categories
  for (const r of table(by("Shift Categories"), "category name")?.rows ?? []) {
    const name = str(r.get("category name")), pos = num(r.get("position in the rotation"));
    if (!name || pos == null || pos < 0) { bad("Shift Categories", r.n, "A shift type needs a name and a position in the rotation (0 or more)."); continue; }
    const color = opt(r.get("colour"));
    plan.categories.push({ row: r.n, name, sortOrder: Math.round(pos), isNight: yes(r.get("counts as a night shift"), false), balanceGroup: opt(r.get("balance group")),
      color: color && /^#[0-9a-f]{6}$/i.test(color) ? color.toLowerCase() : null });
  }

  // Roles (the Periodic Participant row is made by Cadence itself)
  for (const r of table(by("Roles"), "role name")?.rows ?? []) {
    const name = str(r.get("role name"));
    if (!name || /^periodic participant$/i.test(name)) continue;
    const level = num(r.get("level / order")), unitText = str(r.get("counted in")).toLowerCase();
    const min = num(r.get("minimum per interval")), max = num(r.get("maximum per interval"));
    if (level == null || min == null || max == null) { bad("Roles", r.n, `${name}: a role needs a level and a minimum and maximum per interval.`); continue; }
    if (min > max) { bad("Roles", r.n, `${name}: the minimum (${min}) is more than the maximum (${max}).`); continue; }
    plan.roles.push({ row: r.n, name, level: Math.round(level), unit: unitText.startsWith("h") ? "HOURS" : "SHIFTS", min: Math.round(min), max: Math.round(max),
      sites: sitesOf(r.get("institution(s)")), rules: opt(r.get("rules for this role")) });
    const words = opt(r.get("rules for this role"));
    if (words) plan.words.push({ row: r.n, sheet: "Roles", appliesTo: "ROLE", who: name, level: /\bsoft\b|prefer/i.test(words) ? "SOFT" : "HARD", priority: null, text: words });
  }

  // Shifts
  const DAYCOLS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  for (const r of table(by("Shifts"), "shift name")?.rows ?? []) {
    const name = str(r.get("shift name")), inst = str(r.get("institution")), cat = str(r.get("category"));
    const start = timeOf(r.get("start time")), len = num(r.get("length (hours)"));
    if (!name || !inst || !cat || start == null || len == null) { bad("Shifts", r.n, `${name || "A shift"}: it needs an institution, a category, a start time and a length.`); continue; }
    if (len < 0.25 || len > 24) { bad("Shifts", r.n, `${name}: a length of ${len} hours is not between 0.25 and 24.`); continue; }
    const days = DAYCOLS.map((d, i) => (str(r.get(d)).toUpperCase() === "N" ? -1 : i)).filter((i) => i >= 0);
    const lo = num(r.get("minimum people")) ?? 1, hi = num(r.get("maximum people")) ?? lo;
    plan.shifts.push({ row: r.n, name, institution: inst, area: opt(r.get("area")), category: cat, startMinute: start, durationMinutes: Math.round(len * 60), days,
      belongsToPreviousDay: yes(r.get("starts after midnight"), false), countsTowardTotal: yes(r.get("counts toward"), true),
      anyInstitution: yes(r.get("open to anyone"), false), isBackup: yes(r.get("backup"), false), min: Math.max(0, Math.round(lo)), max: Math.max(Math.round(lo), Math.round(hi)) });
  }

  // Who works which shift: shifts down, roles across (from row 6); blank = can work, N = cannot, a number = at least that many
  const grid = by("Who Works Which Shift");
  const g = table(grid, "shift (from the shifts tab)", 0, true);
  if (g) {
    // the names on this tab are formulas copying the Roles and Shifts tabs; a file whose formulas were never worked out
    // (saved by a program that does not calculate) has them blank, so they are taken from those tabs by position
    const rolesSheet = by("Roles"), rolesHead = rolesSheet ? rolesSheet.rows.findIndex((r) => norm(r?.[0]) === "role name") : -1;
    const roleAt = (k: number) => (rolesHead >= 0 ? str((rolesSheet!.rows[rolesHead + 1 + k] ?? [])[0]) : "");
    const shiftsSheet = by("Shifts");
    const roleCols = (grid!.rows[g.headRow] ?? []).map((v, i) => ({ i, name: str(v) || (i >= 2 ? roleAt(i - 2) : "") })).slice(2)
      .filter((c) => c.name && !/^periodic participant$/i.test(c.name));
    const cells: PGrid[] = [];
    for (const r of g.rows) {
      const same = shiftsSheet?.rows[r.n - 1] ?? [];
      const shift = str(r.cells[0]) || str(same[0]), inst = str(r.cells[1]) || str(same[1]);
      if (!shift) continue;
      for (const c of roleCols) {
        const v = r.cells[c.i], t = str(v).toUpperCase();
        if (!t) continue;
        if (t === "N") cells.push({ shift, institution: inst, role: c.name, eligible: false, requiredCount: 0 });
        else if (num(v) != null && num(v)! >= 0) cells.push({ shift, institution: inst, role: c.name, eligible: true, requiredCount: Math.round(num(v)!) });
        else bad("Who Works Which Shift", r.n, `${shift} / ${c.name}: "${str(v)}" is not blank, N or a number.`);
      }
    }
    plan.grid = cells;
  }

  // Intervals
  for (const r of table(by("Intervals"), "interval name")?.rows ?? []) {
    const name = str(r.get("interval name")), a = dateOf(r.get("start date")), b = dateOf(r.get("end date"));
    if (!name || !a || !b) { bad("Intervals", r.n, `${name || "An interval"}: it needs a start and an end date.`); continue; }
    if (a > b) { bad("Intervals", r.n, `${name}: it ends before it starts.`); continue; }
    plan.intervals.push({ row: r.n, name, start: a, end: b, requestsOpen: yes(r.get("accepting requests off"), true), deadline: dateOf(r.get("request deadline")) });
  }

  // Participants
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  for (const r of table(by("Participants"), "first name")?.rows ?? []) {
    const first = str(r.get("first name")), last = str(r.get("last name")), email = str(r.get("email")).toLowerCase();
    if (!first || !last || !EMAIL.test(email)) { bad("Participants", r.n, `${[first, last].filter(Boolean).join(" ") || "A person"}: a first name, a last name and an email are needed.`); continue; }
    const grad = num(r.get("graduation year"));
    plan.people.push({ row: r.n, firstName: first, lastName: last, email, phone: opt(r.get("phone")), graduationYear: grad && grad >= 1990 && grad <= 2100 ? Math.round(grad) : null,
      role: opt(r.get("role in the first interval")), periodic: yes(r.get("periodic participant"), false) });
  }

  // Interval assignments
  for (const r of table(by("Interval Assignments"), "person")?.rows ?? []) {
    const person = str(r.get("person")), interval = str(r.get("interval")), role = str(r.get("role in that interval"));
    if (!person || !interval || !role) { bad("Interval Assignments", r.n, "Each line needs a person, an interval and a role."); continue; }
    plan.assignments.push({ row: r.n, person, interval, role, sites: sitesOf(r.get("institution(s)")) });
  }

  // Periodic availability
  for (const r of table(by("Periodic Availability"), "person")?.rows ?? []) {
    const person = str(r.get("person")), kind = str(r.get("dates or recurring")).toLowerCase().startsWith("r") ? "RECURRING" : "RANGE";
    const a = dateOf(r.get("first day")), b = dateOf(r.get("last day")) ?? a, on = str(r.get("recurring on"));
    const min = num(r.get("minimum shifts")) ?? 0, max = num(r.get("maximum shifts")) ?? min;
    if (!person) continue;
    if (kind === "RANGE" && !a) { bad("Periodic Availability", r.n, `${person}: a date range needs its first day.`); continue; }
    const weekdays = kind === "RECURRING" ? weekdaysOf(on) : [];
    if (kind === "RECURRING" && !weekdays.length) { bad("Periodic Availability", r.n, `${person}: "${on}" does not name any days of the week.`); continue; }
    const nthM = /\b(1st|2nd|3rd|4th|5th|first|second|third|fourth|last)\b/i.exec(on);
    const nth = nthM ? ({ "1st": 1, first: 1, "2nd": 2, second: 2, "3rd": 3, third: 3, "4th": 4, fourth: 4, "5th": 5, last: -1 } as Record<string, number>)[nthM[1].toLowerCase()] : null;
    plan.availability.push({ row: r.n, person, kind, start: a, end: b, weekdays, nth, min: Math.round(min), max: Math.max(Math.round(min), Math.round(max)), note: opt(r.get("notes")) });
  }

  // Time off
  for (const r of table(by("Time Off"), "person")?.rows ?? []) {
    const person = str(r.get("person")), a = dateOf(r.get("from")), b = dateOf(r.get("to")) ?? a, type = str(r.get("type")).toLowerCase();
    if (!person || !a) { bad("Time Off", r.n, "Each line needs a person and a first day."); continue; }
    plan.timeOff.push({ row: r.n, person, start: a, end: b!, kind: type.startsWith("vac") ? "VACATION" : type.startsWith("request") ? "REQUEST_OFF" : "REQUIRED_OFF",
      reason: [str(r.get("type")), opt(r.get("notes"))].filter(Boolean).join(": ") || null });
  }

  // Rules: part 1, the standard rules (by their label); part 2, rules in plain words
  const rules = by("Rules");
  for (const r of table(rules, "standard rule")?.rows ?? []) {
    const label = str(r.get("standard rule")), action = str(r.get("keep / change / remove")).toUpperCase();
    const template = LABEL_TO_TEMPLATE.get(label.toLowerCase());
    if (!template) { if (label) bad("Rules", r.n, `"${label}" is not a standard rule Cadence knows; it is left out.`); continue; }
    const lvl = str(r.get("hard or soft (if changing)")).toUpperCase();
    plan.standard.push({ row: r.n, template, label, action: action.startsWith("R") ? "REMOVE" : action.startsWith("C") ? "CHANGE" : "KEEP",
      value: num(r.get("your setting")), level: lvl.startsWith("H") ? "HARD" : lvl.startsWith("S") ? "SOFT" : null, priority: num(r.get("priority 1-9")) });
  }
  const part2 = rules ? table(rules, "applies to") : null;
  for (const r of part2?.rows ?? []) {
    const text = str(r.get("the rule, in plain words"));
    if (!text) continue;
    const to = str(r.get("applies to")).toLowerCase();
    const p = num(r.get("priority 1-9"));
    plan.words.push({ row: r.n, sheet: "Rules", appliesTo: to.startsWith("inst") ? "INSTITUTION" : to.startsWith("role") ? "ROLE" : to.startsWith("person") ? "PARTICIPANT" : "PROGRAM",
      who: opt(r.get("which one")), level: str(r.get("hard or soft")).toUpperCase().startsWith("S") ? "SOFT" : "HARD", priority: p && p >= 1 && p <= 9 ? Math.round(p) : null, text });
  }

  if (!plan.institutions.length && !plan.shifts.length && !plan.people.length && !plan.roles.length)
    bad("Workbook", undefined, "Nothing was found to load. Use the Cadence onboarding workbook, and fill in the light-yellow cells under each tab's dark header row.");
  return plan;
}

/** The standard rule a workbook line changes, with the new number put in the template's first number setting. */
export function standardParams(template: string, value: number | null): Record<string, unknown> {
  const base = { ...(SYSTEM_RULES.find((r) => r.template === template)?.params ?? {}) } as Record<string, unknown>;
  if (value == null) return base;
  const t = TEMPLATES.find((x) => x.key === template);
  const props = (t?.params as { properties?: Record<string, { type?: string }> })?.properties ?? {};
  const key = Object.keys(base).find((k) => typeof base[k] === "number") ?? Object.keys(props).find((k) => props[k]?.type === "integer" || props[k]?.type === "number");
  if (key) base[key] = value;
  return base;
}

/** A one-line count of what a plan holds. */
export function planSummary(p: Plan) {
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  return [n(p.institutions.length, "institution"), n(p.categories.length, "shift type"), n(p.roles.length, "role"), n(p.shifts.length, "shift"),
    p.grid ? n(p.grid.length, "who-works setting") : null, n(p.intervals.length, "interval"), n(p.people.length, "participant"),
    n(p.assignments.length, "interval assignment"), n(p.availability.length, "periodic availability line"), n(p.timeOff.length, "time-off line"),
    n(p.standard.length, "standard rule"), `${p.words.length} rule${p.words.length === 1 ? "" : "s"} in plain words`].filter(Boolean).join(", ");
}
