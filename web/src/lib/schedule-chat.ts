// A conversation with the AI about a finished schedule: the administrator asks for a fix or an improvement, the AI
// turns it into a plan the engine can carry out (people kept off or put on particular shifts, and goals to work on
// first), and asks WHY. The reason is kept: it is turned into a proposed rule (so later runs get it right without being
// asked) and it is given to the AI in later conversations. The plan always runs through the engine, so every hard rule
// still holds in the result; the AI never edits a schedule itself.
import { aiConfigured, aiLabel, askForTool } from "./ai";
import { cleanChange, type RuleChange } from "./rule-chat";
import { MockRuleInterpreter, type InterpreterContext } from "./rule-interpreter";
import { TEMPLATES } from "./rule-templates";
import { GOALS } from "./schedule-view";

export type PlanAction = { type: "keep_off" | "assign"; resident: string; day: number; ref?: string | null; name?: string };
export type Plan = { summary: string; actions: PlanAction[]; focus: string[] };
export type ChatReply = { reply: string; plan: Plan | null; rule: RuleChange | null; askWhy: boolean; by: string; fellBack?: string };
export type ScheduleContext = {
  ai: InterpreterContext;
  days: string[];                                            // "Mon 1/4" by day index
  people: { id: string; name: string; role: string; shifts: number; min: number; max: number; line: string }[];
  slots: { day: number; ref: string | null; name: string; code: string }[];
  goals: { stage: string; label: string; score: number }[];
  problems: string[];                                        // hard rules broken, open shifts
  pastReasons: string[];                                     // why earlier changes were asked for, newest first
  rules: string[];                                           // the rules in force, in words
};
export type Turn = { role: "user" | "assistant"; content: string };

/** Keep only actions that name a real person, day and shift of this schedule. */
export function cleanPlan(raw: unknown, ctx: ScheduleContext): Plan | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const ids = new Set(ctx.people.map((p) => p.id));
  const actions: PlanAction[] = [];
  for (const a of Array.isArray(r.actions) ? r.actions : []) {
    const type = a?.type === "assign" ? "assign" : a?.type === "keep_off" ? "keep_off" : null;
    const day = Number(a?.day);
    if (!type || !ids.has(String(a?.resident)) || !Number.isInteger(day) || day < 0 || day >= ctx.days.length) continue;
    const ref = a?.ref ? String(a.ref) : null;
    const slot = ref ? ctx.slots.find((s) => s.day === day && (s.ref === ref || s.code === ref || s.name === ref)) : null;
    if (type === "assign" && !slot) continue;
    actions.push({ type, resident: String(a.resident), day, ref: slot ? slot.ref ?? slot.name : null, name: slot?.name });
  }
  const focus = (Array.isArray(r.focus) ? r.focus : []).map(String).filter((g) => ctx.goals.some((x) => x.stage === g));
  if (!actions.length && !focus.length && !r.summary) return null;
  return { summary: String(r.summary ?? "").slice(0, 600), actions: actions.slice(0, 40), focus };
}

export async function scheduleChat(opts: { ctx: ScheduleContext; history: Turn[]; message: string; why: boolean; plan: Plan | null }): Promise<ChatReply> {
  const { ctx } = opts;
  if (aiConfigured()) {
    try {
      const system = [
        "You help the chief resident of an emergency medicine residency fix or improve a shift schedule that the scheduling engine made.",
        "You never change the schedule yourself. You turn the request into a plan the engine carries out: actions (keep_off: keep a person off a day, or off one shift that day; assign: put a person on a particular shift that day) and focus (goals the engine should work on first in this run). The engine then re-optimizes the whole schedule, and every HARD rule always holds; if a request can only be met by breaking a hard rule, say so plainly.",
        "Use only person ids, day numbers and shift refs from the lists. Keep the plan as small as the request needs.",
        "If the request is unclear, ask a short question and leave the plan out.",
        opts.why
          ? "The administrator has now said WHY the change is needed. Thank them briefly, say how the reason will be used, and propose ONE rule (in 'rule') that would make future schedules get this right without being asked, if a rule template fits: choose who it applies to, hard or soft, and for a soft rule a priority (1 = first) and weight. If no rule fits, leave 'rule' out and say the reason will be kept with the program's notes. Keep the plan as it was unless they changed it."
          : "When you propose a plan, end your reply by asking WHY this needs to change (for example a personal reason, a program policy, or a pattern the engine keeps getting wrong), so future schedules can do better. Set ask_why to true.",
      ].join("\n");
      const context = [
        `Days: ${ctx.days.map((d, i) => `${i}=${d}`).join(", ")}`,
        `Shifts (code = name, ref): ${[...new Map(ctx.slots.map((s) => [s.code, s])).values()].map((s) => `${s.code} = ${s.name} (${s.ref ?? s.name})`).join("; ")}`,
        "People and their schedule (one entry per day, - = off):",
        ...ctx.people.map((p) => `${p.id} ${p.name} (${p.role}, ${p.shifts} shifts, contract ${p.min}-${p.max}): ${p.line}`),
        `Goals in priority order (stage: score, lower is better): ${ctx.goals.map((g) => `${g.stage}: ${g.score}`).join("; ")}`,
        ctx.problems.length ? `Problems now: ${ctx.problems.join("; ")}` : "No hard rule is broken and no shift is open.",
        `Rules in force: ${ctx.rules.join("; ")}`,
        ctx.pastReasons.length ? `Reasons given for earlier changes in this program (use them): ${ctx.pastReasons.join(" | ")}` : "",
        opts.plan ? `The plan so far: ${JSON.stringify(opts.plan)}` : "",
        `Rule templates: ${JSON.stringify(TEMPLATES.map((t) => ({ key: t.key, sentence: t.sentence, scopes: t.scopes, levels: t.levels, params: t.params.properties })))}`,
        `Roles: ${ctx.ai.roles.map((r) => `${r.id}=${r.name}`).join(", ")}. Institutions: ${ctx.ai.institutions.map((i) => `${i.id}=${i.name}`).join(", ")}. Shift categories: ${ctx.ai.categories.map((c) => `${c.id}=${c.name}`).join(", ")}.`,
      ].filter(Boolean).join("\n");
      const out = await askForTool<Record<string, unknown>>({
        system, maxTokens: 2500,
        messages: [{ role: "user", content: context + "\n\n(The conversation about this schedule follows.)" }, { role: "assistant", content: "Understood. What would you like changed?" },
          ...opts.history.slice(-10), { role: "user", content: (opts.why ? "Why: " : "") + opts.message }],
        tool: { name: "respond", description: "Your reply, the plan, and (after the reason is given) a proposed rule.", input_schema: {
          type: "object", required: ["reply"], properties: {
            reply: { type: "string" }, ask_why: { type: "boolean" },
            plan: { type: "object", properties: {
              summary: { type: "string" }, focus: { type: "array", items: { type: "string", enum: ctx.goals.map((g) => g.stage) } },
              actions: { type: "array", items: { type: "object", required: ["type", "resident", "day"], properties: {
                type: { type: "string", enum: ["keep_off", "assign"] }, resident: { type: "string" }, day: { type: "integer" }, ref: { type: ["string", "null"] } } } },
            } },
            rule: { type: "object", properties: {
              template: { type: "string", enum: TEMPLATES.map((t) => t.key) }, params: { type: "object" }, scope: { type: "string", enum: ["PROGRAM", "INSTITUTION", "ROLE", "PARTICIPANT"] },
              targetIds: { type: "array", items: { type: "string" } }, level: { type: "string", enum: ["HARD", "SOFT"] }, weight: { type: ["integer", "null"] }, priority: { type: ["integer", "null"] },
              activeFrom: { type: ["string", "null"] }, activeTo: { type: ["string", "null"] }, notes: { type: "string" },
            } },
          } } },
      });
      const plan = cleanPlan(out.plan, ctx) ?? opts.plan;
      const rule = opts.why && out.rule ? cleanChange(out.rule as Record<string, unknown>, ctx.ai) : null;
      let reply = String(out.reply ?? "").slice(0, 3000);
      const askWhy = !opts.why && !!plan && (out.ask_why !== false);
      if (askWhy && !/why/i.test(reply)) reply += "\n\nWhy does this need to change? Your answer helps future schedules get it right.";
      return { reply, plan, rule, askWhy, by: aiLabel() };
    } catch (e) {
      return { ...(await keywordPlan(opts)), fellBack: (e as Error).message };
    }
  }
  return keywordPlan(opts);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
/** No AI: names and dates in the message become "keep off" (or "put on" a named shift) actions; otherwise the request
 *  becomes a re-optimization of the goal it mentions. The reason becomes a rule when the keyword reader can read it. */
async function keywordPlan(opts: Parameters<typeof scheduleChat>[0]): Promise<ChatReply> {
  const by = "keyword stand-in (no AI key set)";
  const { ctx } = opts;
  if (opts.why) {
    const p = await new MockRuleInterpreter().interpret(opts.message, ctx.ai);
    // the keyword reader is easily wrong: only propose a rule it read as specific (never a bare "cannot work" for everyone)
    const specific = p.template !== "custom" && !(p.template === "unavailable" && (p.scope === "PROGRAM" || !p.targetIds.length));
    const rule = specific ? cleanChange({ ...p, priority: 9, weight: p.weight ?? 5 } as unknown as Record<string, unknown>, ctx.ai) : null;
    return { by, plan: opts.plan, askWhy: false, rule,
      reply: rule ? `Thanks. I read your reason as a rule that would keep this from coming back: ${p.explanation.join(" ")} You can save it below.` : "Thanks. Your reason is kept with this program's notes so later conversations can use it. (Without an AI key I could not turn it into a rule; you can add one on the Rules screen.)" };
  }
  const t = " " + opts.message.toLowerCase() + " ";
  const who = ctx.people.filter((p) => t.includes(" " + p.name.split(",")[0].toLowerCase()) || t.includes(p.name.split(", ").reverse().join(" ").toLowerCase()));
  const days = new Set<number>();
  ctx.days.forEach((d, i) => {
    const [wd, md] = d.split(" "), [m, dd] = md.split("/");
    if (t.includes(` ${md} `) || t.includes(` ${md},`) || t.includes(` ${md}.`) || new RegExp(`\\b${MONTHS[Number(m) - 1]}[a-z]*\\.? ${dd}\\b`).test(t)) days.add(i);
    if (new RegExp(`\\b${wd.toLowerCase()}[a-z]*\\b`).test(t) && /\bevery\b/.test(t)) days.add(i);
  });
  const code = ctx.slots.find((s) => new RegExp(`\\b${s.code.toLowerCase().replace(/[*]/g, "\\*")}\\b`).test(t) || t.includes(s.name.toLowerCase()));
  const putOn = /\b(put|give|assign|schedule)\b/.test(t) && !/\boff\b/.test(t);
  const actions: PlanAction[] = [];
  for (const p of who) for (const d of days) {
    if (putOn && code) { const s = ctx.slots.find((x) => x.day === d && x.name === code.name); if (s) actions.push({ type: "assign", resident: p.id, day: d, ref: s.ref ?? s.name, name: s.name }); }
    else actions.push({ type: "keep_off", resident: p.id, day: d, ref: null });
  }
  const focus = ctx.goals.filter((g) => {
    const words = `${g.stage} ${g.label}`.toLowerCase();
    return ["night", "weekend", "balance", "rotation", "days off", "request", "split", "area"].some((w) => t.includes(w) && words.includes(w.replace("days off", "days off")));
  }).map((g) => g.stage).slice(0, 3);
  if (!actions.length && !focus.length)
    return { by, plan: null, rule: null, askWhy: false, reply: "Without an AI key I can only read requests like \"keep Adams off 1/12\", \"give Kim the NM on Jan 15\", or name a goal to work on first (nights, weekends, balance, days off, requests). Could you say it that way?" };
  const plan: Plan = { summary: [...actions.map((a) => `${a.type === "assign" ? "Put" : "Keep"} ${ctx.people.find((p) => p.id === a.resident)?.name} ${a.type === "assign" ? `on ${a.name}` : "off"} on ${ctx.days[a.day]}`),
    ...(focus.length ? [`Work first on: ${focus.map((f) => GOALS[f]?.label ?? f).join(", ")}`] : [])].join("; "), actions, focus };
  return { by, plan, rule: null, askWhy: true, reply: `Here is the plan: ${plan.summary}. The engine will re-optimize the rest of the schedule around it, and every hard rule will still hold.\n\nWhy does this need to change? Your answer helps future schedules get it right.` };
}
