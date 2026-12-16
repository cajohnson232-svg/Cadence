"use server";

// The schedule conversation: ask for a fix or an improvement, say why, save the rule the reason suggests, and run the
// fix (a new engine run that starts from this schedule; every hard rule still holds; this schedule is not changed).
import { peopleWithRoles } from "@/lib/roles";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireAdmin, type Session } from "@/lib/auth";
import { compileInterval } from "@/lib/compile";
import { sameOtherGroups } from "@/lib/cross-group";
import { BUDGETS, startRun, type Budget, type RunFix } from "@/lib/engine";
import { publishChecks } from "@/lib/schedules";
import { interpreterContext, ruleRefs, targetRows, validateDraft } from "@/lib/rules";
import { ruleText } from "@/lib/rule-templates";
import { emptyDraft } from "@/lib/rule-types";
import { shortCodes } from "@/lib/schedule-view";
import { GOALS } from "@/lib/schedule-view";
import { scheduleChat, type Plan, type ScheduleContext } from "@/lib/schedule-chat";
import type { RuleChange } from "@/lib/rule-chat";
import { DOW, addDays, dayDiff, dow } from "@/lib/util";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
export type UiMsg = {
  id: string; role: "user" | "assistant"; kind: string; content: string; by?: string;
  plan?: Plan | null; rule?: RuleChange | null; askWhy?: boolean; afterWhy?: boolean; ruleText?: string | null; savedRule?: { id: string; status: string } | null; ran?: string | null;
};

const toUi = (m: { id: string; role: string; kind: string; content: string; data: unknown }): UiMsg => {
  const d = (m.data ?? {}) as Any;
  return { id: m.id, role: m.role as UiMsg["role"], kind: m.kind, content: m.content, by: d.by, plan: d.plan ?? null, rule: d.rule ?? null, askWhy: !!d.askWhy, afterWhy: !!d.afterWhy, ruleText: d.ruleText ?? null, savedRule: d.savedRule ?? null, ran: d.ran ?? null };
};

async function owned(sid: string) {
  const s = await requireAdmin();
  const sch = await db.schedule.findFirst({ where: { id: sid, interval: { programId: s.programId } }, include: { interval: true } });
  return { s, sch: sch && sch.runStatus === "DONE" ? sch : null };
}

export async function scheduleMessages(sid: string): Promise<UiMsg[]> {
  const { s, sch } = await owned(sid);
  if (!sch) return [];
  const msgs = await db.aiMessage.findMany({ where: { programId: s.programId, scheduleId: sid }, orderBy: { createdAt: "asc" }, take: 80 });
  return msgs.map(toUi);
}

async function context(s: Session, sch: Any): Promise<ScheduleContext> {
  const iv = sch.interval, snap = sch.inputSnapshot as Any, rep = sch.report as Any;
  const n = dayDiff(iv.startDate, iv.endDate) + 1;
  const [rows, people, compiled, reasons, ai] = await Promise.all([
    db.scheduledShift.findMany({ where: { scheduleId: sch.id, backup: false }, orderBy: [{ startsAt: "asc" }, { name: "asc" }] }),
    peopleWithRoles(s.programId, iv.startDate, iv.endDate),
    compileInterval(iv.id),
    db.aiMessage.findMany({ where: { programId: s.programId, kind: "why" }, orderBy: { createdAt: "desc" }, take: 15 }),
    interpreterContext(s.programId),
  ]);
  const code = shortCodes(rows.map((r) => r.name));
  const day = (d: Date) => dayDiff(iv.startDate, d);
  const days = Array.from({ length: n }, (_, i) => { const d = addDays(iv.startDate, i); return `${DOW[dow(d)]} ${d.getUTCMonth() + 1}/${d.getUTCDate()}`; });
  const byId = new Map(people.map((p) => [p.id, p]));
  const slots = [...new Map(rows.map((r) => [`${day(r.dutyDate)}|${r.shiftId ?? r.name}|${r.name}`, { day: day(r.dutyDate), ref: r.shiftId, name: r.name, code: code.get(r.name) ?? r.name }])).values()];
  const ppl = ((snap?.residents ?? []) as Any[]).filter((r) => byId.has(r.id)).map((r) => {
    const mine = rows.filter((x) => x.participantId === r.id);
    const at = new Map(mine.map((x) => [day(x.dutyDate), code.get(x.name) ?? x.name]));
    const p = byId.get(r.id)!;
    return { id: r.id, name: `${p.lastName}, ${p.firstName}`, role: p.role.name, shifts: r.hours_max != null ? Math.round(mine.reduce((a, x) => a + (x.endsAt.getTime() - x.startsAt.getTime()) / 3600000, 0)) : mine.length,
      min: r.hours_max != null ? r.hours_min : r.shifts_min, max: r.hours_max != null ? r.hours_max : r.shifts_max, ...(r.hours_max != null ? { unit: "hours" } : {}),
      line: days.map((_, i) => (r.vacation?.includes(i) ? "VAC" : at.get(i) ?? "-")).join(" ") };
  });
  const open = rows.filter((r) => !r.participantId).length;
  return {
    ai, days, people: ppl, slots,
    goals: ((rep?.goals ?? []) as Any[]).filter((g) => !["required shifts missed", "open shifts", "contract shortfall", "extra places used"].includes(g.name)).map((g) => ({ stage: g.name, label: GOALS[g.name]?.label ?? g.name, score: Math.round(g.score * 10) / 10 })),
    problems: [...((rep?.validator?.hard_violations ?? []) as string[]).slice(0, 15), ...(open ? [`${open} shift place(s) open`] : [])],
    pastReasons: reasons.map((r) => r.content.slice(0, 300)),
    rules: compiled.compiledRules.filter((c) => c.origin === "Rule" && c.engine === "enforced").map((c) => `${c.text} (${c.appliesTo}, ${c.level === "HARD" ? "hard" : `soft p${c.priority}`})`),
  };
}

export async function sendScheduleMessage(sid: string, message: string, why: boolean): Promise<{ messages: UiMsg[] } | { error: string }> {
  const { s, sch } = await owned(sid);
  if (!sch) return { error: "Only a finished schedule can be discussed." };
  const text = message.trim().slice(0, 2000);
  if (!text) return { error: "Type what you would like changed first." };
  const prior = await db.aiMessage.findMany({ where: { programId: s.programId, scheduleId: sid }, orderBy: { createdAt: "asc" }, take: 80 });
  const lastPlan = [...prior].reverse().find((m) => m.role === "assistant" && (m.data as Any)?.plan);
  const ctx = await context(s, sch);
  const r = await scheduleChat({ ctx, history: prior.slice(-10).map((m) => ({ role: m.role as "user" | "assistant", content: m.content })), message: text, why, plan: ((lastPlan?.data as Any)?.plan ?? null) as Plan | null });
  const base = { programId: s.programId, scheduleId: sid, intervalId: sch.intervalId, createdById: s.userId };
  let sentence: string | null = null;
  if (r.rule) {
    const { names } = await ruleRefs(s.programId);
    const who = r.rule.scope === "PROGRAM" ? "everyone" : r.rule.targetIds.map((id) => names[id] ?? id).join(", ");
    sentence = `${ruleText(r.rule.template, r.rule.params, names)}. For ${who}; ${r.rule.level === "HARD" ? "hard" : `soft, priority ${r.rule.priority}, weight ${r.rule.weight}`}`
      + (r.rule.activeFrom || r.rule.activeTo ? `; ${r.rule.activeFrom || "from the start"} to ${r.rule.activeTo || "ongoing"}` : "; ongoing") + ".";
  }
  const u = await db.aiMessage.create({ data: { ...base, role: "user", kind: why ? "why" : "chat", content: text, data: why && lastPlan ? { forPlan: lastPlan.id } : undefined } });
  const a = await db.aiMessage.create({ data: { ...base, role: "assistant", kind: r.plan ? "plan" : "chat", content: r.reply,
    data: { by: r.fellBack ? `${r.by}, because ${r.fellBack}` : r.by, plan: r.plan, rule: r.rule, ruleText: sentence, askWhy: r.askWhy, afterWhy: why } as object } });
  return { messages: [toUi(u), toUi(a)] };
}

/** Save the rule the AI proposed from the reason given: a draft, or published by an administrator. */
export async function saveChatRule(sid: string, msgId: string, publish: boolean): Promise<{ ok: string; ruleId: string } | { error: string }> {
  const { s, sch } = await owned(sid);
  if (!sch) return { error: "Not found" };
  if (publish && s.access !== "ADMIN") return { error: "Only an administrator can publish a rule. Save it as a draft instead." };
  const m = await db.aiMessage.findFirst({ where: { id: msgId, scheduleId: sid, programId: s.programId, role: "assistant" } });
  const change = (m?.data as Any)?.rule as RuleChange | undefined;
  if (!m || !change) return { error: "There is no proposed rule on that message." };
  if ((m.data as Any)?.savedRule) return { error: "That rule was already saved." };
  const why = await db.aiMessage.findFirst({ where: { scheduleId: sid, kind: "why", createdAt: { lte: m.createdAt } }, orderBy: { createdAt: "desc" } });
  const draft = { ...emptyDraft(), ...change, originalText: why?.content ?? "", source: "AI_ASSISTED" as const };
  const { errors, data, targetIds } = await validateDraft(draft, s.programId);
  if (!data || Object.keys(errors).length) return { error: `The proposed rule needs changes before it can be saved (${Object.values(errors).join("; ")}). Open it from the Rules screen instead.` };
  const rule = await db.rule.create({ data: { ...data, programId: s.programId, createdById: s.userId, source: "AI_ASSISTED", originalText: why?.content ?? null,
    notes: data.notes ?? `From the conversation about ${sch.label ?? "a schedule"}`, status: publish ? "PUBLISHED" : "DRAFT",
    ...(publish ? { publishedAt: new Date(), publishedById: s.userId } : {}), targets: { create: targetRows(data.scope, targetIds) } } });
  await db.aiMessage.update({ where: { id: m.id }, data: { data: { ...(m.data as object), savedRule: { id: rule.id, status: rule.status } } } });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Rule", entityId: rule.id, action: publish ? "create-publish" : "create-draft", changes: { from: "schedule chat", schedule: sid } } });
  revalidatePath("/", "layout");
  return { ok: publish ? "Rule saved and published: the next run uses it." : "Rule saved as a draft. Publish it on the Rules screen when you are ready.", ruleId: rule.id };
}

/** Carry out a plan: a new engine run that starts from this schedule with the plan's people and shifts, and its goals first. */
export async function runChatFix(sid: string, msgId: string, budget: string): Promise<{ url: string } | { error: string }> {
  const { s, sch } = await owned(sid);
  if (!sch) return { error: "Not found" };
  const m = await db.aiMessage.findFirst({ where: { id: msgId, scheduleId: sid, programId: s.programId, role: "assistant" } });
  const plan = (m?.data as Any)?.plan as Plan | undefined;
  if (!m || !plan) return { error: "There is no plan on that message." };
  const why = await db.aiMessage.findFirst({ where: { scheduleId: sid, kind: "why", ...((m.data as Any)?.afterWhy ? {} : { createdAt: { gte: m.createdAt } }) }, orderBy: { createdAt: "desc" } });
  if (!why) return { error: "Say why this needs to change first: it is how later schedules learn from this one." };
  const pins = new Map<string, NonNullable<RunFix["pins"]>[number]>();
  for (const a of plan.actions) {
    const p = pins.get(a.resident) ?? { resident: a.resident, forbid: [], require: [] };
    if (a.type === "keep_off") p.forbid!.push({ day: a.day, ...(a.ref ? { ref: a.ref } : {}) });
    else if (a.ref) p.require!.push({ day: a.day, ref: a.ref, name: a.name });
    pins.set(a.resident, p);
  }
  const c = await publishChecks(sid, s.programId);
  const label = (sch.label ?? "the schedule").replace(/ \((optimized from|AI fix of|edited)[^)]*\)$/, "");
  const r = await startRun(sch.intervalId, s.userId, (budget in BUDGETS ? budget : "quick") as Budget,
    c?.stale ? undefined : { scheduleId: sid, label, kind: "AI fix" }, { pins: [...pins.values()], focus: plan.focus }, sameOtherGroups(sch.inputSnapshot));
  if (!r.ok) return { error: r.error };
  await db.aiMessage.update({ where: { id: m.id }, data: { data: { ...(m.data as object), ran: r.scheduleId } } });
  await db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Schedule", entityId: r.scheduleId, action: "ai-fix", changes: { from: sid, plan: plan as object, why: why.content } } });
  revalidatePath("/", "layout");
  return { url: `/intervals/${sch.intervalId}?tab=schedule` };
}
