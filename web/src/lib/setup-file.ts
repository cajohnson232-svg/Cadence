// The Cadence Setup File (26 Dec 2026): a shorter workbook than the onboarding workbook, loaded from the Company console into
// a chosen group. Its five tabs become the same plan the onboarding workbook makes (lib/onboarding-import.ts), so it is
// loaded the same way: read first (nothing saved), then load (adds and updates, matched by name).
//
//   Institution(s)    label / answer blocks: "Institution 1", then Name:, Short Code:, Time Zone:, Address: (answers in column B)
//   Role(s)           Role Name | Level | Shifts/Hours Per Interval | Institutions | Rule(s) | Shifts Eligible | Shifts not Eligible for
//   Participant(s)    First Name | Last Name | Email | Phone | Graduation Year | Periodic Participant (Y/N)
//   Shift(s)          Shift Name | Location Short Code | Area | Category | Time (Military Range) | Length | Days (M/T/W/Th/F/Sa/Su) |
//                     Starts after midnight but belongs to day before? | Counts toward shift/hour total? | Open to everyone eligible
//                     by role, wherever they are assigned? | Minimum Participants | Maximum Participants
//   Shift Categories  Order | Name | Night (Y/N) | Balance Group
import type { Cell } from "./prior-import";
import { emptyPlan, norm, num, opt, sitesOf, str, table, timeOf, TZ, yes, type Plan, type PGrid, type Sheet } from "./onboarding-import";

const ZONES: [RegExp, string][] = [
  [/^(eastern|et|est|edt)$/, "America/New_York"], [/^(central|ct|cst|cdt)$/, "America/Chicago"], [/^(mountain|mt|mst|mdt)$/, "America/Denver"],
  [/^arizona$/, "America/Phoenix"], [/^(pacific|pt|pst|pdt)$/, "America/Los_Angeles"], [/^(alaska|akst)$/, "America/Anchorage"], [/^(hawaii|hst)$/, "Pacific/Honolulu"],
];
/** "Central", "CST", "America/Chicago", "Central Time" → an IANA zone Cadence knows, or null. */
export function zoneOf(text: string): string | null {
  const t = text.trim().toLowerCase().replace(/\s*(standard|daylight)?\s*time$/, "").trim();
  if (!t) return null;
  return TZ.find((z) => z.toLowerCase() === t) ?? ZONES.find(([re]) => re.test(t))?.[1] ?? null;
}

const DAY: Record<string, number> = { m: 0, mo: 0, mon: 0, monday: 0, t: 1, tu: 1, tue: 1, tues: 1, tuesday: 1, w: 2, we: 2, wed: 2, wednesday: 2,
  th: 3, r: 3, thu: 3, thur: 3, thurs: 3, thursday: 3, f: 4, fr: 4, fri: 4, friday: 4, sa: 5, sat: 5, saturday: 5, su: 6, sun: 6, sunday: 6 };
/** "M/T/W/Th/F", "Daily", "M-F", "Weekends", "Sa, Su" → weekday numbers (Monday 0). Blank = every day. null = not understood. */
export function daysOf(text: string): number[] | null {
  const t = text.trim().toLowerCase();
  if (!t || /^(daily|every ?day|all|7 days|everyday)$/.test(t)) return [0, 1, 2, 3, 4, 5, 6];
  if (/^week ?days?$/.test(t)) return [0, 1, 2, 3, 4];
  if (/^week ?ends?$/.test(t)) return [5, 6];
  const out = new Set<number>();
  for (const part of t.split(/[\s,/;&+]+|\band\b/).filter(Boolean)) {
    const range = /^([a-z]+)\s*[-–]\s*([a-z]+)$/.exec(part);
    if (range && range[1] in DAY && range[2] in DAY) {
      for (let d = DAY[range[1]]; ; d = (d + 1) % 7) { out.add(d); if (d === DAY[range[2]]) break; }
      continue;
    }
    if (!(part in DAY)) return null;
    out.add(DAY[part]);
  }
  return [...out].sort();
}

/** "0700-1500", "07:00 - 15:00", "7a-3p", "1900-0700" → start minute and length in minutes (crossing midnight). */
export function rangeOf(v: Cell | undefined): { start: number; length: number } | null {
  if (v instanceof Date || typeof v === "number") { const st = timeOf(v); return st == null ? null : { start: st, length: 0 }; }
  const parts = str(v).split(/\s*(?:-|–|—|to)\s*/i).filter(Boolean);
  if (!parts.length || parts.length > 2) return null;
  const st = timeOf(parts[0]);
  if (st == null) return null;
  if (parts.length === 1) return { start: st, length: 0 };
  const end = timeOf(parts[1]);
  if (end == null) return null;
  return { start: st, length: ((end - st + 1440) % 1440) || 1440 };
}

export function readSetupFile(grids: Sheet[]): Plan {
  const by = (...names: string[]) => grids.find((g) => names.some((n) => g.name.trim().toLowerCase() === n));
  const plan = emptyPlan();
  const bad = (sheet: string, row: number | undefined, text: string) => plan.problems.push({ sheet, row, text });

  // Institution(s): blocks of "Label:" in column A and the answer in column B
  const instSheet = by("institution(s)", "institutions", "institution");
  type Draft = { row: number; name: string; code: string; tz: string; address: string };
  let cur: Draft | null = null;
  const drafts: Draft[] = [];
  (instSheet?.rows ?? []).forEach((r, i) => {
    const label = norm(r?.[0]).replace(/:$/, ""), answer = str(r?.[1]);
    if (/^institution\s*\d*/.test(label) && !label.includes(":")) { cur = { row: i + 1, name: "", code: "", tz: "", address: "" }; drafts.push(cur); return; }
    if (!cur) { cur = { row: i + 1, name: "", code: "", tz: "", address: "" }; drafts.push(cur); }
    if (label === "name") cur.name = answer;
    else if (label.startsWith("short code")) cur.code = answer.toUpperCase();
    else if (label.startsWith("time zone")) cur.tz = answer;
    else if (label.startsWith("address")) cur.address = answer;
  });
  for (const d of drafts) {
    if (!d.name && !d.code) continue;                                    // an empty block
    if (!d.name || !d.code) { bad("Institution(s)", d.row, `${d.name || d.code}: an institution needs a name and a short code.`); continue; }
    const zone = zoneOf(d.tz);
    if (d.tz && !zone) bad("Institution(s)", d.row, `${d.name}: time zone "${d.tz}" is not one Cadence knows; America/Chicago is used.`);
    plan.institutions.push({ row: d.row, name: d.name, shortCode: d.code.slice(0, 12), timezone: zone ?? "America/Chicago", address: d.address || null, areas: [] });
  }

  // Shift Categories
  const cats = table(by("shift categories", "shift category"), "order");
  (cats?.rows ?? []).forEach((r, i) => {
    const name = str(r.get("name"));
    if (!name) return;
    const order = num(r.get("order"));
    plan.categories.push({ row: r.n, name, sortOrder: order != null && order >= 0 ? Math.round(order) : i, isNight: yes(r.get("night"), false), balanceGroup: opt(r.get("balance group")), color: null });
  });

  // Shift(s)
  for (const r of table(by("shift(s)", "shifts"), "shift name")?.rows ?? []) {
    const name = str(r.get("shift name")), inst = str(r.get("location")).toUpperCase(), cat = str(r.get("category"));
    if (!name) continue;
    const range = rangeOf(r.get("time")), len = num(r.get("length"));
    const minutes = len != null && len > 0 ? Math.round(len * 60) : range?.length ?? 0;
    if (!inst || !cat || !range) { bad("Shift(s)", r.n, `${name}: it needs a location short code, a category and a time such as 0700-1500.`); continue; }
    if (minutes < 15 || minutes > 1440) { bad("Shift(s)", r.n, `${name}: give its length in hours, or a time range with an end (such as 0700-1500).`); continue; }
    if (len != null && len > 0 && range.length && Math.abs(range.length - minutes) > 1)
      bad("Shift(s)", r.n, `${name}: the length (${len} h) and the time range (${str(r.get("time"))}) disagree; the length is used.`);
    const days = daysOf(str(r.get("days")));
    if (!days) { bad("Shift(s)", r.n, `${name}: days "${str(r.get("days"))}" not understood; use letters such as M/T/W/Th/F/Sa/Su, or Daily.`); continue; }
    const lo = num(r.get("minimum")) ?? 1, hi = num(r.get("maximum")) ?? lo;
    const area = opt(r.get("area"));
    plan.shifts.push({ row: r.n, name, institution: inst, area, category: cat, startMinute: range.start, durationMinutes: minutes, days,
      belongsToPreviousDay: yes(r.get("starts after midnight"), false), countsTowardTotal: yes(r.get("counts toward"), true),
      anyInstitution: yes(r.get("open to everyone"), false), isBackup: false, min: Math.max(0, Math.round(lo)), max: Math.max(Math.round(lo), Math.round(hi)) });
    // an institution's areas come from the shifts placed in them
    const i = plan.institutions.find((x) => x.shortCode === inst);
    if (area && i && !i.areas.some((a) => a.toLowerCase() === area.toLowerCase())) i.areas.push(area);
  }

  // Role(s): who can work which shift comes from "Shifts Eligible" and "Shifts not Eligible for"
  const roleSheet = table(by("role(s)", "roles"), "role name");
  const grid: PGrid[] = [];
  let anyEligibility = false;
  /** shift names, category names, institution short codes, "all" or "none" → the shifts they name */
  const shiftsNamed = (text: string, role: string, row: number, column: string) => {
    const hits = new Set<number>();
    for (const tok of text.split(/[,;\n]+/).map((t) => t.trim()).filter(Boolean)) {
      const k = tok.toLowerCase().replace(/\s+shifts?$/, "");
      if (/^(all|any|everything)$/.test(k)) { plan.shifts.forEach((_, i) => hits.add(i)); continue; }
      if (/^(none|n\/a|-)$/.test(k)) continue;
      const m = /^(.*?)\s*\(([^)]+)\)$/.exec(tok);                         // "M1 (MHH)"
      let found = plan.shifts.flatMap((x, i) => ((m ? x.name.toLowerCase() === m[1].toLowerCase() && x.institution.toLowerCase() === m[2].toLowerCase() : x.name.toLowerCase() === tok.toLowerCase()) ? [i] : []));
      if (!found.length) found = plan.shifts.flatMap((x, i) => (x.category.toLowerCase() === k || x.category.toLowerCase() + "s" === k ? [i] : []));
      if (!found.length) found = plan.shifts.flatMap((x, i) => (x.institution.toLowerCase() === k ? [i] : []));
      if (!found.length) { bad("Role(s)", row, `${role}: "${tok}" in ${column} is not a shift, shift category or institution short code on the Shift(s) tab.`); continue; }
      found.forEach((i) => hits.add(i));
    }
    return hits;
  };
  (roleSheet?.rows ?? []).forEach((r, idx) => {
    const name = str(r.get("role name"));
    if (!name || /^periodic participant$/i.test(name)) return;
    const level = num(r.get("level")) ?? idx + 1;
    const countText = str(r.get("shifts/hours")).toLowerCase();
    const nums = (countText.match(/\d+(\.\d+)?/g) ?? []).map(Number);
    if (!nums.length) { bad("Role(s)", r.n, `${name}: give the shifts or hours per interval (for example "16", "14-16 shifts" or "120 hours").`); return; }
    const min = Math.round(Math.min(...nums.slice(0, 2))), max = Math.round(Math.max(...nums.slice(0, 2)));
    const words = opt(r.get("rule"));
    plan.roles.push({ row: r.n, name, level: Math.round(level), unit: /\bh(ou)?rs?\b|hours?/.test(countText) ? "HOURS" : "SHIFTS", min, max, sites: sitesOf(r.get("institutions")), rules: words });
    if (words) for (const w of words.split(/\n+|;\s*(?=[A-Z])/).map((x) => x.trim()).filter(Boolean))
      plan.words.push({ row: r.n, sheet: "Role(s)", appliesTo: "ROLE", who: name, level: /\bsoft\b|prefer/i.test(w) ? "SOFT" : "HARD", priority: null, text: w });

    const yesText = str(r.get("shifts eligible")), noText = str(r.get("shifts not eligible"));
    if (!yesText && !noText) return;                                       // no setting: can work every shift
    anyEligibility = true;
    const can = yesText ? shiftsNamed(yesText, name, r.n, "Shifts Eligible") : new Set(plan.shifts.map((_, i) => i));
    for (const i of noText ? shiftsNamed(noText, name, r.n, "Shifts not Eligible for") : []) can.delete(i);
    plan.shifts.forEach((x, i) => grid.push({ shift: x.name, institution: x.institution, role: name, eligible: can.has(i), requiredCount: 0 }));
  });
  if (anyEligibility) {
    // roles with no setting can work everything: list them as eligible so the tab's "exactly as written" rule keeps them on
    for (const role of plan.roles) if (!grid.some((c) => c.role === role.name))
      plan.shifts.forEach((x) => grid.push({ shift: x.name, institution: x.institution, role: role.name, eligible: true, requiredCount: 0 }));
    plan.grid = grid;
  }

  // Participant(s)
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  for (const r of table(by("participant(s)", "participants"), "first name")?.rows ?? []) {
    const first = str(r.get("first name")), last = str(r.get("last name")), email = str(r.get("email")).toLowerCase();
    if (!first && !last && !email) continue;
    if (!first || !last || !EMAIL.test(email)) { bad("Participant(s)", r.n, `${[first, last].filter(Boolean).join(" ") || "A person"}: a first name, a last name and an email are needed.`); continue; }
    const grad = num(r.get("graduation year"));
    plan.people.push({ row: r.n, firstName: first, lastName: last, email, phone: opt(r.get("phone")), graduationYear: grad && grad >= 1990 && grad <= 2100 ? Math.round(grad) : null,
      role: null, periodic: yes(r.get("periodic"), false) });
  }

  if (!plan.institutions.length && !plan.shifts.length && !plan.people.length && !plan.roles.length && !plan.categories.length)
    bad("Workbook", undefined, "Nothing was found to load. Use the Cadence Setup File and fill in the rows under each tab's header.");
  return plan;
}
