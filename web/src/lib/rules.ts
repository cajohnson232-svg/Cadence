// Server-side helpers for the Rules screens: choices, validation, display names.
import { peopleWithCurrentRoles } from "@/lib/roles";
import { db } from "./db";
import { academicDaysOf } from "./domain";
import { ACGME, REQUESTS_PRIORITY, TEMPLATE, paramErrors, ruleText } from "./rule-templates";
import { SCOPE_REF, type RuleDraft, type RuleRefs } from "./rule-types";
import { parseYmd, shiftTimes, ymd } from "./util";
import { instOf } from "@/lib/scope";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;

export async function ruleRefs(programId: string): Promise<{ refs: RuleRefs; names: Record<string, string> }> {
  const [inst, roles, people, areas, cats, shifts] = await Promise.all([
    db.institution.findMany({ where: { ...instOf(programId), archivedAt: null }, orderBy: { name: "asc" } }),
    db.role.findMany({ where: { programId, archivedAt: null }, orderBy: { level: "asc" } }),
    peopleWithCurrentRoles(programId, { archivedAt: null }),
    db.area.findMany({ where: { institution: instOf(programId) }, include: { institution: true }, orderBy: [{ institutionId: "asc" }, { name: "asc" }] }),
    db.shiftCategory.findMany({ where: { programId }, orderBy: { sortOrder: "asc" } }),
    db.shift.findMany({ where: { programId, archivedAt: null }, include: { institution: true }, orderBy: [{ institutionId: "asc" }, { startMinute: "asc" }] }),
  ]);
  const refs: RuleRefs = {
    Institution: inst.map((i) => ({ value: i.id, label: `${i.shortCode} · ${i.name}` })),
    Role: roles.map((r) => ({ value: r.id, label: r.name })),
    Participant: people.map((p) => ({ value: p.id, label: `${p.lastName}, ${p.firstName}${p.roleId ? ` (${p.role.name})` : ""}` })),
    Area: areas.map((a) => ({ value: a.id, label: `${a.institution.shortCode} · ${a.name}` })),
    ShiftCategory: cats.map((c) => ({ value: c.id, label: c.name })),
    Shift: shifts.map((s) => ({ value: s.id, label: `${s.institution.shortCode} · ${s.name} (${shiftTimes(s.startMinute, s.durationMinutes)})` })),
  };
  const names: Record<string, string> = {
    ...Object.fromEntries(inst.map((i) => [i.id, i.name])), ...Object.fromEntries(roles.map((r) => [r.id, r.name])),
    ...Object.fromEntries(people.map((p) => [p.id, `${p.firstName} ${p.lastName}`])), ...Object.fromEntries(areas.map((a) => [a.id, a.name])),
    ...Object.fromEntries(cats.map((c) => [c.id, c.name])), ...Object.fromEntries(shifts.map((s) => [s.id, s.name])),
  };
  return { refs, names };
}

/** Typed values out of whatever the form sent: numbers as numbers, blanks dropped. */
export function cleanParams(template: string, raw: Record<string, Any>): Record<string, Any> {
  const props = TEMPLATE[template]?.params?.properties ?? {};
  const out: Record<string, Any> = {};
  for (const [k, schema] of Object.entries<Any>(props)) {
    const v = raw?.[k];
    if (schema.$ref) { if (v && typeof v === "object") out[k] = cleanMatch(v); continue; }
    if (schema.oneOf) {                                                   // sequence.first: an event, or a shift filter
      if (v?.event) out[k] = { event: String(v.event) };
      else if (v?.match && typeof v.match === "object") out[k] = { match: cleanMatch(v.match) };
      continue;
    }
    if (schema.type === "boolean") { out[k] = v === true || v === "true"; continue; }
    if (v === undefined || v === null || v === "") continue;
    if (schema.type === "array") { if (Array.isArray(v) && v.length) out[k] = schema.items?.type === "integer" ? v.map(Number).sort((a: number, b: number) => a - b) : v.map(String); continue; }
    out[k] = schema.type === "integer" || schema.type === "number" ? Number(v) : String(v);
  }
  return out;
}

/** A shift filter as the general rules use it: only known keys, nothing empty. */
export function cleanMatch(m: Record<string, Any>): Record<string, Any> {
  const o: Record<string, Any> = {};
  for (const k of ["category_ids", "institution_ids", "shift_ids"]) if (Array.isArray(m[k]) && m[k].length) o[k] = [...new Set(m[k].map(String))];
  if (Array.isArray(m.weekdays) && m.weekdays.length) o.weekdays = [...new Set(m.weekdays.map(Number))].sort();
  for (const k of ["nights", "weekend"]) if (m[k] === true || m[k] === false) o[k] = m[k];
  for (const k of ["start_from", "start_to"]) if (typeof m[k] === "string" && m[k]) o[k] = m[k];
  for (const k of ["min_hours", "max_hours"]) if (m[k] !== undefined && m[k] !== null && m[k] !== "" && Number(m[k]) > 0) o[k] = Number(m[k]);
  return o;
}

type TargetRow = { institutionId: string | null; roleId: string | null; participantId: string | null };
export const targetId = (t: TargetRow) => (t.institutionId ?? t.roleId ?? t.participantId)!;

export function rowToDraft(r: Any): RuleDraft {
  return {
    scope: r.scope, targetIds: (r.targets ?? []).map(targetId), template: r.template, params: r.params ?? {},
    level: r.level, weight: r.weight == null ? "5" : String(r.weight), priority: r.priority == null ? "9" : String(r.priority),
    activeFrom: ymd(r.activeFrom), activeTo: ymd(r.activeTo), notes: r.notes ?? "", enabled: r.enabled, needsReview: r.needsReview,
    originalText: r.originalText ?? "", source: r.source,
  };
}

/** "Whole program", or the names of what it applies to. */
export function targetText(r: { scope: string; targets?: TargetRow[] }, names: Record<string, string>): string {
  if (r.scope === "PROGRAM") return "Whole program";
  const got = (r.targets ?? []).map((t) => names[targetId(t)] ?? "?");
  return got.length ? got.join(", ") : "Nobody chosen yet";
}

/** The RuleTarget rows for a validated rule. */
export const targetRows = (scope: string, ids: string[]) =>
  scope === "PROGRAM" ? [] : ids.map((id) => ({ institutionId: scope === "INSTITUTION" ? id : null, roleId: scope === "ROLE" ? id : null, participantId: scope === "PARTICIPANT" ? id : null }));

/** The whole-program value of an ACGME limit, which rules for fewer people may only tighten. */
async function programLimit(programId: string, template: string, key: string): Promise<number | null> {
  const r = await db.rule.findFirst({ where: { programId, template, scope: "PROGRAM", level: "HARD", status: "PUBLISHED", enabled: true, archivedAt: null } });
  const v = (r?.params as Any)?.[key];
  return typeof v === "number" ? v : null;
}

export async function validateDraft(d: RuleDraft, programId: string, opts: { requireTargets?: boolean } = {}) {
  const errors: Record<string, string> = {};
  const t = TEMPLATE[d.template];
  if (!t) return { errors: { template: "Choose a rule template" }, data: null, targetIds: [] as string[] };
  if (!t.scopes.includes(d.scope)) errors.scope = `"${t.label}" can be set for: ${t.scopes.map((s) => ({ PROGRAM: "the whole program", INSTITUTION: "institutions", ROLE: "roles", PARTICIPANT: "participants" } as Any)[s]).join(", ")}`;
  if (!t.levels.includes(d.level)) errors.level = `"${t.label}" can only be ${t.levels.map((l) => l.toLowerCase()).join(" or ")}`;
  if (ACGME.has(d.template) && d.scope === "PROGRAM" && d.level !== "HARD") errors.level = "An ACGME limit for the whole program is always hard. Add a stricter rule for some people if you want a soft goal.";
  const { refs } = await ruleRefs(programId);
  const has = (ref: keyof RuleRefs, id: string) => refs[ref].some((o) => o.value === id);
  const ids = d.scope === "PROGRAM" ? [] : [...new Set(d.targetIds ?? [])];
  if (d.scope !== "PROGRAM") {
    const ref = SCOPE_REF[d.scope];
    if (ids.some((id) => !has(ref, id))) errors.targetIds = "One of those choices no longer exists";
    else if (!ids.length && opts.requireTargets !== false) errors.targetIds = `Choose at least one ${({ INSTITUTION: "institution", ROLE: "role", PARTICIPANT: "participant" } as Any)[d.scope]}`;
  }
  const params = cleanParams(d.template, d.params);
  const bad = paramErrors(d.template, params);
  if (bad) {
    const props = Object.keys(t.params.properties ?? {});
    const field = props.find((p) => bad.includes(p) || bad.includes(`'${p}'`));
    errors[field ? `params.${field}` : "params"] = field ? "Required, or not in the allowed range" : bad;
    if (!field) errors.params = bad;
  }
  for (const [k, schema] of Object.entries<Any>(t.params.properties ?? {})) {
    const ref = schema["x-ref"] ?? schema.items?.["x-ref"];
    if (!ref || params[k] === undefined) continue;
    for (const id of Array.isArray(params[k]) ? params[k] : [params[k]]) if (!has(ref, id)) errors[`params.${k}`] = "That choice no longer exists";
  }
  if (d.template === "count" || d.template === "sequence" || d.template === "share_of_shifts") {            // ids inside the shift filters
    const filters = d.template !== "sequence" ? [["params.match", params.match]] : [["params.then", params.then], ["params.first", params.first?.match]];
    for (const [key, m] of filters as [string, Any][]) {
      if (!m) continue;
      for (const [k, ref] of [["category_ids", "ShiftCategory"], ["institution_ids", "Institution"], ["shift_ids", "Shift"]] as const)
        if ((m[k] ?? []).some((id: string) => !has(ref, id))) errors[key] = "One of those shifts, types or places no longer exists";
    }
    if (d.template === "count" && params.unit !== "hours" && !Number.isInteger(Number(params.n))) errors["params.n"] = "A whole number";
  }
  if (d.template === "work_with" && d.scope === "PARTICIPANT" && ids.includes(params.participant_id)) errors["params.participant_id"] = "Choose a different person";
  if (d.template === "site_by_days" && params.first_institution_id && params.first_institution_id === params.then_institution_id) errors["params.then_institution_id"] = "Choose two different institutions";
  if (d.template === "balance_areas" && params.area_a && params.area_a === params.area_b) errors["params.area_b"] = "Choose two different areas";
  if (d.template === "weekends_per_interval" && params.max < params.min) errors["params.max"] = "Must be at least the minimum";
  if (d.template === "unavailable" && !Object.keys(params).length && !d.activeFrom && !d.activeTo) errors.params = "Say what they cannot work: pick days, a time window, shift types or places, or set active dates.";
  if (ACGME.has(d.template) && d.scope !== "PROGRAM" && !errors["params.hours"] && !errors["params.ratio"]) {     // only ever stricter
    if (d.template === "max_hours_rolling_week") {
      const top = await programLimit(programId, d.template, "hours");
      if (top !== null && params.hours > top) errors["params.hours"] = `The program's ACGME limit is ${top} hours; a rule for fewer people can only be lower`;
    }
    if (d.template === "rest_equal_to_shift_length") {
      const low = await programLimit(programId, d.template, "ratio");
      if (low !== null && params.ratio < low) errors["params.ratio"] = `The program's rule is ${low} x the shift length; a rule for fewer people can only be higher`;
    }
  }
  const from = d.activeFrom ? parseYmd(d.activeFrom) : null, to = d.activeTo ? parseYmd(d.activeTo) : null;
  if (from && to && to < from) errors.activeTo = "Must be on or after the first date";
  let weight: number | null = null, priority: number | null = null;
  if (d.level === "SOFT") {
    weight = Number(d.weight); priority = d.priority === "" ? null : Number(d.priority);
    if (!Number.isInteger(weight) || weight < 1 || weight > 10) errors.weight = "Weight is a whole number from 1 to 10";
    if (priority === null) errors.priority = "Give a soft rule a priority: 1 is worked on first";
    else if (!Number.isInteger(priority) || priority < 1 || priority > 99) errors.priority = "Priority is a whole number, 1 = first";
  }
  const data = {
    scope: d.scope, template: d.template, params, level: d.level, weight, priority,
    activeFrom: from, activeTo: to, notes: d.notes.trim() || null, enabled: d.enabled, needsReview: d.needsReview,
  };
  return { errors, data, targetIds: ids };
}

/** What the plain-English readers may know about the program: names and ids only. */
export async function interpreterContext(programId: string) {
  const [people, roles, inst, cats, shifts, academic] = await Promise.all([
    peopleWithCurrentRoles(programId, { archivedAt: null }), db.role.findMany({ where: { programId, archivedAt: null } }),
    db.institution.findMany({ where: { ...instOf(programId), archivedAt: null } }), db.shiftCategory.findMany({ where: { programId } }),
    db.shift.findMany({ where: { programId, archivedAt: null }, include: { institution: true } }),
    db.academicDay.findMany({ where: { ...academicDaysOf(programId), participantId: null }, select: { name: true } }),
  ]);
  return {
    academicDays: [...new Set(academic.map((a) => a.name))],
    shifts: shifts.map((x) => ({ id: x.id, name: x.name, institution: x.institution.shortCode })),
    today: new Date().toISOString().slice(0, 10),
    participants: people.map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}`, lastName: p.lastName, roleId: p.roleId })),
    roles: roles.map((r) => ({ id: r.id, name: r.name })), institutions: inst.map((i) => ({ id: i.id, name: i.name, shortCode: i.shortCode })),
    categories: cats.map((c) => ({ id: c.id, name: c.name, isNight: c.isNight })),
  };
}

/** The program's published soft rules in priority order (plus requests off), as short lines for the form and the AI. */
export async function softGoals(programId: string): Promise<{ priority: number; label: string }[]> {
  const rules = await db.rule.findMany({ where: { programId, level: "SOFT", status: "PUBLISHED", enabled: true, archivedAt: null }, include: { targets: true } });
  const { names } = await ruleRefs(programId);
  const out = rules.map((r) => ({ priority: r.priority ?? 99, label: `${TEMPLATE[r.template]?.label ?? r.template}${r.scope === "PROGRAM" ? "" : ` (${targetText(r, names)})`}` }));
  out.push({ priority: REQUESTS_PRIORITY, label: "Requests off (from Time Off)" });
  return out.sort((a, b) => a.priority - b.priority || a.label.localeCompare(b.label));
}

/** A rule in words, made from the rule itself (never from the AI's text), so a misreading shows. Used to read back what
 *  the AI proposes and to show a saved rule. */
export function readBackOf(c: Pick<RuleDraft, "template" | "params" | "scope" | "targetIds" | "level" | "weight" | "priority" | "activeFrom" | "activeTo">, names: Record<string, string>): string {
  const params = cleanParams(c.template, c.params);
  if (paramErrors(c.template, params)) return `(incomplete) ${TEMPLATE[c.template]?.label ?? c.template}`;
  const who = c.scope === "PROGRAM" ? "everyone" : c.targetIds.map((id) => names[id] ?? id).join(", ") || "nobody chosen yet";
  const when = c.activeFrom || c.activeTo ? `from ${c.activeFrom || "the start"} to ${c.activeTo || "no end date"}` : "ongoing";
  return `${ruleText(c.template, params, names)}. For ${who}. ${c.level === "HARD" ? "Hard: never broken" : `Soft: a goal, priority ${c.priority}, weight ${c.weight}`}. ${when.charAt(0).toUpperCase() + when.slice(1)}.`;
}
