// The rule template library (rule-templates.json) and everything derived from it:
// parameter validation, the plain-English sentence, and whether the engine enforces a rule.
import Ajv2020 from "ajv/dist/2020";
import lib from "./rule-templates.json";
import { DOW } from "./util";
import { describeGeneral } from "./rule-words";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
export type Template = {
  key: string; group: string; label: string; sentence: string; scopes: string[]; levels: string[];
  solver: "enforced" | "stored"; enforcedScopes?: string[]; solverNote?: string; params: Any;
};
export const TEMPLATES = lib.templates as Template[];
export const TEMPLATE: Record<string, Template> = Object.fromEntries(TEMPLATES.map((t) => [t.key, t]));
export const SYSTEM_RULES = lib.systemRules as { template: string; level: "HARD" | "SOFT"; params: Any; weight?: number; priority?: number; enabled?: boolean }[];
export const REQUESTS_PRIORITY = lib.builtInPriorities.requests_off;

const ajv = new Ajv2020({ strict: false, allErrors: true });
const validators = Object.fromEntries(TEMPLATES.map((t) => [t.key, ajv.compile(t.params)]));

export function paramErrors(template: string, params: Any): string | null {
  const v = validators[template];
  if (!v) return "Unknown template";
  return v(params) ? null : (v.errors ?? []).map((e) => `${e.instancePath.replace(/^\//, "") || "parameters"} ${e.message}`).join("; ");
}

export const ACGME = new Set<string>((lib as Any).acgme ?? []);
export type EngineStatus = "enforced" | "stored only" | "needs review" | "draft" | "note only";
/** What the engine does with a rule. Only published rules reach it; a reviewed custom rule is kept as a note. */
export function engineStatus(r: { template: string; scope: string; level: string; needsReview: boolean; params: Any; status?: string }): { status: EngineStatus; note: string | null } {
  const t = TEMPLATE[r.template];
  if (!t) return { status: "needs review", note: "unknown template" };
  if (paramErrors(r.template, r.params)) return { status: "needs review", note: "invalid parameters" };
  if (r.needsReview) return { status: "needs review", note: t.solverNote ?? null };
  if (r.template === "custom") return { status: "note only", note: "Free text: shown on the compiled rules, never enforced." };
  if (r.status === "DRAFT") return { status: "draft", note: "Not published: the engine does not use it yet." };
  if (t.solver !== "enforced") return { status: "stored only", note: t.solverNote ?? null };
  return { status: "enforced", note: null };
}

/** names: id -> display name for anything a parameter can point at (categories, institutions, areas, roles, people, shifts). */
export function ruleText(template: string, params: Any, names: Record<string, string>): string {
  const t = TEMPLATE[template];
  if (!t) return template;
  const look = (v: Any): Any => (Array.isArray(v) ? v.map(look) : typeof v === "string" ? names[v] ?? v : v);
  const general = describeGeneral(template, params ?? {}, names);
  if (general !== null) return general;
  if (template === "work_with") {
    const b = look(params.participant_id ?? "?");
    return params.together ? `Only works when ${b} is also on (every shift overlaps one of ${b}'s)` : `Never on shift at the same time as ${b}`;
  }
  if (template === "max_days_in_a_row" && Array.isArray(params?.count_academic) && params.count_academic.length) {
    const a: string[] = params.count_academic;
    const list = a.length === 1 ? a[0] : `${a.slice(0, -1).join(", ")} and ${a[a.length - 1]}`;
    return `${t.sentence.replace("{n}", String(params.n ?? "?"))}. ${list} ${a.length === 1 ? "counts" : "count"} as a day worked for everyone who attends, unless they worked a night shift the day before`;
  }
  if (template === "unavailable") {
    const parts: string[] = [];
    if (params.category_ids?.length) parts.push(params.category_ids.map(look).join("/") + " shifts");
    if (params.institution_ids?.length) parts.push("at " + params.institution_ids.map(look).join(", "));
    if (params.weekdays) parts.push("on " + params.weekdays.map((d: number) => DOW[d]).join(", "));
    if (params.start) parts.push(`from ${params.start} for ${+params.hours}h`);
    return "Cannot work " + (parts.length ? parts.join(" ") : "at all");
  }
  return t.sentence.replace(/\{(\w+)\}/g, (_, k) => {
    if (k === "together") return params.together ? "Must" : "Must not";
    const v = params[k];
    return v === undefined || v === null ? "?" : String(look(v));
  });
}
