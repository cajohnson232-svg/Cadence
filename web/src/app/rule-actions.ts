"use server";

// Rules: save (as a draft, or published by an administrator), publish / unpublish, clear "needs review",
// switch on/off, delete, and read plain English into a proposed rule.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireAdmin, type Session } from "@/lib/auth";
import { friendlyDbError } from "@/lib/crud";
import { cleanParams, interpreterContext, readBackOf, ruleRefs, softGoals, targetRows, validateDraft } from "@/lib/rules";
import { TEMPLATE, paramErrors, ruleText } from "@/lib/rule-templates";
import { reviewReasons, type RuleDraft, type RuleFormState, type RuleScope } from "@/lib/rule-types";
import { rowToDraft } from "@/lib/rules";
import { ruleChat, type ChatTurn, type RuleChange, type RuleChatAnswer } from "@/lib/rule-chat";
import { interpretWithFallback, type Proposal } from "@/lib/rule-interpreter";
import { compileInterval, DRAFT_LABEL, PERSONAL_TEMPLATES } from "@/lib/compile";
import { checkRows, editorRows } from "@/lib/schedule-edit";

const back = (path: string, kind: "notice" | "error", text: string): never => redirect(`${path}?${kind}=${encodeURIComponent(text)}`);
const audit = (s: Session, entityId: string, action: string, changes?: object) =>
  db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Rule", entityId, action, changes } });

/** intent "draft": saved, not used by the engine until published. "publish": saved and in force (administrators only). */
export async function saveRule(id: string | null, _prev: RuleFormState, fd: FormData): Promise<RuleFormState> {
  const s = await requireAdmin();
  let draft: RuleDraft;
  try { draft = JSON.parse(String(fd.get("draft"))); } catch { return { message: "Could not read the form. Please try again." }; }
  const publish = fd.get("intent") === "publish";
  // made on a role's page: for that role, and back to that page (16 Dec 2026)
  const forRole = String(fd.get("forRole") ?? "");
  if (forRole) {
    if (!(await db.role.findFirst({ where: { id: forRole, programId: s.programId } }))) return { message: "Not found" };
    draft = { ...draft, scope: "ROLE", targetIds: [forRole] };
  }
  if (publish && s.access !== "ADMIN") return { draft, message: "Only an administrator can publish a rule. Save it as a draft; an administrator publishes it." };
  const { errors, data, targetIds } = await validateDraft(draft, s.programId);
  if (!data || Object.keys(errors).length) return { errors, draft, message: "Not saved. Please fix the highlighted fields." };
  if (draft.template === "custom" && !id) data.needsReview = true;
  if (publish && data.needsReview) return { draft, message: "This rule is flagged for review. Review it first (see the panel above), then publish it." };
  const status = publish ? "PUBLISHED" as const : "DRAFT" as const;
  const stamp = publish ? { publishedAt: new Date(), publishedById: s.userId } : { publishedAt: null, publishedById: null };
  let ruleId = id;
  try {
    if (id) {
      const old = await db.rule.findFirst({ where: { id, programId: s.programId } });
      if (!old) return { message: "Not found" };
      await db.$transaction([
        db.ruleTarget.deleteMany({ where: { ruleId: id } }),
        db.rule.update({ where: { id }, data: { ...data, status, ...stamp, targets: { create: targetRows(data.scope, targetIds) },
          ...(old.needsReview && !data.needsReview ? { reviewedAt: new Date(), reviewedById: s.userId } : {}) } }),
      ]);
    } else {
      const fromText = draft.originalText.trim();
      const r = await db.rule.create({ data: { ...data, status, ...stamp, programId: s.programId, createdById: s.userId,
        source: fromText ? "AI_ASSISTED" : "MANUAL", originalText: fromText || null, targets: { create: targetRows(data.scope, targetIds) } } });
      ruleId = r.id;
    }
    await audit(s, ruleId!, id ? (publish ? "edit-publish" : "edit-draft") : (publish ? "create-publish" : "create-draft"));
  } catch (err) {
    return { message: friendlyDbError(err), draft };
  }
  revalidatePath("/", "layout");
  const where = forRole ? `/roles/${forRole}` : fd.get("then") === "stay" ? `/rules/${ruleId}` : "/rules";
  redirect(`${where}?notice=${encodeURIComponent(publish ? "Rule saved and published: the engine uses it from the next run." : "Saved as a draft. It is not used until an administrator publishes it.")}`);
}

export async function publishRule(id: string, on: boolean, fromPage = "/rules") {
  const s = await requireAdmin();
  const from = /^\/(?!\/)/.test(fromPage) ? fromPage : "/rules";          // only ever back to a page of this app
  if (s.access !== "ADMIN") back(from, "error", "Only an administrator can publish or unpublish a rule.");
  const r = await db.rule.findFirst({ where: { id, programId: s.programId }, include: { targets: true } });
  if (!r) back(from, "error", "Not found");
  if (on && r!.needsReview) back(`/rules/${id}`, "error", "This rule is flagged for review. Review it first, then publish it.");
  if (on && r!.scope !== "PROGRAM" && !r!.targets.length) back(`/rules/${id}`, "error", "Choose who the rule applies to before publishing it.");
  await db.rule.update({ where: { id }, data: on ? { status: "PUBLISHED", publishedAt: new Date(), publishedById: s.userId } : { status: "DRAFT" } });
  await audit(s, id, on ? "publish" : "unpublish");
  revalidatePath("/", "layout");
  back(from, "notice", on ? "Rule published: the engine uses it from the next run." : "Rule unpublished: back to a draft, not used by the engine.");
}

/** Clear "needs review". A rule still on the custom template is kept as a note only, never enforced. */
export async function markReviewed(id: string) {
  const s = await requireAdmin();
  const r = await db.rule.findFirst({ where: { id, programId: s.programId }, include: { targets: true } });
  if (!r) back("/rules", "error", "Not found");
  const bad = paramErrors(r!.template, r!.params);
  if (bad) back(`/rules/${id}`, "error", `Its details do not fit the template yet (${bad}). Fix them and save first.`);
  if (r!.scope !== "PROGRAM" && !r!.targets.length) back(`/rules/${id}`, "error", "Choose who it applies to and save first.");
  await db.rule.update({ where: { id }, data: { needsReview: false, reviewedAt: new Date(), reviewedById: s.userId } });
  await audit(s, id, "reviewed", { template: r!.template });
  revalidatePath("/", "layout");
  back(`/rules/${id}`, "notice", r!.template === "custom"
    ? "Reviewed. It stays a note only: shown with the compiled rules, never enforced."
    : s.access === "ADMIN" ? "Reviewed. Publish it when you are ready for the engine to use it." : "Reviewed. An administrator can now publish it.");
}

/** The rule page's quick settings (14 Dec 2026): who it applies to, hard or soft, priority and weight, the dates it is
 *  active, and enforced or not. What the rule says is unchanged (that goes through the conversation). Enforced means
 *  switched on and published; turning it on publishes a draft (an administrator only, and not while it needs review). */
export async function quickRule(id: string, fd: FormData) {
  const s = await requireAdmin();
  const r = await db.rule.findFirst({ where: { id, programId: s.programId }, include: { targets: true } });
  if (!r) back("/rules", "error", "Not found");
  const here = `/rules/${id}`;
  const draft: RuleDraft = { ...rowToDraft(r!), scope: String(fd.get("scope") ?? r!.scope) as RuleScope, targetIds: fd.getAll("targetIds").map(String),
    level: String(fd.get("level") ?? r!.level) as "HARD" | "SOFT", activeFrom: String(fd.get("activeFrom") ?? ""), activeTo: String(fd.get("activeTo") ?? "") };
  if (fd.has("priority")) draft.priority = String(fd.get("priority") ?? "");
  if (fd.has("weight")) draft.weight = String(fd.get("weight") ?? "");
  const enforced = fd.get("enforced") === "on";
  const { errors, data, targetIds } = await validateDraft(draft, s.programId, { requireTargets: true });
  if (!data || Object.keys(errors).length) back(here, "error", `Not saved: ${Object.values(errors).join(" ")}`);
  const publish = enforced && r!.status !== "PUBLISHED";
  if (publish && s.access !== "ADMIN") back(here, "error", "Only an administrator can turn enforcement on (it publishes the rule).");
  if (publish && r!.needsReview) back(here, "error", "This rule needs review first (see the panel below), then it can be enforced.");
  const { scope, level, priority, weight, activeFrom, activeTo } = data!;
  await db.$transaction([
    db.ruleTarget.deleteMany({ where: { ruleId: id } }),
    db.rule.update({ where: { id }, data: { scope, level, priority, weight, activeFrom, activeTo, enabled: enforced, targets: { create: targetRows(scope, targetIds) },
      ...(publish ? { status: "PUBLISHED", publishedAt: new Date(), publishedById: s.userId } : {}) } }),
  ]);
  await audit(s, id, "quick-edit");
  revalidatePath("/", "layout");
  back(here, "notice", enforced ? "Settings saved. The rule is enforced from the next run." : "Settings saved. The rule is switched off: the engine does not use it.");
}

export async function toggleRule(id: string, enabled: boolean) {
  const s = await requireAdmin();
  await db.rule.updateMany({ where: { id, programId: s.programId }, data: { enabled } });
  revalidatePath("/", "layout");
  back("/rules", "notice", enabled ? "Rule switched on." : "Rule switched off.");
}

/** System rules can be switched off or edited but not deleted. */
export async function removeRule(id: string) {
  const s = await requireAdmin();
  const r = await db.rule.findFirst({ where: { id, programId: s.programId } });
  if (!r) back("/rules", "error", "Not found");
  if (r!.source === "SYSTEM") back(`/rules/${id}`, "error", "System rules cannot be deleted. Switch it off instead.");
  await db.rule.delete({ where: { id } });
  await audit(s, id, "delete", { template: r!.template });
  revalidatePath("/", "layout");
  back("/rules", "notice", "Rule deleted.");
}

/** Plain English -> a proposed rule. Nothing is saved here. */
export async function interpretText(text: string): Promise<{ proposal: Proposal; interpreter: string } | { error: string }> {
  const s = await requireAdmin();
  if (text.trim().length < 5) return { error: "Type the restriction in a sentence first." };
  try {
    const { proposal, interpreter, fellBack } = await interpretWithFallback(text.slice(0, 2000), await interpreterContext(s.programId));
    return { proposal, interpreter: fellBack ? `${interpreter}, because ${fellBack}` : interpreter };
  } catch (e) {
    return { error: "The interpreter failed: " + String((e as Error).message).slice(0, 200) };
  }
}

/** One turn of the conversation about a rule. Kept with the rule once it has been saved. */
export async function chatAboutRule(ruleId: string | null, history: ChatTurn[], message: string, draft: RuleDraft): Promise<RuleChatAnswer | { error: string }> {
  return chatCore(ruleId, history, message, draft);
}

/** The same conversation on a role's own page (16 Dec 2026): the rule is for that role, whatever is said. */
export async function chatAboutRoleRule(roleId: string, ruleId: string | null, history: ChatTurn[], message: string, draft: RuleDraft): Promise<RuleChatAnswer | { error: string }> {
  const s = await requireAdmin();
  const role = await db.role.findFirst({ where: { id: roleId, programId: s.programId } });
  if (!role) return { error: "Not found" };
  return chatCore(ruleId, history, message, { ...draft, scope: "ROLE", targetIds: [roleId] }, { id: role.id, name: role.name });
}

async function chatCore(ruleId: string | null, history: ChatTurn[], message: string, draft: RuleDraft, forRole?: { id: string; name: string }): Promise<RuleChatAnswer | { error: string }> {
  const s = await requireAdmin();
  const text = message.trim().slice(0, 2000);
  if (!text) return { error: "Type a question or a change first." };
  if (ruleId && !(await db.rule.findFirst({ where: { id: ruleId, programId: s.programId } }))) return { error: "Not found" };
  const [ctx, { names }, goals] = await Promise.all([interpreterContext(s.programId), ruleRefs(s.programId), softGoals(s.programId)]);
  const rule = ruleId ? await db.rule.findUnique({ where: { id: ruleId } }) : null;
  const answer = await ruleChat({
    history: history.slice(-12).map((h) => ({ role: h.role === "assistant" ? "assistant" : "user", content: String(h.content).slice(0, 3000) })),
    message: text, draft, ctx, names, goals, status: rule ? (rule.status === "PUBLISHED" ? "published" : "draft") : "new, not saved",
    reviewReasons: reviewReasons(draft, paramErrors(draft.template, cleanParams(draft.template, draft.params))),
    ...(forRole ? { focus: `This conversation is on the page of the role ${forRole.name} (id ${forRole.id}). The rule is for that role only: scope ROLE, targetIds ["${forRole.id}"]. Do not ask who it applies to. Anyone given this role on an interval assignment gets the rule for that interval, and its windows reach across into the neighbouring intervals.` } : {}),
  });
  if (answer.change && forRole) answer.change = { ...answer.change, scope: "ROLE", targetIds: [forRole.id] };
  if (answer.change) answer.readBack = readBackOf(answer.change, names);
  if (ruleId) await db.aiMessage.createMany({ data: [
    { programId: s.programId, ruleId, role: "user", content: text, createdById: s.userId },
    { programId: s.programId, ruleId, role: "assistant", content: answer.reply, data: { change: answer.change, by: answer.by, readBack: answer.readBack } as object, createdById: s.userId },
  ] });
  return answer;
}


/** Where a rule being written would apply on a real schedule: the latest published schedule (or the latest finished
 *  draft), checked against the rule as if it were in force. Nothing is saved. */
export async function ruleExamples(draft: RuleDraft): Promise<{ where: string; covered: number; examples: { name: string; text: string }[]; unmatched: number } | { error: string }> {
  const s = await requireAdmin();
  const { errors, data, targetIds } = await validateDraft(draft, s.programId);
  if (!data || Object.keys(errors).length) return { error: "Finish the rule first: " + Object.values(errors).join("; ") };
  if (!PERSONAL_TEMPLATES.has(data.template)) return { error: "Examples are shown for rules that count shifts; this kind of rule is checked as a whole when a schedule is made." };
  // a schedule the engine made (or one edited by hand from it), for the latest interval that has one: published first
  const made = { interval: { programId: s.programId }, runStatus: "DONE" as const, source: { in: ["SOLVER" as const, "MANUAL" as const] } };
  const latest = await db.schedule.findFirst({ where: made, orderBy: { interval: { startDate: "desc" } }, select: { intervalId: true } });
  const sch = latest && (await db.schedule.findFirst({ where: { ...made, intervalId: latest.intervalId, status: "PUBLISHED" }, include: { interval: true } })
    ?? await db.schedule.findFirst({ where: { ...made, intervalId: latest.intervalId }, orderBy: { finishedAt: "desc" }, include: { interval: true } }));
  if (!sch) return { error: "There is no finished schedule to try it on yet." };
  const compiled = await compileInterval(sch.intervalId, { extra: { ...data, targets: targetRows(data.scope, targetIds) } });
  const { rows } = await editorRows(sch.id);
  try {
    const r = await checkRows(compiled.config, rows, false, DRAFT_LABEL);
    return { where: `${sch.label ?? "Schedule"}, ${sch.interval.name}${sch.status === "PUBLISHED" ? " (published)" : ""}`, covered: (r.covered ?? []).length,
      examples: (r.examples ?? []).slice(0, 40).map((e: { name: string; text: string }) => ({ name: e.name, text: e.text })), unmatched: r.unmatched };
  } catch (e) {
    return { error: `The check could not run: ${(e as Error).message}` };
  }
}
