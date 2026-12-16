// "Other restrictions": plain English -> a PROPOSED structured rule.
//
// The language model sits behind the RuleInterpreter interface so the provider can be swapped.
// With ANTHROPIC_API_KEY set, Claude answers (see lib/ai.ts); without it, or with AI_PROVIDER=mock,
// the keyword-based stand-in below does, which needs no network and no key.
// Whatever the provider returns is only ever a proposal: the admin edits and confirms it.
import { TEMPLATE, TEMPLATES } from "./rule-templates";
import { aiConfigured, aiLabel, askForTool, contextBlock } from "./ai";

export type Named = { id: string; name: string };
export type InterpreterContext = {
  today: string; // YYYY-MM-DD
  participants: (Named & { lastName: string; roleId: string | null })[];
  roles: Named[];
  institutions: (Named & { shortCode: string })[];
  categories: (Named & { isNight: boolean })[];
  shifts?: (Named & { institution: string })[];   // for rules that name particular shifts
  academicDays?: string[];                         // names, for rules that count an academic day as a day worked
};
export type Proposal = {
  template: string;
  params: Record<string, unknown>;
  scope: "PROGRAM" | "INSTITUTION" | "ROLE" | "PARTICIPANT";
  targetIds: string[]; // the institutions, roles or participants (by the scope); empty for the whole program
  level: "HARD" | "SOFT";
  weight: number | null;
  activeFrom: string | null;
  activeTo: string | null;
  notes: string;
  needsReview: boolean; // true when the text could not be mapped to a template
  explanation: string[]; // how the text was read, shown next to the original
};
export interface RuleInterpreter {
  readonly name: string;
  interpret(text: string, ctx: InterpreterContext): Promise<Proposal>;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAYS: [RegExp, number[], string][] = [
  [/\bweekends?\b/, [5, 6], "weekends"], [/\bweekdays?\b/, [0, 1, 2, 3, 4], "weekdays"],
  [/\bmon(days?)?\b/, [0], "Mondays"], [/\btue(s|sdays?)?\b/, [1], "Tuesdays"], [/\bwed(nesdays?)?\b/, [2], "Wednesdays"], [/\bthu(r|rs|rsdays?)?\b/, [3], "Thursdays"],
  [/\bfri(days?)?\b/, [4], "Fridays"], [/\bsat(urdays?)?\b/, [5], "Saturdays"], [/\bsun(days?)?\b/, [6], "Sundays"],
];
const WORDS: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, six: 6, seven: 7, eight: 8, ten: 10, fourteen: 14 };
const pad = (n: number) => String(n).padStart(2, "0");
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** "Jan-Mar", "from Jan 10 to Jan 24", "until March 3", "in February" -> a date range in the coming year. */
function dateRange(t: string, today: string): { from: string | null; to: string | null; read: string } | null {
  const m = [...t.matchAll(/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(?:\s+(\d{1,2})(?:st|nd|rd|th)?)?(?:\s*(?:-|–|to|through|thru)\s*(\d{1,2})(?:st|nd|rd|th)?\b(?!\s*(?:am|pm|:)))?/g)];
  if (!m.length) return null;
  const year0 = Number(today.slice(0, 4));
  const lastDay = (y: number, mo: number) => new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
  const a = m[0], b = m[1];
  const mo1 = MONTHS.indexOf(a[1]), mo2 = b ? MONTHS.indexOf(b[1]) : mo1;
  let y1 = year0;
  const endDay = (y: number) => (b ? (b[2] ? Number(b[2]) : lastDay(y, mo2)) : a[3] ? Number(a[3]) : a[2] ? Number(a[2]) : lastDay(y, mo2));
  let y2 = mo2 < mo1 ? y1 + 1 : y1;
  if (`${y2}-${pad(mo2 + 1)}-${pad(endDay(y2))}` < today) { y1 += 1; y2 += 1; } // already past: they mean next year
  const from = `${y1}-${pad(mo1 + 1)}-${pad(a[2] ? Number(a[2]) : 1)}`, to = `${y2}-${pad(mo2 + 1)}-${pad(endDay(y2))}`;
  const until = /\b(until|through|thru|till)\b/.test(t.slice(Math.max(0, a.index! - 12), a.index!)) && !b && !a[3];
  const starting = /\b(starting|from|after|beginning)\b/.test(t.slice(Math.max(0, a.index! - 12), a.index!)) && !b && !a[3];
  if (until) return { from: null, to, read: `until ${to}` };
  if (starting) return { from, to: null, read: `from ${from}` };
  return { from, to, read: `${from} to ${to}` };
}

export class MockRuleInterpreter implements RuleInterpreter {
  readonly name = "keyword stand-in (built in)";

  async interpret(text: string, ctx: InterpreterContext): Promise<Proposal> {
    const t = " " + text.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ") + " ";
    const why: string[] = [];
    const people = ctx.participants.filter((p) => new RegExp(`\\b${esc(p.lastName.toLowerCase())}\\b`).test(t))
      .sort((a, b) => t.indexOf(a.lastName.toLowerCase()) - t.indexOf(b.lastName.toLowerCase()));
    const roleList = ctx.roles.filter((r) => new RegExp(`\\b${esc(r.name.toLowerCase()).replace(/[-\s]+/g, "[-\\s]?")}s?\\b`).test(t));
    if (!roleList.length && /\binterns?\b/.test(t)) roleList.push(...ctx.roles.filter((r) => /\b(pgy-?1|intern)\b/i.test(r.name)));   // "interns" = first-years
    const role = roleList[0];
    const insts = ctx.institutions.filter((i) => new RegExp(`\\b(${esc(i.shortCode.toLowerCase())}|${esc(i.name.toLowerCase())}|${i.name.toLowerCase().split(/\s+/).filter((w) => w.length > 4 && w !== "hospital").map(esc).join("|") || "\\u0000"})\\b`).test(t));
    const cats = ctx.categories.filter((c) => (c.isNight && /\b(overnights?|nights?)\b/.test(t)) || new RegExp(`\\b${esc(c.name.toLowerCase())}s?( shifts?)?\\b`).test(t));
    const wd = [...new Set(DAYS.filter(([re]) => re.test(t)).flatMap(([, d]) => d))].sort();
    const dates = dateRange(t, ctx.today);
    const soft = /\b(prefer|prefers|preferred|preference|preferably|try|ideally|if possible|when possible|avoid|would like|rather not|where possible|aim|goal)\b/.test(t);
    const num = (re: RegExp) => { const m = re.exec(t); return m ? Number(m[m.length - 1]) : null; };
    const cap = "(?:no more than|not more than|(?:work )?more than|max(?:imum)?(?: of)?|at most|up to|limit(?:ed)? to)\\s+";

    const namedShifts = (ctx.shifts ?? []).filter((x) => new RegExp(`\\b${esc(x.name.toLowerCase())}s?\\b`).test(t));
    const weekdayNights = /\b(\d+|one|a single|two|three)\s+(?:mon|tues?|wednes|thurs?|fri|satur|sun)(?:day)?s?\s+(?:night|overnight)s?\b/.exec(t);
    let template = "custom";
    let params: Record<string, unknown> = { text: text.trim() };
    let other: string | null = null;
    const negWith = /\b(not|never|n't|shouldn't|should not|must not|cannot|can't|avoid)\b[^.]{0,40}\b(with|alongside|same shift as|together)\b/.test(t);
    const posWith = /\b(must|should|always|needs? to|has to)\b[^.]{0,40}\b(with|alongside|together)\b/.test(t);
    let n: number | null;
    if (people.length >= 2 && (negWith || posWith)) {
      template = "work_with"; other = people[1].id; params = { participant_id: people[1].id, together: !negWith };
      why.push(`Read as: ${people[0].name} ${negWith ? "must not" : "must"} be on shift with ${people[1].name}.`);
    } else if (namedShifts.length && /\b(staff|fill|cover)\b/.test(t) && /\b(as often as|when(?:ever)? (?:you )?can|when possible|if possible|whenever possible|surplus|optional|extra)\b/.test(t)) {
      template = "fill_optional_places"; params = { shift_ids: namedShifts.map((x) => x.id) };
      why.push(`Read as: fill the places above the minimum on ${namedShifts.map((x) => x.name).join(", ")} when people have room. This kind of rule is always a goal (soft) and never leaves a required place open.`);
    } else if (/\bweekends?\b/.test(t) && /\boff\b/.test(t) && /\b(calendar|whole|full|entire|saturday and sunday|sat(?:urday)? ?(?:&|and|\/) ?sun(?:day)?)\b/.test(t)) {
      const w = /\b(\d+|one|a|two|three)\s+(?:full |whole |entire )?(?:calendar )?weekends?\b/.exec(t)?.[1];
      const nW = !w ? 1 : /^\d+$/.test(w) ? Number(w) : WORDS[w] ?? 1;
      template = "calendar_weekend_off"; params = { n: Math.min(4, Math.max(1, nW)) };
      why.push(`Read as at least ${params.n} whole weekend(s) off per interval: Saturday and Sunday both free from midnight to midnight, no shift or academic time. This kind of rule is always a goal (soft).`);
    } else if (weekdayNights && wd.length && (new RegExp(cap).test(t) || /\b(only|just|maximum|max|at most)\b/.test(t))) {
      const w = weekdayNights[1];
      const nN = /^\d+$/.test(w) ? Number(w) : w === "a single" ? 1 : WORDS[w] ?? 1;
      const vac = /\bvacation\b/.test(t);
      template = "count"; params = { match: { nights: true, weekdays: wd }, op: "max", n: nN, unit: "shifts", per: "window", ...(vac ? { only_with_vacation: true } : {}) };
      why.push(`Read as at most ${nN} night shift(s) on ${DAYS.filter(([re]) => re.test(t)).map(([, , l]) => l).join(", ")} per interval (a night belongs to the day it starts)${vac ? ", only for people with approved vacation during the interval (not other time off)" : ""}.`);
    } else if (/\b(?:full |whole |entire )?calendar days? off\b|\bfull days? off\b|\bmidnight to midnight\b/.test(t)) {
      const word = (w: string | undefined, d: number) => (!w ? d : /^\d+$/.test(w) ? Number(w) : WORDS[w] ?? d);
      const nOff = word(/\b(\d+|one|a|two|three)\s+(?:full |whole |entire )?(?:calendar )?days? off\b/.exec(t)?.[1], 1);
      const span = word(/\b(?:every|each|any|per)\s+(?:rolling\s+)?(\d+|seven|six|eight|ten|fourteen)[- ]?(?:rolling\s+)?days?\b|\b(\d+|seven)[- ]day (?:rolling )?(?:period|window|span)/.exec(t)?.slice(1).find(Boolean), 7);
      template = "calendar_day_off"; params = { n: Math.min(3, Math.max(1, nOff)), days: Math.min(14, Math.max(2, span)) };
      why.push(`Read as at least ${params.n} full calendar day(s) off, midnight to midnight, in every ${params.days} days in a row. This kind of rule is always a goal (soft).`);
    } else if ((n = num(new RegExp("(?:" + cap + "|only\\s+|just\\s+)(\\d+)\\s+(?:mon|tues?|wednes|thurs?|fri|satur|sun)(?:day)?s?\\s+(?:night|overnight)s?"))) !== null && wd.length) {
      template = "count"; params = { match: { nights: true, weekdays: wd }, op: "max", n, unit: "shifts", per: "window" };
      why.push(`Read as at most ${n} night shift(s) on ${DAYS.filter(([re]) => re.test(t)).map(([, , l]) => l).join(", ")} per interval (a night belongs to the day it starts).`);
    } else if ((n = num(/at least\s+(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|h)\b[^.]{0,30}\b(?:off|between|rest)/)) !== null) {
      template = "min_hours_off_between_shifts"; params = { hours: n }; why.push(`Read "${n} hours" as the minimum time off between shifts.`);
    } else if ((n = num(new RegExp(cap + "(\\d+)\\s+(?:consecutive nights?|nights? in a row)"))) !== null) {
      template = "max_nights_in_a_row"; params = { n }; why.push(`Read as at most ${n} nights in a row.`);
    } else if ((n = num(new RegExp(cap + "(\\d+)\\s+(?:consecutive (?:shifts?|days?)|(?:shifts?|days?) in a row)"))) !== null) {
      template = "max_consecutive_shifts"; params = { n }; why.push(`Read as at most ${n} consecutive shifts.`);
    } else if ((n = num(new RegExp(cap + "(\\d+)\\s+(?:night|overnight)s?"))) !== null) {
      template = "max_nights_per_interval"; params = { n }; why.push(`Read as at most ${n} night shifts per interval.`);
    } else if ((n = num(new RegExp(cap + "(\\d+)\\s+weekends?"))) !== null) {
      template = "weekends_per_interval"; params = { min: 0, max: n }; why.push(`Read as at most ${n} weekends per interval.`);
    } else if ((n = num(new RegExp(cap + "(\\d+)\\s+shifts?\\s+(?:(?:per|a|each|every|in a)\\s+week|in (?:any|a|each) (?:7|seven)[- ]days?)"))) !== null) {
      template = "max_shifts_per_week"; params = { n }; why.push(`Read as at most ${n} shifts per week.`);
    } else if ((n = num(new RegExp(cap + "(\\d+)\\s+shifts?"))) !== null) {
      template = "max_shifts_per_interval"; params = { n }; why.push(`Read as at most ${n} shifts per interval.`);
    } else if (/\b(can't|cannot|can not|unavailable|not available|unable|no |never|off|shouldn't|should not|must not|avoid|rather not|prefer not|not work|doesn't work|does not work)\b/.test(t)
      && (cats.length || insts.length || wd.length || dates)) {
      template = "unavailable"; params = {};
      if (cats.length) { params.category_ids = cats.map((c) => c.id); why.push(`Read the shift type as: ${cats.map((c) => c.name).join(", ")}.`); }
      if (insts.length) { params.institution_ids = insts.map((i) => i.id); why.push(`Read the place as: ${insts.map((i) => i.name).join(", ")}.`); }
      if (wd.length) { params.weekdays = wd; why.push(`Read the days as: ${DAYS.filter(([re]) => re.test(t)).map(([, , l]) => l).join(", ")}.`); }
    }
    const who = people[0] ?? null;
    // everyone named is a target, except the other person in a "work with" rule
    const named = template === "work_with" ? [people[0]] : people;
    if (who) why.unshift(`Recognised ${named.map((p) => p.name).join(", ")}.`);
    else if (role) why.unshift(`Recognised the role${roleList.length > 1 ? "s" : ""} ${roleList.map((r) => r.name).join(", ")}.`);
    if (dates && template !== "custom") why.push(`Read the dates as ${dates.read}.`);
    const tpl = TEMPLATE[template];
    let scope: Proposal["scope"] = who ? "PARTICIPANT" : role ? "ROLE" : "PROGRAM";
    if (!tpl.scopes.includes(scope)) { why.push(`This kind of rule cannot be set for ${scope === "ROLE" ? "roles" : "participants"}; proposed for the whole program instead.`); scope = tpl.scopes.includes("PROGRAM") ? "PROGRAM" : (tpl.scopes[0] as Proposal["scope"]); }
    let level: Proposal["level"] = soft ? "SOFT" : "HARD";
    if (!tpl.levels.includes(level)) level = tpl.levels[0] as Proposal["level"];
    const unmapped = template === "custom";
    if (unmapped) { level = "SOFT"; why.push("Could not match this to a rule template. It will be kept as a custom rule, flagged for manual review, and never enforced automatically."); }
    else why.push(soft ? "Wording such as \"prefer\" or \"try\" suggests a soft rule." : "No softening words, so proposed as a hard rule.");
    void other;
    return {
      template, params, scope, level, weight: level === "SOFT" ? (/\b(strong|strongly|really|very|high priority|highly)\b/.test(t) ? 8 : 5) : null,
      targetIds: scope === "PARTICIPANT" ? named.map((p) => p.id) : scope === "ROLE" ? roleList.map((r) => r.id) : [],
      activeFrom: unmapped ? null : dates?.from ?? null, activeTo: unmapped ? null : dates?.to ?? null,
      notes: "", needsReview: unmapped, explanation: why,
    };
  }
}

// ───────────────────────────── Claude ─────────────────────────────
export class ClaudeRuleInterpreter implements RuleInterpreter {
  get name() { return aiLabel(); }

  async interpret(text: string, ctx: InterpreterContext): Promise<Proposal> {
    const templates = TEMPLATES.map((t) => ({ key: t.key, label: t.label, sentence: t.sentence, scopes: t.scopes, levels: t.levels, params: t.params }));
    const out = await askForTool<Proposal>({
      system: [
        "You turn a residency program administrator's plain-English scheduling restriction into ONE structured rule for an emergency medicine scheduling app.",
        "Choose the template that matches the meaning exactly. Use only ids from the lists given. Parameters must match that template's JSON schema.",
        "scope: PROGRAM (everyone), INSTITUTION, ROLE or PARTICIPANT, and it must be one the template allows. targetIds: the ids of every institution, role or participant (matching the scope) it applies to; [] for PROGRAM.",
        "level: HARD when the wording is absolute (must, cannot, never); SOFT for preferences (prefer, try, avoid, ideally), with weight 1-10.",
        "Dates are YYYY-MM-DD; a month range with no year means the next such range from today.",
        "If nothing fits, use template \"custom\" with params {\"text\": <the original text>}, level SOFT and needsReview true. Never invent people, roles or places.",
        "explanation: short plain sentences saying how you read the text, for the administrator to check.",
      ].join("\n"),
      user: `${contextBlock({ today: ctx.today, roles: ctx.roles, institutions: ctx.institutions, categories: ctx.categories, participants: ctx.participants })}\n\nTemplates:\n${JSON.stringify(templates)}\n\nRestriction:\n${text}`,
      tool: { name: "propose_rule", description: "The one rule the restriction describes.", input_schema: {
        type: "object", required: ["template", "params", "scope", "level", "needsReview", "explanation"],
        properties: {
          template: { type: "string", enum: TEMPLATES.map((t) => t.key) }, params: { type: "object" },
          scope: { type: "string", enum: ["PROGRAM", "INSTITUTION", "ROLE", "PARTICIPANT"] },
          targetIds: { type: "array", items: { type: "string" } },
          level: { type: "string", enum: ["HARD", "SOFT"] }, weight: { type: ["integer", "null"], minimum: 1, maximum: 10 },
          activeFrom: { type: ["string", "null"] }, activeTo: { type: ["string", "null"] }, notes: { type: "string" },
          needsReview: { type: "boolean" }, explanation: { type: "array", items: { type: "string" } },
        } } },
    });
    // keep only what exists in this program; anything else is cleared and flagged
    const ids = { p: new Set(ctx.participants.map((x) => x.id)), r: new Set(ctx.roles.map((x) => x.id)), i: new Set(ctx.institutions.map((x) => x.id)) };
    const tpl = TEMPLATE[out.template] ? out.template : "custom";
    const scope = (["PROGRAM", "INSTITUTION", "ROLE", "PARTICIPANT"] as const).includes(out.scope) && TEMPLATE[tpl].scopes.includes(out.scope) ? out.scope : "PROGRAM";
    const date = (d: unknown) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null);
    const p: Proposal = {
      template: tpl, params: tpl === "custom" ? { text: text.trim() } : (out.params ?? {}), scope,
      targetIds: scope === "PROGRAM" ? [] : [...new Set((Array.isArray(out.targetIds) ? out.targetIds : []).map(String))]
        .filter((id) => ({ PARTICIPANT: ids.p, ROLE: ids.r, INSTITUTION: ids.i } as Record<string, Set<string>>)[scope].has(id)),
      level: out.level === "SOFT" ? "SOFT" : "HARD", weight: out.level === "SOFT" ? Math.min(10, Math.max(1, Number(out.weight) || 5)) : null,
      activeFrom: date(out.activeFrom), activeTo: date(out.activeTo), notes: typeof out.notes === "string" ? out.notes.slice(0, 500) : "",
      needsReview: tpl === "custom" || !!out.needsReview, explanation: Array.isArray(out.explanation) ? out.explanation.map(String).slice(0, 12) : [],
    };
    if (!TEMPLATE[p.template].levels.includes(p.level)) p.level = TEMPLATE[p.template].levels[0] as Proposal["level"];
    if (scope !== out.scope || (scope !== "PROGRAM" && !p.targetIds.length)) { p.needsReview = true; p.explanation.push("Who this applies to needs checking."); }
    return p;
  }
}

/** Claude when a key is set (unless AI_PROVIDER=mock); otherwise the keyword stand-in. */
export function getRuleInterpreter(): RuleInterpreter {
  return aiConfigured() ? new ClaudeRuleInterpreter() : new MockRuleInterpreter();
}

/** Ask the chosen interpreter; if Claude fails, answer with the stand-in and say why. */
export async function interpretWithFallback(text: string, ctx: InterpreterContext): Promise<{ proposal: Proposal; interpreter: string; fellBack?: string }> {
  const it = getRuleInterpreter();
  try {
    return { proposal: await it.interpret(text, ctx), interpreter: it.name };
  } catch (e) {
    if (it instanceof MockRuleInterpreter) throw e;
    const mock = new MockRuleInterpreter();
    return { proposal: await mock.interpret(text, ctx), interpreter: mock.name, fellBack: (e as Error).message };
  }
}
