// The bridge from the database to the scheduling engine.
//
//   compileInterval(id) -> { config, compiledRules, warnings }
//
//   config          the engine's input for that interval
//   compiledRules   ONE uniform list: every rule, vacation, request, preset, academic series,
//                   special staffing day and contract that applies, each marked as enforced by
//                   the engine, stored only, needs review, or not included
//   warnings        what an admin should know before running
//
// Started as a port of datamodel/compile_interval.py; since 17 Nov 2026 it does more (splits, backup shifts,
// required time off, personal academic days, entered prior shifts) and is the one the app uses.
import { rolesInSpan } from "@/lib/roles";
import { cleanBackupRules, describeBackupRules } from "./backup-rules";
import { db } from "./db";
import { academicDaysOf, academicSessions } from "./domain";
import { REQUESTS_PRIORITY, TEMPLATE, engineStatus, ruleText } from "./rule-templates";
import { targetId, targetText } from "./rules";
import { addDays, dayDiff, dow, eachDay, hhmm, ymd } from "./util";
import { categoryKeys, siteKeys } from "./engine-keys";
import { periodicTerms } from "./periodic";
import { adjText, avgShiftHours, netAdjustment, netText } from "./adjust";
import { instOf } from "@/lib/scope";
import { classEquityRules } from "./class-equity";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
export type Compiled = {
  origin: string; id: string; template: string; text: string; scope: string; appliesTo: string; level: string;
  weight?: number | null; priority?: number | null; from?: string | null; to?: string | null; source?: string; engine: string; note?: string | null;
};
const WEIGHT: Record<string, number> = { HIGH: 3, MEDIUM: 2, LOW: 1 };
// built-in goals: rule template -> the engine's goal; and the goal's number that a rule for fewer people can change
const CLASS_TEMPLATES = ["class_equity_range", "class_equity_mean"];
const ENGINE_GOALS: [string, string][] = [["forward_rotation", "backward rotations"], ["balance_shift_categories", "day/evening/night balance"],
  ["min_days_between_night_runs", "night runs too close"], ["no_night_before_time_off", "nights into vacation"], ["max_night_fraction", "night share over limit"],
  ["consecutive_days_off", "isolated days off"], ["single_night_run", "extra / over-long night runs"]];
// limits the engine holds per person: [templates, field, the stricter of several, value meaning "no limit"]
const LIMIT_FAMILIES: [string[], string, (...v: number[]) => number, (c: Any) => number][] = [
  [["min_hours_off_between_shifts"], "min_rest_hours", Math.max, () => 0],
  [["max_days_in_a_row", "max_consecutive_shifts"], "max_consecutive_days", Math.min, () => 0],
  [["max_nights_per_interval"], "max_nights", Math.min, () => 62],
  [["max_night_runs"], "max_night_runs", Math.min, () => 62],
];
const GOAL_LIMIT: Record<string, [string, string]> = { balance_shift_categories: ["tolerance_shifts", "balance_tolerance_shifts"],
  min_days_between_night_runs: ["days", "min_gap_between_night_runs"], max_night_fraction: ["percent", "max_night_fraction_pct"], single_night_run: ["max_length", "soft_max_nights_in_run"] };
// rule templates that become a personal rule in the engine (always for soft; for hard when no simpler form fits)
const PERSONAL: Record<string, (q: Any) => Any> = {
  max_hours_rolling_week: (q) => ({ kind: "max_week_hours", hours: q.hours }), min_hours_off_between_shifts: (q) => ({ kind: "min_rest_hours", hours: q.hours }),
  max_days_in_a_row: (q) => ({ kind: "max_days_in_a_row", n: q.n }), max_consecutive_shifts: (q) => ({ kind: "max_days_in_a_row", n: q.n }),
  max_shifts_per_interval: (q) => ({ kind: "max_shifts", n: q.n }), max_nights_per_interval: (q) => ({ kind: "max_nights", n: q.n }),
  max_night_runs: (q) => ({ kind: "max_night_runs", n: q.n }), max_shifts_per_week: (q) => ({ kind: "max_shifts_per_week", n: q.n }),
  no_night_then_day: () => ({ kind: "no_night_then_day" }), max_nights_in_a_row: (q) => ({ kind: "max_nights_in_a_row", n: q.n }),
  min_nights_in_a_row: (q) => ({ kind: "min_nights_in_a_row", n: q.n }),   // open_end set per person (19 Dec 2026)
  weekends_per_interval: (q) => ({ kind: "weekends", min: q.min ?? 0, max: q.max }), unavailable: () => ({ kind: "unavailable" }),
  count: (q) => ({ kind: "count", match: q.match ?? {}, op: q.op, n: q.n, unit: q.unit ?? "shifts", per: q.per ?? "window", ...(q.days ? { days: q.days } : {}) }),
  sequence: (q) => ({ kind: "sequence", first: q.first, then: q.then ?? {}, direction: q.direction ?? "after", within: q.within ?? 1 }),
  calendar_day_off: (q) => ({ kind: "calendar_day_off", n: q.n ?? 1, days: q.days ?? 7 }),
  calendar_weekend_off: (q) => ({ kind: "calendar_weekend_off", n: q.n ?? 1 }),
  share_of_shifts: (q) => ({ kind: "share", match: q.match ?? {}, op: q.op ?? "min", pct: q.pct }),
};
export const PERSONAL_TEMPLATES = new Set(Object.keys(PERSONAL));
// the general rules: each one is its own rule, so they add up instead of the most specific one winning
const GENERAL = ["count", "sequence", "share_of_shifts"];
// (17 Dec 2026) role rules about days of the interval: a site for part of the interval, days off counted from its start or
// end, and the day before a role's interval begins / after it ends (held in the neighbouring interval). Each becomes
// "cannot work" on those days for the engine.
const DAY_TEMPLATES = ["site_by_days", "interval_days_off", "rotation_boundary"];
// (16 Dec 2026) what reaches across into the interval before or after: the rules of the role a person has there that look
// at days in a row, pairs of shifts or 7-day windows (the engine's EDGE_KINDS), and its limits of the same kind
const EDGE_KINDS = new Set(["max_days_in_a_row", "max_nights_in_a_row", "no_night_then_day", "sequence", "min_rest_hours", "max_week_hours"]);
const EDGE_LIMITS = new Set(["max_week_hours", "rest_ratio", "min_rest_hours", "max_consecutive_days"]);

/** `extra`: a rule being written, compiled as if published (to show where it would apply); its personal rules are
 *  labelled DRAFT_LABEL so the checker can find them. */
export const DRAFT_LABEL = "__rule_being_written__";
export async function compileInterval(intervalId: string, opts: { extra?: Any } = {}) {
  const warn: string[] = [];
  const compiled: Compiled[] = [];
  const iv = await db.interval.findUniqueOrThrow({ where: { id: intervalId } });
  const pid = iv.programId, start = iv.startDate, end = iv.endDate;
  const n = dayDiff(start, end) + 1;
  const idx = (d: Date) => dayDiff(start, d);
  const inside = (d: Date) => start <= d && d <= end;

  const [roleList, catList, instList, areaList, peopleList] = await Promise.all([
    db.role.findMany({ where: { programId: pid } }),
    db.shiftCategory.findMany({ where: { programId: pid }, orderBy: { sortOrder: "asc" } }),
    db.institution.findMany({ where: { ...instOf(pid) }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
    db.area.findMany({ where: { institution: instOf(pid) } }),
    db.participant.findMany({ where: { programId: pid, active: true, archivedAt: null }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], include: { periodicAvailability: true } }),
  ]);
  const by = <T extends { id: string }>(xs: T[]) => Object.fromEntries(xs.map((x) => [x.id, x])) as Record<string, T>;
  const roles = by(roleList), cats = by(catList), insts = by(instList), areas = by(areaList), people = by(peopleList);
  // the keys the engine knows institutions and categories by: unique even when short codes or names repeat
  const siteOf = siteKeys(instList), catOf = categoryKeys(catList);
  const site = (id: string) => siteOf.get(id) ?? id, cat = (id: string) => catOf.get(id) ?? id;
  const pname = (p: string | null) => (p && people[p] ? `${people[p].firstName} ${people[p].lastName}` : p ?? "");
  const shiftsAll = await db.shift.findMany({ where: { programId: pid } });
  const names: Record<string, string> = {
    ...Object.fromEntries(catList.map((c) => [c.id, c.name])), ...Object.fromEntries(instList.map((i) => [i.id, i.name])),
    ...Object.fromEntries(areaList.map((a) => [a.id, a.name])), ...Object.fromEntries(roleList.map((r) => [r.id, r.name])),
    ...Object.fromEntries(peopleList.map((p) => [p.id, pname(p.id)])), ...Object.fromEntries(shiftsAll.map((s) => [s.id, s.name])),
  };

  // ---------------- rules in force during the interval ----------------
  // Every switched-on rule whose dates touch the interval is listed; only published, reviewed ones reach the engine.
  const rules = await db.rule.findMany({
    where: { programId: pid, enabled: true, archivedAt: null, AND: [{ OR: [{ activeFrom: null }, { activeFrom: { lte: end } }] }, { OR: [{ activeTo: null }, { activeTo: { gte: start } }] }] },
    include: { targets: true },
    orderBy: [{ level: "asc" }, { priority: { sort: "asc", nulls: "last" } }, { id: "asc" }],
  }) as Any[];
  const draft = opts.extra ? { ...opts.extra, id: DRAFT_LABEL, ids: new Set((opts.extra.targets ?? []).map(targetId)) } : null;
  const target = (r: Any) => targetText(r, names);
  const span = (r: Any) => {
    const lo = r.activeFrom && r.activeFrom > start ? idx(r.activeFrom) : null, hi = r.activeTo && r.activeTo < end ? idx(r.activeTo) : null;
    return { from_day: lo, to_day: hi, whole: lo === null && hi === null };
  };
  const partial = new Set<string>();
  const wholeOnlyNote = (r: Any) => { if (!span(r).whole) partial.add(`'${TEMPLATE[r.template].label}' (${target(r)}) as a hard rule applies to the whole interval, not only its active dates.`); };
  const live: Any[] = [];
  for (const r of rules) {
    const { status, note } = engineStatus(r);
    if (status === "needs review" && note === "invalid parameters") warn.push(`Rule "${TEMPLATE[r.template]?.label ?? r.template}" for ${target(r)}: parameters do not match the template.`);
    if (status === "enforced") live.push({ ...r, ids: new Set(r.targets.map(targetId)) });
    compiled.push({ origin: "Rule", id: r.id, template: r.template, text: ruleText(r.template, r.params, names), scope: r.scope, appliesTo: target(r), level: r.level,
      weight: r.weight, priority: r.priority, from: r.activeFrom ? ymd(r.activeFrom) : null, to: r.activeTo ? ymd(r.activeTo) : null, source: r.source, engine: status, note });
  }
  const drafts = rules.filter((r) => r.status === "DRAFT" && !r.needsReview).length;
  if (drafts) warn.push(`${drafts} rule(s) are drafts and are NOT used. An administrator publishes them on the Rules screen.`);
  const review = rules.filter((r) => engineStatus(r).status === "needs review").length;
  if (review) warn.push(`${review} rule(s) need review and are NOT used. Open them on the Rules screen to review them.`);
  // the program-wide values (ACGME limits fall back to the ACGME numbers; anything else missing means no limit)
  const prog = (template: string, level?: string) => live.filter((r) => r.template === template && r.scope === "PROGRAM" && (!level || r.level === level));
  const tight = (template: string, key: string, pick: (...v: number[]) => number, dflt: number | null, acgme = false) => {
    const got = prog(template, "HARD").filter((r) => span(r).whole || (acgme && (wholeOnlyNote(r), true))).map((r) => Number(r.params[key])).filter(Number.isFinite);
    if (!got.length && acgme) warn.push(`No published whole-program '${TEMPLATE[template].label}' rule: the ACGME value (${dflt}) is used.`);
    return got.length ? pick(...got) : dflt;
  };
  const goalParam = (template: string, key: string, dflt: number) => { const g = prog(template); return g.length ? Number(g[0].params[key] ?? dflt) : dflt; };
  const cfgRules: Any = {
    max_week_hours: tight("max_hours_rolling_week", "hours", Math.min, 60, true), rest_ratio: tight("rest_equal_to_shift_length", "ratio", Math.max, 1, true),
    max_nights: tight("max_nights_per_interval", "n", Math.min, n), max_night_runs: tight("max_night_runs", "n", Math.min, n),
    max_consecutive_days: tight("max_days_in_a_row", "n", Math.min, null) ?? tight("max_consecutive_shifts", "n", Math.min, 0),
    min_gap_between_night_runs: goalParam("min_days_between_night_runs", "days", 7), max_night_fraction_pct: goalParam("max_night_fraction", "percent", 45),
    soft_max_nights_in_run: goalParam("single_night_run", "max_length", 6), balance_tolerance_shifts: goalParam("balance_shift_categories", "tolerance_shifts", 1),
  };
  const both = [tight("max_days_in_a_row", "n", Math.min, null), tight("max_consecutive_shifts", "n", Math.min, null)].filter((x) => x !== null) as number[];
  cfgRules.max_consecutive_days = both.length ? Math.min(...both) : 0;
  const rest = prog("min_hours_off_between_shifts", "HARD").map((r) => r.params.hours);
  if (rest.length) cfgRules.min_rest_hours = Math.max(...rest);
  const pairs = live.filter((r) => r.template === "balance_areas" && r.scope === "INSTITUTION" && areas[r.params.area_a] && areas[r.params.area_b]);
  const podPairs = pairs.map((r) => [site(areas[r.params.area_a].institutionId), areas[r.params.area_a].shortCode, areas[r.params.area_b].shortCode]);
  if (pairs.length) cfgRules.pod_tolerance_shifts = Math.min(...pairs.map((r) => r.params.tolerance_shifts));

  // the goals in the order the admin set: each built-in goal at its rule's priority, and every personal soft rule's own stage
  const prio = (rs: Any[]) => Math.min(...rs.map((r) => r.priority ?? 99));
  const order: [number, number, string][] = [[0, 0, "site split"]];
  ENGINE_GOALS.forEach(([tpl, stage], i) => {
    const rs = live.filter((r) => r.template === tpl && r.level === "SOFT");
    const pr = prog(tpl, "SOFT");
    order.push([pr.length ? prio(pr) : rs.length ? prio(rs) : 50 + i, i, stage]);
  });
  order.push([pairs.length ? prio(pairs) : 6, 20, "pod balance"], [REQUESTS_PRIORITY, 21, "requests off missed"]);
  const stageOf = new Map<number, string>();          // priority -> the stage of personal soft rules with that priority
  const personalSoft = live.filter((r) => r.level === "SOFT" && (PERSONAL[r.template] || r.template === "work_with" || DAY_TEMPLATES.includes(r.template)
    || (CLASS_TEMPLATES.includes(r.template) && r.scope === "PROGRAM")));
  for (const p0 of [...new Set(personalSoft.map((r) => r.priority ?? 99))].sort((a, b) => a - b)) {
    const these = personalSoft.filter((r) => (r.priority ?? 99) === p0);
    const name = these.length === 1 ? `P${p0}: ${ruleText(these[0].template, these[0].params, names)}`.slice(0, 90) : `Priority ${p0} rules (${these.length})`;
    stageOf.set(p0, name);
    order.push([p0, 30, name]);
  }
  // shifts whose places above the minimum are filled when possible: each rule a goal of its own (it lives on the
  // coverage rows, so it never shares a stage with personal rules), at its rule's priority
  const fills = live.filter((r) => r.template === "fill_optional_places" && r.level === "SOFT" && r.scope === "PROGRAM");
  const fillStage = new Map(fills.map((r, i) => [r.id, `P${r.priority ?? 99}: ${ruleText(r.template, r.params, names)}`.slice(0, 86) + (fills.length > 1 ? ` #${i + 1}` : "")]));
  for (const r of fills) order.push([r.priority ?? 99, 31, fillStage.get(r.id)!]);
  const wantedPlaces = fills.flatMap((r) => (r.params.shift_ids ?? []).map((ref: string) => ({ ref, stage: fillStage.get(r.id) })));
  const goalOrder = order.sort((a, b) => a[0] - b[0] || a[1] - b[1]).map((x) => x[2]);
  const SPEC: Record<string, number> = { PROGRAM: 0, INSTITUTION: 1, ROLE: 2, PARTICIPANT: 3 };
  /** The rules of one kind that apply to this person: only the most specifically set ones (person over role over
   *  institution over program). `additive` kinds (ACGME tightening, "cannot work") all apply. */
  const rulesFor = (p: Any, siteIds: Set<string>, templates: string[], additive = false) => {
    const mine = live.filter((r) => templates.includes(r.template) && (r.scope === "PROGRAM" || (r.scope === "PARTICIPANT" && r.ids.has(p.id))
      || (r.scope === "ROLE" && r.ids.has(p.roleId)) || (r.scope === "INSTITUTION" && [...r.ids].some((i: string) => siteIds.has(i)))));
    if (additive || !mine.length) return mine;
    const top = Math.max(...mine.map((r) => SPEC[r.scope]));
    return mine.filter((r) => SPEC[r.scope] === top);
  };

  // ---------------- shift templates, with special staffing days folded in ----------------
  // backup (on-call) shifts are scheduled separately, after the clinical schedule; one that "counts as a shift" is an ordinary shift
  const isOnCall = (s: Any) => s.isBackup && !cleanBackupRules(s.backupRules).counts_as_shift;
  const backupList = shiftsAll.filter((s) => s.active && !s.archivedAt && isOnCall(s)).sort((a, b) => a.id.localeCompare(b.id));
  const shiftList = shiftsAll.filter((s) => s.active && !s.archivedAt && !isOnCall(s)).sort((a, b) => a.id.localeCompare(b.id));
  const shifts = by(shiftList);
  const eligRows = await db.shiftRole.findMany({ where: { shiftId: { in: shiftsAll.map((s) => s.id) } } });
  const elig = new Map(eligRows.map((e) => [e.shiftId + "|" + e.roleId, e]));
  const isElig = (sid: string, rid: string) => elig.get(sid + "|" + rid)?.eligible ?? true;
  const levels = roleList.map((r) => r.level);
  const minLevel = (sid: string) => { const ok = roleList.filter((r) => isElig(sid, r.id)).map((r) => r.level); return ok.length ? Math.min(...ok) : Math.max(...levels) + 1; };
  const template = (s: Any, over: Any = {}) => {
    const g = { ...s, ...Object.fromEntries(Object.entries(over).filter(([, v]) => v !== null && v !== undefined)) };
    return {
      name: g.name, ref: s.id ?? g.name, site: site(g.institutionId), pod: g.areaId ? areas[g.areaId].shortCode : "", category: cat(g.categoryId),
      start: hhmm(g.startMinute), hours: g.durationMinutes / 60, headcount: g.minParticipants, max_headcount: Math.max(g.maxParticipants ?? 0, g.minParticipants), min_pgy: s.id ? minLevel(s.id) : 1,
      counts_as_previous_day: !!g.countsAsPreviousDay, weekdays: [...(g.daysOfWeek ?? [])], except_days: [] as number[],
      // an exam or the like: shown as a shift, not in anyone's shift count; open to people at every institution (14 Dec 2026)
      ...(g.countsTowardTotal === false ? { counts: false } : {}), ...(g.anyInstitution ? { any_site: true } : {}),
    } as Any;
  };
  const tmpl: Record<string, Any> = Object.fromEntries(shiftList.map((s) => [s.id, template(s)]));
  for (const s of shiftList) {
    if (eligRows.filter((e) => e.shiftId === s.id).reduce((a, e) => a + e.requiredCount, 0)) warn.push(`${s.name}: per-role headcounts are stored but the engine staffs to the total only.`);
  }
  const dated: Any[] = [];
  const special = await db.specialStaffingDay.findMany({ where: { programId: pid, date: { gte: start, lte: end } }, include: { shifts: { orderBy: { id: "asc" } } }, orderBy: { id: "asc" } });
  for (const sd of special) {
    const d = idx(sd.date), wd = dow(sd.date);
    if (sd.mode === "REPLACE") for (const s of shiftList) if (s.institutionId === sd.institutionId && s.daysOfWeek.includes(wd)) tmpl[s.id].except_days.push(d);
    for (const ln of sd.shifts) {
      const base = ln.shiftId ? shifts[ln.shiftId] ?? shiftsAll.find((x) => x.id === ln.shiftId) : undefined;     // a replacement may copy an inactive shift
      if ((ln.action === "CHANGE" || ln.action === "REMOVE") && sd.mode === "MODIFY" && ln.shiftId && tmpl[ln.shiftId]) tmpl[ln.shiftId].except_days.push(d);
      if (ln.action === "REMOVE") continue;
      if (!base) warn.push(`${sd.name}: an extra shift (${ln.name ?? "unnamed"}) does not say which normal shift it is like, so nobody can be scheduled on it. Open the special day and choose one.`);
      const src: Any = base ? { ...base } : { minParticipants: 1, id: `line:${ln.id}` };
      src.institutionId = sd.institutionId;
      const t = template(src, { categoryId: ln.categoryId, areaId: ln.areaId, startMinute: ln.startMinute, durationMinutes: ln.durationMinutes,
        countsAsPreviousDay: ln.countsAsPreviousDay, minParticipants: ln.minParticipants, maxParticipants: ln.maxParticipants, name: ln.name ?? `${base?.name} (${sd.name})` });
      delete t.weekdays; delete t.except_days;
      t.only_days = [d]; t.special_ref = ln.id;
      dated.push(t);
    }
    compiled.push({ origin: "Special staffing day", id: sd.id, template: "special_staffing", scope: "INSTITUTION", appliesTo: insts[sd.institutionId].name, level: "HARD",
      from: ymd(sd.date), to: ymd(sd.date), engine: "enforced",
      text: `${sd.name}: ${sd.mode === "REPLACE" ? "only the listed shifts run" : "normal shifts with changes"} (${sd.shifts.length} line(s))` });
  }
  const templates = [...Object.values(tmpl), ...dated];

  // ---------------- participants: who is here, for how many shifts, and when they are off ----------------
  const [asg, adj, off, onOff] = await Promise.all([
    db.assignment.findMany({ where: { programId: pid, startDate: { lte: end }, endDate: { gte: start } }, include: { institutions: true }, orderBy: { id: "asc" } }),
    db.shiftAdjustment.findMany({ where: { intervalId } }),
    db.timeOff.findMany({ where: { programId: pid, startDate: { lte: end }, endDate: { gte: start } }, orderBy: [{ startDate: "asc" }, { id: "asc" }] }),
    db.shiftOnOff.findMany({ where: { intervalId, date: { gte: start, lte: end } }, include: { shift: { select: { name: true } } }, orderBy: [{ date: "asc" }, { id: "asc" }] }),
  ]);
  const pending = off.filter((t) => t.status === "PENDING").length;
  if (pending) warn.push(`${pending} time-off request(s) are still pending and are NOT included.`);
  // each person's role for this interval comes from their assignment (16 Dec 2026): one role per person per interval,
  // the one on the assignment covering most of it
  const roleOf = rolesInSpan(asg, start, end);
  const roleSitesOf = new Map<string, Set<string>>();
  for (const x of await db.roleInstitution.findMany({ where: { roleId: { in: [...new Set(roleOf.values())] } } }))
    roleSitesOf.set(x.roleId, (roleSitesOf.get(x.roleId) ?? new Set()).add(x.institutionId));
  for (const p of peopleList) {
    const used = [...new Set(asg.filter((a) => a.participantId === p.id).map((a) => a.roleId))];
    if (used.length > 1) warn.push(`${pname(p.id)}: assignments in this interval have different roles (${used.map((r) => roles[r]?.name).join(", ")}); ${roles[roleOf.get(p.id)!]?.name} is used for the whole interval.`);
  }
  /** The rules for one person with this role at these institutions: engine limits, goal settings and personal rules
   *  (the most specifically set ones of each kind). quiet: for a role they have in a neighbouring interval, so no notes. */
  const personRules = (p: Any, sites: Set<string>, onVacation: boolean, quiet: boolean) => {
    const limits: Any = {}, prules: Any[] = [], goals: Any = {};
    const add = (r: Any, hard: boolean) => {
      const w = span(r), q: Any = { ...PERSONAL[r.template](r.params), hard, weight: r.weight ?? 1, rule_id: r.id, label: r.id === DRAFT_LABEL ? DRAFT_LABEL : ruleText(r.template, r.params, names).slice(0, 120) };
      if (!hard) q.stage = stageOf.get(r.priority ?? 99);
      if (w.from_day !== null) q.from_day = w.from_day;
      if (w.to_day !== null) q.to_day = w.to_day;
      const engineMatch = (m: Any) => {               // ids -> the engine's names for categories and sites (shift ids are refs)
        if (!m) return {};
        const o: Any = {};
        if (m.category_ids?.length) o.categories = m.category_ids.map((c: string) => (cats[c] ? cat(c) : c));
        if (m.institution_ids?.length) o.sites = m.institution_ids.map((i: string) => (insts[i] ? site(i) : i));
        if (m.shift_ids?.length) o.refs = m.shift_ids;
        for (const k of ["nights", "weekdays", "weekend", "start_from", "start_to", "min_hours", "max_hours"]) if (m[k] !== undefined && m[k] !== null) o[k] = m[k];
        return o;
      };
      if (q.kind === "count" || q.kind === "share") q.match = engineMatch(q.match);
      if (q.kind === "sequence") { q.then = engineMatch(q.then); if (q.first?.match) q.first = { match: engineMatch(q.first.match) }; }
      if (r.template === "unavailable") {
        const u = r.params;
        if (u.weekdays !== undefined && u.weekdays !== null) q.weekdays = u.weekdays;
        if (u.start) { q.start = u.start; q.hours = u.hours; }
        if (u.category_ids?.length) q.categories = u.category_ids.map((c: string) => (cats[c] ? cat(c) : c));
        if (u.institution_ids?.length) q.sites = u.institution_ids.map((i: string) => (insts[i] ? site(i) : i));
      }
      prules.push(q);
    };
    const wholeOnly = quiet ? (() => undefined) : wholeOnlyNote;
    // ACGME limits: the program's stay for everyone; rules for fewer people only add stricter limits (hard) or goals (soft)
    for (const r of rulesFor(p, sites, ["max_hours_rolling_week"], true).filter((r) => r.scope !== "PROGRAM")) {
      if (r.level === "HARD") { wholeOnly(r); limits.max_week_hours = Math.min(limits.max_week_hours ?? cfgRules.max_week_hours, r.params.hours); } else add(r, false);
    }
    for (const r of rulesFor(p, sites, ["rest_equal_to_shift_length"], true).filter((r) => r.scope !== "PROGRAM" && r.level === "HARD")) {
      wholeOnly(r); limits.rest_ratio = Math.max(limits.rest_ratio ?? cfgRules.rest_ratio, r.params.ratio);
    }
    // limits the engine holds per person: a more specific rule replaces the program's, even a looser one
    for (const [family, field, pick, none] of LIMIT_FAMILIES) {
      const tier = rulesFor(p, sites, family);
      const hardWhole = tier.filter((r) => r.level === "HARD" && (span(r).whole || field === "min_rest_hours"));
      if (tier.length && tier[0].scope !== "PROGRAM") limits[field] = hardWhole.length ? pick(...hardWhole.map((r) => Number(r.params.n ?? r.params.hours))) : none(cfgRules);
      hardWhole.filter((r) => field === "min_rest_hours").forEach(wholeOnly);
      for (const r of tier) if (!hardWhole.includes(r)) add(r, r.level === "HARD");
    }
    for (const r of rulesFor(p, sites, ["max_shifts_per_interval"])) if (!(r.level === "HARD" && span(r).whole)) add(r, r.level === "HARD");
    for (const tpl of ["max_shifts_per_week", "no_night_then_day", "max_nights_in_a_row", "min_nights_in_a_row", "weekends_per_interval", "calendar_day_off", "calendar_weekend_off"])
      for (const r of rulesFor(p, sites, [tpl])) add(r, r.level === "HARD");
    for (const r of rulesFor(p, sites, ["unavailable"], true)) if (r.level === "SOFT") add(r, false);
    // a count rule "only with vacation" applies to people with approved vacation during the interval
    for (const r of rulesFor(p, sites, GENERAL, true)) if (!(r.template === "count" && r.params?.only_with_vacation && !onVacation)) add(r, r.level === "HARD");
    if (!quiet && draft && PERSONAL[draft.template] && (draft.scope === "PROGRAM" || (draft.scope === "PARTICIPANT" && draft.ids.has(p.id))
      || (draft.scope === "ROLE" && draft.ids.has(p.roleId)) || (draft.scope === "INSTITUTION" && [...draft.ids].some((i) => sites.has(i as string)))))
      add(draft, false);                              // a rule being written: counted (never enforced) to show where it applies
    // built-in goals: off when no rule asks for them; hard when the rule for this person is hard; its numbers from that rule
    for (const [tpl, stage] of ENGINE_GOALS) {
      const tier = rulesFor(p, sites, [tpl]);
      goals[stage] = !tier.length ? "off" : tier.some((r) => r.level === "HARD") ? "hard" : "soft";
      if (tier.length && tier[0].scope !== "PROGRAM" && GOAL_LIMIT[tpl]) limits[GOAL_LIMIT[tpl][1]] = Number(tier[0].params[GOAL_LIMIT[tpl][0]]);
    }
    return { limits, prules, goals };
  };
  // assignments touching the day before and the day after the interval: the roles people have there
  const around = await db.assignment.findMany({ where: { programId: pid, OR: [
    { startDate: { lte: addDays(start, -1) }, endDate: { gte: addDays(start, -1) } }, { startDate: { lte: addDays(end, 1) }, endDate: { gte: addDays(end, 1) } }] },
    include: { institutions: true } });
  const aroundOf = (pid0: string, d: Date) => around.find((a) => a.participantId === pid0 && a.startDate <= d && d <= a.endDate);
  const edgeNotes: string[] = [];
  const residents: Any[] = [];
  // the first part of the interval's days for a percentage: to the nearest whole day, a half day rounding up
  const partDays = (pct: number) => Math.min(n, Math.max(0, Math.floor((n * pct) / 100 + 0.5)));
  /** "Cannot work" entries for a day rule: hard ones for res.unavailable, soft ones as personal rules. */
  const dayRule = (res: Any, prules: Any[], r: Any, u: Any) => {
    const label = u.label ?? ruleText(r.template, r.params, names).slice(0, 140);
    if (u.from_day !== undefined && u.to_day !== undefined && u.from_day > u.to_day) return;
    if (r.level === "HARD") res.unavailable.push({ ...u, label });
    else prules.push({ kind: "unavailable", ...u, hard: false, weight: r.weight ?? 1, stage: stageOf.get(r.priority ?? 99), label });
  };
  const boundaryChecks: { pid: string; when: string; cats: string[] | null; label: string }[] = [];
  const carryNights = new Map<string, boolean>();
  for (const p0 of peopleList) {
    const mine = asg.filter((a) => a.participantId === p0.id);
    if (!mine.length) continue;
    const p = { ...p0, roleId: roleOf.get(p0.id)! };
    const here = new Set<number>(), sites = new Set<string>(), extra: Any[] = [], shares: Record<string, number> = {}, notes: string[] = [];
    let lo = 0, hi = 0, noNights = false;
    const role = roles[p.roleId];
    const hoursRole = role.contractUnit === "HOURS";        // a contract in hours, not shifts (14 Dec 2026)
    for (const a of mine) {
      const days = eachDay(a.startDate, a.endDate).filter(inside);
      days.forEach((d) => here.add(idx(d)));
      const share = days.length / (dayDiff(a.startDate, a.endDate) + 1);
      if (share < 1) warn.push(`${pname(p.id)}: assignment ${ymd(a.startDate)} to ${ymd(a.endDate)} only partly overlaps the interval; its shift count is pro-rated to ${Math.round(share * 100)}%.`);
      // shift counts (or hours) come from the role (an older assignment may still carry its own shift counts)
      const aMin = hoursRole ? role.defaultMinHours : a.minShifts ?? role.defaultMinShifts, aMax = hoursRole ? role.defaultMaxHours : a.maxShifts ?? role.defaultMaxShifts;
      if (aMin == null || aMax == null) warn.push(`${pname(p.id)}: the role ${role.name} has no default number of ${hoursRole ? "hours" : "shifts"}, so 0 is used. Set it under Roles.`);
      lo += Math.round((aMin ?? 0) * share); hi += Math.round((aMax ?? aMin ?? 0) * share);
      (a.institutions.length ? a.institutions.map((i) => i.institutionId) : instList.map((i) => i.id)).forEach((i) => sites.add(i));
      const own = roleSitesOf.get(a.roleId);                // the role's institutions (16 Dec 2026): an assignment outside them is reported
      const outside = own ? (a.institutions.length ? a.institutions.map((i) => i.institutionId) : instList.map((i) => i.id)).filter((i) => !own.has(i)) : [];
      if (outside.length) warn.push(`${pname(p.id)}: assigned at ${outside.map((i) => site(i)).join(", ")}, outside the ${roles[a.roleId]?.name} role's institutions. Fix it on their assignment, or use "Apply to their assignments" on the role.`);
      if (a.institutions.length > 1 && a.institutions.every((i) => i.sharePercent != null))
        for (const i of a.institutions) shares[site(i.institutionId)] = i.sharePercent!;
      for (const i of a.institutions) {              // only at this institution from / until these dates
        const code = site(i.institutionId);
        if (i.startDate && i.startDate > start) extra.push({ label: `not at ${code} before ${ymd(i.startDate)}`, sites: [code], to_day: idx(i.startDate) - 1 });
        if (i.endDate && i.endDate < end) extra.push({ label: `not at ${code} after ${ymd(i.endDate)}`, sites: [code], from_day: idx(i.endDate) + 1 });
      }
      noNights ||= a.noNights;
      if (a.notes) notes.push(a.notes);
    }
    const level = roles[p.roleId].level;
    // the role grid, sent explicitly for every person and every shift (inactive ones too: a special day can copy one).
    // The engine treats it as a hard rule; min_pgy is only a summary used by its capacity pre-check.
    // ... and only at the institutions this person is assigned to for the interval (by id, so short codes cannot blur it)
    const allowed = shiftsAll.filter((s) => isElig(s.id, p.roleId) && (sites.has(s.institutionId) || s.anyInstitution)).map((s) => s.id);
    // adjustments (20 Dec 2026): each in shifts or hours; one in the other unit from the role's is converted at the
    // average length of the shifts this person can work on their days (lib/adjust.ts, as on their assignment page)
    const mineAdj = adj.filter((x) => x.participantId === p.id);
    const allowedSet = new Set(allowed);
    const myDays = [...here].sort((a, b) => a - b).map((i) => addDays(start, i));
    const net = netAdjustment(mineAdj, hoursRole ? "HOURS" : "SHIFTS",
      avgShiftHours(shiftsAll.filter((s) => allowedSet.has(s.id) && s.active && !s.archivedAt && !(noNights && catList.some((c) => c.isNight && c.id === s.categoryId))), myDays));
    const delta = net.delta;
    if (net.foreign && net.converted === 0) warn.push(`${pname(p.id)}: ${net.note}.`);
    const caps = rulesFor(p, sites, ["max_shifts_per_interval"]).filter((r) => r.level === "HARD" && span(r).whole).map((r) => r.params.n);
    hi = Math.max(0, Math.min(hi + delta, ...(hoursRole ? [] : caps))); lo = Math.max(0, Math.min(lo + delta, hi));
    const res: Any = {
      id: p.id, name: pname(p.id), pgy: level,
      ...(hoursRole ? { hours_min: lo, hours_max: hi, ...(caps.length ? { shifts_max: Math.min(...caps) } : {}) } : { shifts_min: lo, shifts_max: hi }), sites: [...sites].map((i) => site(i)).sort(),
      vacation: [] as number[], mandatory_off: Array.from({ length: n }, (_, i) => i).filter((i) => !here.has(i)), requests_off: {} as Record<string, number>, unavailable: [...extra] as Any[],
    };
    if (Object.keys(shares).length) res.site_share = shares;
    if (noNights) res.unavailable.push({ label: "no nights", categories: catList.filter((c) => c.isNight).map((c) => cat(c.id)) });
    res.only_shifts = [...allowed].sort();
    // ---- the rules for this person: the most specifically set ones of each kind, as engine limits, goal settings and personal rules ----
    const onVacation = off.some((t) => t.participantId === p.id && t.kind === "VACATION" && t.status === "APPROVED");
    const { limits, prules, goals } = personRules(p, sites, onVacation, false);
    // ---- (19 Dec 2026) a periodic participant: available only on their days, their number of shifts from their
    // date ranges and recurring days, each range (and the recurring days) held to its own minimum and maximum ----
    if (p0.periodic) {
      const t = await periodicTerms(p0, pid, start, end);
      for (const b of t.blocked) res.unavailable.push({ label: "not available (periodic participant)", ...b });
      delete res.hours_min; delete res.hours_max;
      res.shifts_min = Math.min(t.shifts_min, t.shifts_max); res.shifts_max = t.shifts_max;
      if (p0.periodicShiftIds.length) res.only_shifts = res.only_shifts.filter((id: string) => p0.periodicShiftIds.includes(id));
      for (const c of t.counts) for (const [op, k] of [["min", c.min], ["max", c.max]] as const)
        prules.push({ kind: "count", match: c.days ? { days: c.days } : {}, op, n: k, unit: "shifts", per: "window", from_day: c.from_day, to_day: c.to_day, hard: true, weight: 1,
          label: `${op === "min" ? "at least" : "at most"} ${k} shift${k === 1 ? "" : "s"}: ${c.label} (periodic)` });
      if (!t.any) warn.push(`${pname(p.id)}: a periodic participant with no availability in this interval; they will not be scheduled.`);
    }
    // ---- (17 Dec 2026) the role's rules about days of this interval ----
    for (const r of rulesFor(p, sites, ["site_by_days"], true)) {      // first at one institution, then at the other
      const k = partDays(Number(r.params.first_pct)), a = r.params.first_institution_id, b = r.params.then_institution_id;
      if (!insts[a] || !insts[b]) { warn.push(`${pname(p.id)}: '${TEMPLATE[r.template].label}' names an institution that no longer exists; ignored.`); continue; }
      if (k > 0) dayRule(res, prules, r, { label: `not at ${site(b)} before ${ymd(addDays(start, k))} (${insts[a].name} first)`, sites: [site(b)], to_day: k - 1 });
      if (k < n) dayRule(res, prules, r, { label: `not at ${site(a)} from ${ymd(addDays(start, k))} (${insts[b].name} then)`, sites: [site(a)], from_day: k });
    }
    for (const r of rulesFor(p, sites, ["interval_days_off"], true)) {   // days off counted from the start or end
      const d = Math.min(n, (r.params.days != null ? Number(r.params.days) : partDays(Number(r.params.pct))) + Number(r.params.plus_days ?? 0));   // plus_days: and N days more (20 Dec 2026)
      if (r.params.part === "last") dayRule(res, prules, r, { from_day: n - d, to_day: n - 1 - (r.params.except_last_day ? 1 : 0) });
      else dayRule(res, prules, r, { from_day: 0, to_day: d - 1 });
    }
    for (const r of rulesFor(p, sites, ["rotation_boundary"], true))    // this role's own day before / after: checked below
      if (r.level === "HARD") boundaryChecks.push({ pid: p.id, when: r.params.when, label: `${ruleText(r.template, r.params, names)} (${role.name})`,
        cats: r.params.category_ids?.length ? r.params.category_ids.map((c: string) => cat(c)) : null });
    // ---- (19 Dec 2026) can a run of nights reaching the last day go on into the next interval? Only when the role
    // there works in the department, has a night shift open to it, and nothing keeps them off its first day ----
    {
      const a = aroundOf(p.id, addDays(end, 1));
      let ok = false;
      if (a) {
        const r2 = roles[a.roleId], s2 = new Set<string>(a.institutions.length ? a.institutions.map((i) => i.institutionId) : instList.map((i) => i.id));
        const max2 = r2.contractUnit === "HOURS" ? r2.defaultMaxHours : a.maxShifts ?? r2.defaultMaxShifts;
        const nightCats = new Set(catList.filter((c) => c.isNight).map((c) => c.id));
        const nightOpen = shiftsAll.some((s) => s.active && !s.archivedAt && nightCats.has(s.categoryId) && isElig(s.id, a.roleId) && (s2.has(s.institutionId) || s.anyInstitution));
        const firstOff = rulesFor({ ...p, roleId: a.roleId }, s2, ["interval_days_off"], true).some((r) => r.level === "HARD" && r.params.part !== "last");
        const dayAfter = a.roleId !== p.roleId && rulesFor(p, sites, ["rotation_boundary"], true).some((r) => r.level === "HARD" && r.params.when === "day_after_end"
          && (!r.params.category_ids?.length || r.params.category_ids.some((c: string) => nightCats.has(c))));
        ok = (max2 ?? 0) > 0 && nightOpen && !firstOff && !dayAfter && !a.noNights;
      }
      carryNights.set(p.id, ok);
    }
    // ---- the roles they have in the intervals before and after, when not this one (16 Dec 2026): their rules hold too
    // on the windows reaching across the boundary that take in shifts worked there (the engine's "edge") ----
    const edge: Any = {};
    for (const [side, a] of [["before", aroundOf(p.id, addDays(start, -1))], ["after", aroundOf(p.id, addDays(end, 1))]] as const) {
      if (!a || a.roleId === p.roleId) continue;
      const theirSites = new Set<string>(a.institutions.length ? a.institutions.map((i) => i.institutionId) : instList.map((i) => i.id));
      const rr = personRules({ ...p, roleId: a.roleId }, theirSites, false, true);
      const mineIds = new Set(prules.map((q) => q.rule_id));
      const rules = rr.prules.filter((q) => EDGE_KINDS.has(q.kind) && !(q.kind === "sequence" && q.first?.event) && !mineIds.has(q.rule_id))
        .map(({ rule_id: _id, ...q }) => ({ ...q, label: `${q.label} (${roles[a.roleId]?.name}, interval ${side})`.slice(0, 140) }));
      const lim = Object.fromEntries(Object.entries(rr.limits).filter(([k]) => EDGE_LIMITS.has(k)));
      edge[side] = { role: roles[a.roleId]?.name, limits: lim, rules };
      // (17 Dec 2026) the neighbouring role's day before it begins (it comes after) / day after it ends (it came before)
      for (const r of rulesFor({ ...p, roleId: a.roleId }, theirSites, ["rotation_boundary"], true)) {
        if (r.params.when !== (side === "after" ? "day_before_start" : "day_after_end")) continue;
        const day = side === "after" ? n - 1 : 0;
        dayRule(res, prules, r, { label: `${ruleText(r.template, r.params, names)} (${roles[a.roleId]?.name}, interval ${side})`.slice(0, 160),
          from_day: day, to_day: day, by: "day", ...(r.params.category_ids?.length ? { categories: r.params.category_ids.map((c: string) => cat(c)) } : {}) });
      }
      edgeNotes.push(`${pname(p.id)}: ${roles[a.roleId]?.name} in the interval ${side} (${rules.length} rule${rules.length === 1 ? "" : "s"} reaching across)`);
    }
    if (Object.keys(edge).length) res.edge = edge;
    if (Object.keys(limits).length) res.limits = limits;
    if (prules.length) res.rules = prules.map(({ rule_id: _id, ...q }) => q);      // the id is only for matching edge rules
    if (Object.values(goals).some((g) => g !== "soft")) res.goals = Object.fromEntries(Object.entries(goals).filter(([, g]) => g !== "soft"));
    compiled.push({ origin: "Assignment", id: mine[0].id, template: "shift_count", scope: "PARTICIPANT", appliesTo: res.name, level: "HARD", engine: "enforced",
      text: `${lo}-${hi} ${hoursRole ? "hours" : "shifts"} at ${res.sites.join(", ")}` + (mineAdj.length ? ` (adjusted ${netText(net)}: ${mineAdj.map((x) => `${adjText(x)} ${x.reason || "no reason given"}`).join("; ")})` : "")
        + (here.size < n ? `; present ${here.size} of ${n} days` : "") + (extra.length ? `; ${extra.map((u) => u.label).join("; ")}` : ""), note: notes.join(" ") || undefined });
    if (res.site_share) compiled.push({ origin: "Assignment", id: mine[0].id, template: "site_split", scope: "PARTICIPANT", appliesTo: res.name, level: "SOFT", engine: "enforced",
      text: `Split between institutions: ${Object.entries(shares).sort((a, b) => Number(b[1]) - Number(a[1]) || a[0].localeCompare(b[0])).map(([k, v]) => `${v}% ${k}`).join(", ")} (within 1 shift)` });   // largest share first
    if (noNights) compiled.push({ origin: "Assignment", id: mine[0].id, template: "unavailable", scope: "PARTICIPANT", appliesTo: res.name, level: "HARD", engine: "enforced", text: "No night shifts", note: notes.join(" ") || undefined });
    for (const t of off.filter((t) => t.participantId === p.id)) {
      const days = eachDay(t.startDate, t.endDate).filter(inside).map(idx);
      const kind = ({ VACATION: "Vacation", REQUEST_OFF: "Request off", FIRST_DAY_OFF: "First day off", LAST_DAY_OFF: "Last day off", REQUIRED_OFF: "Required time off" } as Any)[t.kind];
      const window = t.startMinute != null && t.endMinute != null ? `, ${hhmm(t.startMinute)}-${hhmm(t.endMinute)}` : "";
      const span = t.kind === "REQUIRED_OFF" && t.continuous && t.startMinute != null && t.endMinute != null;
      const entry = { origin: kind, id: t.id, template: "unavailable", scope: "PARTICIPANT", appliesTo: res.name, from: ymd(t.startDate), to: ymd(t.endDate),
        text: (span ? `Off from ${ymd(t.startDate)} ${hhmm(t.startMinute!)} to ${ymd(t.endDate)} ${hhmm(t.endMinute!)}` : `Off ${ymd(t.startDate)} to ${ymd(t.endDate)}${window}`) + (t.reason ? ` (${t.reason})` : "") };
      if (t.status !== "APPROVED") { compiled.push({ ...entry, level: "-", engine: `not included (${t.status.toLowerCase()})` }); continue; }
      if (span) {        // one span from a start date and time to an end date and time: a window on its first day, whole days between, a window on its last
        const a = idx(t.startDate) * 1440 + t.startMinute!, b = idx(t.endDate) * 1440 + t.endMinute!;
        const lo = Math.max(a, -1440), hi = Math.min(b, n * 1440);
        const label = t.reason || "required time off";
        if (hi > lo) {
          const d0 = Math.floor(lo / 1440), d1 = Math.floor((hi - 1) / 1440);
          if (d0 === d1) res.unavailable.push({ label, from_day: d0, to_day: d0, start: hhmm(lo - d0 * 1440), hours: (hi - lo) / 60 });
          else {
            res.unavailable.push({ label, from_day: d0, to_day: d0, start: hhmm(lo - d0 * 1440), hours: (d0 * 1440 + 1440 - lo) / 60 });
            if (d1 - 1 >= d0 + 1) res.unavailable.push({ label, from_day: d0 + 1, to_day: d1 - 1, start: "00:00", hours: 24 });
            res.unavailable.push({ label, from_day: d1, to_day: d1, start: "00:00", hours: (hi - d1 * 1440) / 60 });
          }
        }
        compiled.push({ ...entry, level: "HARD", engine: "enforced" });
        continue;
      }
      if (t.kind === "VACATION") { res.vacation.push(...days); compiled.push({ ...entry, level: "HARD", engine: "enforced" }); }
      else if (t.kind === "REQUIRED_OFF" && window) {        // a time window on each of those days
        const hours = (((t.endMinute! - t.startMinute!) % 1440) + 1440) % 1440 / 60 || 24;
        res.unavailable.push({ label: t.reason || "required time off", from_day: Math.max(0, idx(t.startDate)), to_day: Math.min(n - 1, idx(t.endDate)), start: hhmm(t.startMinute!), hours });
        compiled.push({ ...entry, level: "HARD", engine: "enforced" });
      }
      else if (t.mandatory) { res.mandatory_off = [...new Set([...res.mandatory_off, ...days])].sort((a: number, b: number) => a - b); compiled.push({ ...entry, level: "HARD", engine: "enforced" }); }
      else {
        const w = WEIGHT[t.priority ?? "LOW"];
        for (const d of days) res.requests_off[String(d)] = Math.max(w, res.requests_off[String(d)] ?? 0);
        compiled.push({ ...entry, level: "SOFT", weight: w, priority: REQUESTS_PRIORITY, engine: "enforced" });
      }
    }
    for (const r of rulesFor(p, sites, ["unavailable"], true)) {     // hard "cannot work": every one that applies
      if (r.level !== "HARD") continue;
      const q = r.params, u: Any = { label: r.notes || ruleText(r.template, r.params, names) };
      if (r.activeFrom) u.from_day = idx(r.activeFrom);
      if (r.activeTo) u.to_day = idx(r.activeTo);
      if (q.weekdays !== undefined && q.weekdays !== null) u.weekdays = q.weekdays;
      if (q.start) { u.start = q.start; u.hours = q.hours; }
      if (q.category_ids?.length) u.categories = q.category_ids.map((c: string) => (cats[c] ? cat(c) : c));
      if (q.institution_ids?.length) u.sites = q.institution_ids.map((i: string) => (insts[i] ? site(i) : i));
      res.unavailable.push(u);
    }
    res.vacation = [...new Set<number>(res.vacation)].sort((a, b) => a - b);
    // ---- specific shifts on or off on given days (assignment page) ----
    for (const o of onOff.filter((x) => x.participantId === p.id)) {
      const day = idx(o.date), why = o.reason ? ` (${o.reason})` : "";
      const entry = { origin: "Specific shifts on/off", id: o.id, scope: "PARTICIPANT", appliesTo: res.name, from: ymd(o.date), to: ymd(o.date), level: "HARD", engine: "enforced" };
      if (o.works) {
        (res.require ??= []).push({ day, ref: o.shiftId, name: o.shift.name, label: "set to work it that day: specific shifts on/off" });
        compiled.push({ ...entry, template: "require_shift", text: `Must work ${o.shift.name} on ${ymd(o.date)}${why}` });
      } else {
        (res.forbid ??= []).push({ day, ref: o.shiftId, label: `set not to work ${o.shift.name} that day (specific shifts on/off)` });
        compiled.push({ ...entry, template: "unavailable", text: `Cannot work ${o.shift.name} on ${ymd(o.date)}${why}` });
      }
    }
    residents.push(res);
  }

  warn.push(...partial);

  // ---------------- rules about two people: apart (never on shift at the same time) or together ----------------
  const here = new Set(residents.map((x) => x.id));
  const twoPerson: Any[] = [];
  const pairRule = (r: Any, a: string, label: string, hard: boolean) => {
    const b = r.params.participant_id, w = span(r);
    if (!here.has(a) || !here.has(b) || a === b) return;
    const q: Any = { a, b, together: !!r.params.together, hard, weight: r.weight ?? 1, label };
    if (!hard) q.stage = stageOf.get(r.priority ?? 99);
    if (w.from_day !== null) q.from_day = w.from_day;
    if (w.to_day !== null) q.to_day = w.to_day;
    twoPerson.push(q);
  };
  for (const r of live.filter((r) => r.template === "work_with" && r.scope === "PARTICIPANT"))
    for (const a of r.ids) pairRule(r, a as string, `${pname(a as string)}: ${ruleText(r.template, r.params, names)}`.slice(0, 120), r.level === "HARD");
  if (draft?.template === "work_with" && draft.scope === "PARTICIPANT")   // a rule being written: counted, never enforced
    for (const a of draft.ids) pairRule({ ...draft, priority: 99, weight: 1 }, a as string, DRAFT_LABEL, false);

  // ---------------- academic time: the recurring series expanded to dated sessions ----------------
  const sessions = await academicSessions(pid, addDays(start, -7), end);
  const academic = sessions.map((s) => ({
    name: s.name, day: idx(s.date), start: hhmm(s.startMinute), hours: s.durationMinutes / 60, if_shift_overlaps: s.policy.toLowerCase(),
    protect_before_hours: s.protectBefore / 60, protect_after_hours: s.protectAfter / 60,
    ...(s.participantId
      ? { pgy: [-1], also_attend: [s.participantId], excused: [] }          // personal: only this participant, whatever their level
      : s.attendeeIds                                                     // by participant: only the people named (and "required" exceptions), less the excused
        ? { pgy: [-1], also_attend: [...new Set([...s.attendeeIds, ...s.also])].filter((id) => !s.excused.includes(id)), excused: [] }
        : { excused: s.excused, also_attend: s.also, ...(s.roleIds.length ? { pgy: [...new Set(s.roleIds.map((r) => roles[r].level))].sort((a, b) => a - b) } : {}) }),
  }));
  const series = await db.academicDay.findMany({ where: academicDaysOf(pid), include: { roles: true, attendees: true, program: { select: { name: true } }, _count: { select: { exceptions: true } } }, orderBy: { id: "asc" } });
  // academic days that count as a day worked for days-in-a-row (whole-program hard rule only; matched by name)
  const seriesNames = new Map(series.map((a) => [a.name.trim().toLowerCase(), a.name]));
  const academicWork = new Set<string>();
  for (const r of live.filter((r) => r.template === "max_days_in_a_row" && Array.isArray(r.params.count_academic) && r.params.count_academic.length)) {
    if (r.scope !== "PROGRAM" || r.level !== "HARD") { warn.push(`'${TEMPLATE[r.template].label}' (${target(r)}): academic days count as a day worked only on a hard rule for everyone; ignored here.`); continue; }
    for (const name of r.params.count_academic as string[]) {
      const hit = seriesNames.get(String(name).trim().toLowerCase());
      if (hit) academicWork.add(hit);
      else warn.push(`'${TEMPLATE[r.template].label}': no academic day is called "${name}", so it is not counted as a day worked.`);
    }
  }
  if (academicWork.size) cfgRules.academic_work = [...academicWork];
  for (const a of series) {
    const count = sessions.filter((s) => s.academicDayId === a.id && s.date >= start).length;
    if (a.participantId && !count) continue;
    compiled.push({ origin: a.participantId ? "Personal academic day" : "Academic day", id: a.id, template: "academic_time", scope: a.participantId || a.attendBy === "PARTICIPANTS" ? "PARTICIPANT" : a.attendBy === "ROLES" && a.roles.length ? "ROLE" : "PROGRAM", level: "HARD", engine: "enforced",
      appliesTo: a.participantId ? pname(a.participantId)
        : a.attendBy === "PARTICIPANTS" ? a.attendees.map((x) => pname(x.participantId)).join(", ") || "Nobody"
        : a.attendBy === "SYSTEM" ? (a.programId === pid ? "Everyone in the program (every group)" : `Everyone in the program (set by ${a.program.name})`)
        : a.attendBy === "ROLES" ? a.roles.map((r) => roles[r.roleId]?.name ?? "a role").join(", ") || "Everyone"
        : "Everyone",
      text: `${a.name}: ${count} session(s) in the interval; overlapping shifts are ${a.overlapPolicy.toLowerCase()}` + (a._count.exceptions ? `; ${a._count.exceptions} personal exception(s)` : "") });
  }

  // ---------------- (23 Dec 2026) class equity: each class's shift mix, from the residency so far ----------------
  const rangeRule = prog("class_equity_range")[0], meanRule = prog("class_equity_mean", "SOFT")[0];
  if (rangeRule || meanRule) {
    const eq = await classEquityRules({ pid, start, residents, site, cat,
      catName: Object.fromEntries(catList.map((c) => [c.id, c.name])), instName: Object.fromEntries(instList.map((i) => [i.id, i.name])),
      range: rangeRule ? { sd: Number(rangeRule.params.sd ?? 1), hard: rangeRule.level === "HARD", weight: rangeRule.weight ?? 1, stage: stageOf.get(rangeRule.priority ?? 99) } : null,
      mean: meanRule ? { weight: meanRule.weight ?? 1, stage: stageOf.get(meanRule.priority ?? 99)! } : null });
    for (const res of residents) { const qs = eq.rules.get(res.id); if (qs) res.rules = [...(res.rules ?? []), ...qs]; }
    compiled.push({ origin: "Class equity", id: (rangeRule ?? meanRule).id, template: "class_equity", scope: "PROGRAM", appliesTo: "People with a graduation year", level: rangeRule?.level ?? "SOFT",
      engine: "enforced", text: `Class ranges and the pull toward each class's mean: ${eq.text}` });
  }

  // ---------------- boundary: the last week of the previous published schedule ----------------
  const history: Any[] = [];
  const prev = await db.schedule.findFirst({ where: { status: "PUBLISHED", interval: { programId: pid, endDate: { lt: start } } }, orderBy: { interval: { endDate: "desc" } } });
  if (prev) {
    const ids = new Set(residents.map((r) => r.id));
    const rows = await db.scheduledShift.findMany({ where: { scheduleId: prev.id, participantId: { not: null }, backup: false, dutyDate: { gte: addDays(start, -7) } }, orderBy: { startsAt: "asc" } });   // on-call days were not worked
    for (const h of rows) {
      if (!ids.has(h.participantId!)) continue;
      const day0 = new Date(Date.UTC(h.startsAt.getUTCFullYear(), h.startsAt.getUTCMonth(), h.startsAt.getUTCDate()));
      history.push({ resident: h.participantId, day: idx(day0), start: h.startsAt.toISOString().slice(11, 16), hours: (h.endsAt.getTime() - h.startsAt.getTime()) / 3600000,
        category: cat(h.categoryId), name: h.name, counts_as_previous_day: h.dutyDate < day0 });
    }
  } else {
    const entered = await db.priorShift.findMany({ where: { intervalId }, orderBy: [{ date: "asc" }, { startMinute: "asc" }] });
    const ids = new Set(residents.map((r) => r.id));
    let notHere = 0;
    for (const h of entered) {
      if (idx(h.date) < -7 || idx(h.date) >= 0) continue;
      if (!ids.has(h.participantId)) { notHere++; continue; }
      history.push({ resident: h.participantId, day: idx(h.date), start: hhmm(h.startMinute), hours: h.durationMinutes / 60, category: cat(h.categoryId), name: h.name });
    }
    if (entered.length) compiled.push({ origin: "Previous interval", id: intervalId, template: "history", scope: "PROGRAM", appliesTo: "Everyone", level: "HARD", engine: "enforced",
      text: `${history.length} shift(s) entered by hand for the 7 days before the interval` });
    if (notHere) warn.push(`${notHere} shift(s) entered for the previous interval belong to people not assigned to this interval, so they are ignored.`);
    else warn.push("No published schedule for the previous interval: boundary rules start from a clean slate.");
  }

  // ---------------- boundary: the first week of the next interval's published schedule (16 Dec 2026) ----------------
  // Fixed shifts after the block: days in a row, rest, hours in 7 days, the 24 hours off and the rules that look across
  // days see them, so this interval's last days fit what is already published after it.
  const following: Any[] = [];
  const next = await db.schedule.findFirst({ where: { status: "PUBLISHED", interval: { programId: pid, startDate: { gt: end, lte: addDays(end, 7) } } }, orderBy: { interval: { startDate: "asc" } } });
  if (next) {
    const ids = new Set(residents.map((r) => r.id));
    const rows = await db.scheduledShift.findMany({ where: { scheduleId: next.id, participantId: { not: null }, backup: false, dutyDate: { gt: end, lte: addDays(end, 7) } }, orderBy: { startsAt: "asc" } });
    for (const h of rows) {
      if (!ids.has(h.participantId!)) continue;
      const day0 = new Date(Date.UTC(h.startsAt.getUTCFullYear(), h.startsAt.getUTCMonth(), h.startsAt.getUTCDate()));
      if (idx(h.dutyDate) < n) continue;
      following.push({ resident: h.participantId, day: idx(day0), start: h.startsAt.toISOString().slice(11, 16), hours: (h.endsAt.getTime() - h.startsAt.getTime()) / 3600000,
        category: cat(h.categoryId), name: h.name, counts_as_previous_day: h.dutyDate < day0 });
    }
    compiled.push({ origin: "Next interval", id: next.id, template: "history", scope: "PROGRAM", appliesTo: "Everyone", level: "HARD", engine: "enforced",
      text: `${following.length} published shift(s) in the first week after the interval: rest, days in a row, hours in 7 days and rules reaching across count them` });
  }
  // at least n nights in a row: a run may stop at the block's end only if the next interval is not published yet and
  // the role there can carry it on (once published, its shifts count as they stand)
  for (const r of residents) for (const q of r.rules ?? []) if (q.kind === "min_nights_in_a_row") q.open_end = !next && !!carryNights.get(r.id);
  // a role's own day before / day after falls in a neighbouring interval: when that one is already published, say so if
  // it has the person working then (it cannot be changed from here)
  for (const c of boundaryChecks) {
    const rows = c.when === "day_before_start" ? history : following, day = c.when === "day_before_start" ? -1 : n;
    const hit = rows.find((h) => h.resident === c.pid && h.day - (h.counts_as_previous_day ? 1 : 0) === day && (!c.cats || c.cats.includes(h.category)));
    if (hit) warn.push(`${pname(c.pid)}: works ${hit.name} on ${ymd(addDays(start, day))}, already scheduled in the neighbouring interval, against "${c.label}".`);
  }
  if (edgeNotes.length) compiled.push({ origin: "Roles before and after", id: intervalId, template: "edge", scope: "PARTICIPANT", appliesTo: `${edgeNotes.length} person(s)`, level: "HARD", engine: "enforced",
    text: `A different role in the interval before or after: its rules also hold on the days reaching across. ${edgeNotes.join("; ")}` });

  // ---------------- backup (on-call) shifts ----------------
  const backup = backupList.map((b) => {
    const r = cleanBackupRules(b.backupRules);
    const eligible = residents.filter((x) => isElig(b.id, roleOf.get(x.id)!)).map((x) => x.id);
    compiled.push({ origin: "Backup shift", id: b.id, template: "backup", scope: "INSTITUTION", appliesTo: insts[b.institutionId].name, level: "HARD", engine: "enforced",
      text: `${b.name} every ${b.daysOfWeek.length === 7 ? "day" : "listed weekday"}, ${hhmm(b.startMinute)} for ${b.durationMinutes / 60}h, ${b.minParticipants} person: ${describeBackupRules(r, (id) => catList.find((c) => c.id === id)?.name ?? id)}; ${eligible.length} eligible`,
      note: r.not_understood ? `Not understood, not enforced: ${r.not_understood}` : undefined });
    if (r.not_understood) warn.push(`${b.name}: part of its rules could not be turned into rules and is not enforced: "${r.not_understood}"`);
    if (!eligible.length) warn.push(`${b.name}: nobody assigned to this interval is eligible for it. Tick roles in its eligibility grid.`);
    return { name: b.name, ref: b.id, site: site(b.institutionId), category: cat(b.categoryId), start: hhmm(b.startMinute), hours: b.durationMinutes / 60,
      weekdays: [...b.daysOfWeek], headcount: b.minParticipants, eligible, rules: { max_per_person: r.max_per_person, min_days_between: r.min_days_between,
        rest_before_hours: r.rest_before_hours, rest_after_hours: r.rest_after_hours, min_per_person: r.min_per_person,
        not_after_night: r.not_after_night, not_before_night: r.not_before_night, not_next_to_vacation: r.not_next_to_vacation,
        not_before_categories: r.not_before_categories.filter((c) => catOf.has(c)).map(cat), not_after_categories: r.not_after_categories.filter((c) => catOf.has(c)).map(cat),
        within_days_in_a_row: r.within_days_in_a_row } };
  });

  const config = {
    name: `${iv.name} (${ymd(start)} to ${ymd(end)})`, start_date: ymd(start), n_days: n,
    category_order: catList.map((c) => cat(c.id)), night_categories: catList.filter((c) => c.isNight).map((c) => cat(c.id)),
    balance_groups: Object.fromEntries(catList.map((c) => [cat(c.id), c.balanceGroup || cat(c.id)])),
    pod_pairs: podPairs, rules: cfgRules, goal_order: goalOrder, wanted_places: wantedPlaces, shift_templates: templates, academic_time: academic, residents, history,
    ...(following.length ? { following } : {}),
    ...(twoPerson.length ? { pairs: twoPerson } : {}),
    ...(backup.length ? { backup } : {}),
  };
  return { interval: iv, config, compiledRules: compiled, warnings: warn, sessions };
}
