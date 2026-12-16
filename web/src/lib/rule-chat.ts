// A conversation with Claude about one rule: what it means, whether it should be hard or soft, who it should apply
// to, and changes to it. Claude answers in words and, when a change is wanted, proposes the whole revised rule; the
// form shows that proposal and nothing changes until the administrator applies it (and nothing is saved until they
// save). Without an AI key, the built-in keyword reader proposes a rule from the latest message instead.
import { aiConfigured, aiLabel, askForTool, contextBlock } from "./ai";
import { MockRuleInterpreter, type InterpreterContext } from "./rule-interpreter";
import { ACGME, TEMPLATE, TEMPLATES, paramErrors, ruleText } from "./rule-templates";
import type { RuleDraft, RuleScope } from "./rule-types";

export type ChatTurn = { role: "user" | "assistant"; content: string };
export type RuleChange = Pick<RuleDraft, "template" | "params" | "scope" | "targetIds" | "level" | "weight" | "priority" | "activeFrom" | "activeTo" | "notes">;
export type RuleChatAnswer = { reply: string; change: RuleChange | null; by: string; fellBack?: string; readBack?: string };

const SCOPES: RuleScope[] = ["PROGRAM", "INSTITUTION", "ROLE", "PARTICIPANT"];
const date = (d: unknown) => (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : "");

/** Keep only what exists in this program and what the template allows. */
export function cleanChange(raw: Record<string, unknown>, ctx: InterpreterContext): RuleChange | null {
  const template = typeof raw.template === "string" && TEMPLATE[raw.template] ? raw.template : null;
  if (!template) return null;
  const t = TEMPLATE[template];
  let scope = SCOPES.includes(raw.scope as RuleScope) && t.scopes.includes(raw.scope as string) ? (raw.scope as RuleScope) : (t.scopes[0] as RuleScope);
  const known: Record<string, Set<string>> = { PARTICIPANT: new Set(ctx.participants.map((x) => x.id)), ROLE: new Set(ctx.roles.map((x) => x.id)), INSTITUTION: new Set(ctx.institutions.map((x) => x.id)) };
  const targetIds = scope === "PROGRAM" ? [] : [...new Set((Array.isArray(raw.targetIds) ? raw.targetIds : []).map(String))].filter((id) => known[scope].has(id));
  if (scope !== "PROGRAM" && !targetIds.length && t.scopes.includes("PROGRAM") && !Array.isArray(raw.targetIds)) scope = "PROGRAM";
  let level = raw.level === "SOFT" ? "SOFT" as const : "HARD" as const;
  if (!t.levels.includes(level)) level = t.levels[0] as "HARD" | "SOFT";
  if (ACGME.has(template) && scope === "PROGRAM") level = "HARD";
  const params = (raw.params && typeof raw.params === "object" ? raw.params : {}) as Record<string, unknown>;
  const num = (v: unknown, lo: number, hi: number, d: number) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? String(Math.min(hi, Math.max(lo, n))) : String(d); };
  return {
    template, params: template === "custom" && !params.text ? { text: String(raw.notes ?? "") } : params, scope, targetIds, level,
    weight: num(raw.weight, 1, 10, 5), priority: num(raw.priority, 1, 99, 9),
    activeFrom: date(raw.activeFrom), activeTo: date(raw.activeTo), notes: typeof raw.notes === "string" ? raw.notes.slice(0, 500) : "",
  };
}

const describe = (d: RuleDraft, names: Record<string, string>) => {
  const t = TEMPLATE[d.template];
  if (!t) return "No template chosen yet.";
  const who = d.scope === "PROGRAM" ? "the whole program" : d.targetIds.map((id) => names[id] ?? id).join(", ") || `no ${d.scope.toLowerCase()} chosen yet`;
  return `${ruleText(d.template, d.params, names)}. Applies to ${who}. ${d.level === "HARD" ? "Hard (must never be broken)" : `Soft, priority ${d.priority}, weight ${d.weight}`}.`
    + (d.activeFrom || d.activeTo ? ` Active ${d.activeFrom || "…"} to ${d.activeTo || "…"}.` : " Ongoing (no dates).");
};

export async function ruleChat(opts: {
  history: ChatTurn[]; message: string; draft: RuleDraft; ctx: InterpreterContext; names: Record<string, string>;
  goals: { priority: number; label: string }[]; status: string; reviewReasons: string[];
  /** where the conversation is held, when that fixes who the rule is for (a role's own page, 16 Dec 2026) */
  focus?: string;
}): Promise<RuleChatAnswer> {
  const { draft, names } = opts;
  if (aiConfigured()) {
    try {
      const templates = TEMPLATES.map((t) => ({ key: t.key, label: t.label, sentence: t.sentence, scopes: t.scopes, levels: t.levels, params: t.params, note: t.solverNote }));
      const system = [
        "You help the administrator of an emergency medicine residency scheduling program think through ONE scheduling rule in the app Cadence, in a short conversation.",
        "How rules work in Cadence:",
        "- A rule is one template with typed parameters. It applies to the whole program, or to one or more institutions, roles or participants (scope + targetIds). An institution rule applies to the people assigned there in the interval.",
        "- HARD rules are never broken by the engine. SOFT rules are goals worked through in strict priority order (1 first); weight 1-10 ranks rules inside the same priority. A soft rule must have a priority.",
        "- When several rules of the same kind apply to one person, the one set most specifically for them wins (participant over role over institution over program); between equally specific rules the stricter wins.",
        "- The three ACGME limits (max hours in 7 days, one day off in 7, rest equal to shift length) are always hard for the whole program; rules for fewer people can only make them stricter.",
        "- activeFrom/activeTo (YYYY-MM-DD) limit when it applies; both empty means ongoing.",
        "- Rules are saved as drafts and an administrator publishes them; only published rules reach the engine.",
        "- 'work_with' is a rule about two people (scope PARTICIPANT; targetIds = the first person or people, params.participant_id = the second): together false = never on shifts that overlap in time; together true = every shift of the first person overlaps a shift of the second. Hard or soft. Use it for 'X and Y should not work together', 'pair X with Y'. 'required_headcount' is stored but not enforced yet. 'custom' is free text, never enforced.",
        "- Two general building blocks cover rules no specific template fits: 'count' (at most / at least n of the shifts that match a filter, counted as shifts, hours, or the weeks/weekends/days that have one (periods_on) or have none (periods_off); per the whole interval (window), any `days` days in a row (rolling), each week Mon-Sun, each weekend or each day) and 'sequence' (no shift matching `then` within `within` days after/before a shift matching first.match, or an event: vacation, academic, time_off, request_off). A filter can limit by category_ids, institution_ids, shift_ids, nights true/false, weekdays (0=Mon..6=Sun, of the day the shift belongs to), weekend true/false, start_from/start_to (clock times of the start, may wrap past midnight) and min_hours/max_hours. Empty filter = every shift.",
        "- Prefer a specific template when it fits exactly; otherwise use count or sequence. Use 'custom' only when nothing can count it, and say so plainly.",
        "The administrator describes rules in their own words; they do not pick templates and need not hear template names. Your job is to turn what they say into an exact rule the engine can count. Before proposing, make sure you know: what is counted or forbidden, the number, who it applies to, hard or soft (and for soft, how important), and any dates. If any of these is unclear and you cannot assume it sensibly, ask ONE short question (offer the likely choices) and leave change out. When you can assume sensibly (for example the whole program, ongoing), say what you assumed.",
        "Never claim a rule can be enforced if the templates cannot express it: say what you can enforce instead.",
        "Answer in plain, brief sentences, the way a colleague would.",
        "If the administrator asks for a change, or your answer recommends one they agree with, set change to the WHOLE revised rule (every field), using only ids from the lists given. Otherwise leave change out.",
        "Never invent people, roles, places or shifts.",
        ...(opts.focus ? [opts.focus] : []),
      ].join("\n");
      const ctxText = `${contextBlock({ today: opts.ctx.today, roles: opts.ctx.roles, institutions: opts.ctx.institutions, categories: opts.ctx.categories, participants: opts.ctx.participants })}
Shifts (id: name @ institution): ${(opts.ctx.shifts ?? []).map((x) => `${x.id}: ${x.name} @ ${x.institution}`).join("; ")}
Academic days (names): ${(opts.ctx.academicDays ?? []).join("; ") || "none"}

Templates:
${JSON.stringify(templates)}

Soft goals already in the program, by priority:
${opts.goals.map((g) => `  ${g.priority}: ${g.label}`).join("\n") || "  (none)"}

The rule as it stands in the form (status: ${opts.status}):
${JSON.stringify({ template: draft.template, params: draft.params, scope: draft.scope, targetIds: draft.targetIds, level: draft.level, weight: draft.weight, priority: draft.priority, activeFrom: draft.activeFrom, activeTo: draft.activeTo, notes: draft.notes })}
Reads as: ${describe(draft, names)}
${draft.originalText ? `The administrator's original wording: "${draft.originalText}"` : ""}
${opts.reviewReasons.length ? `It is flagged for review because: ${opts.reviewReasons.join(" ")}` : ""}`;
      const messages: ChatTurn[] = [
        { role: "user", content: ctxText + "\n\n(The conversation about this rule follows.)" },
        { role: "assistant", content: "Understood. What would you like to know or change about this rule?" },
        ...opts.history.slice(-12), { role: "user", content: opts.message },
      ];
      const out = await askForTool<{ reply: string; change?: Record<string, unknown> }>({
        system, messages, maxTokens: 1500,
        tool: { name: "answer", description: "Your reply, and the whole revised rule if a change is proposed.", input_schema: {
          type: "object", required: ["reply"], properties: {
            reply: { type: "string" },
            change: { type: "object", properties: {
              template: { type: "string", enum: TEMPLATES.map((t) => t.key) }, params: { type: "object" },
              scope: { type: "string", enum: SCOPES }, targetIds: { type: "array", items: { type: "string" } },
              level: { type: "string", enum: ["HARD", "SOFT"] }, weight: { type: ["integer", "null"] }, priority: { type: ["integer", "null"] },
              activeFrom: { type: ["string", "null"] }, activeTo: { type: ["string", "null"] }, notes: { type: "string" },
            } },
          } } },
      });
      const change = out.change ? cleanChange(out.change, opts.ctx) : null;
      return { reply: String(out.reply ?? "").slice(0, 3000) || "(no answer)", change, by: aiLabel() };
    } catch (e) {
      const fb = await keywordAnswer(opts);
      return { ...fb, fellBack: (e as Error).message };
    }
  }
  return keywordAnswer(opts);
}

/** No AI: read the latest message as a rule, if it looks like one; otherwise explain the rule as it stands. */
async function keywordAnswer(opts: Parameters<typeof ruleChat>[0]): Promise<RuleChatAnswer> {
  const by = "keyword stand-in (no AI key set)";
  const p = await new MockRuleInterpreter().interpret(opts.message, opts.ctx);
  const d = opts.draft;
  if (p.template !== "custom") {
    const change = cleanChange({ ...p, weight: p.weight ?? d.weight, priority: d.priority, notes: d.notes } as unknown as Record<string, unknown>, opts.ctx);
    return { by, change, reply: `I read that as a rule: ${p.explanation.join(" ")} Check the rule as it is read back, and say what to change if it is not what you meant.` };
  }
  const lvl = /\b(soft|hard|priority|weight)\b/i.test(opts.message);
  const reply = [
    !d.template ? "Without an AI key I can only read rules from sentences, and I could not read that one as a rule the engine can count. Try saying it as a limit (at most / at least / no … before …), or fill in the form yourself." : `Without an AI key I can only read rules from sentences, not hold a conversation. As it stands: ${describe(d, opts.names)}`,
    lvl ? "Hard means the engine never breaks it. Soft means it is a goal: priority 1 is worked on first, and weight ranks rules that share a priority." : "",
    opts.reviewReasons.length ? `It needs review because: ${opts.reviewReasons.join(" ")}` : "",
    paramErrors(d.template, d.params) ? "Some of its fields are not filled in yet." : "",
  ].filter(Boolean).join(" ");
  return { by, change: null, reply };
}
