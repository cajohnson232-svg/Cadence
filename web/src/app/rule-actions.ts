"use server";

// Rules: save (as a draft, or published by an administrator), publish / unpublish, clear "needs review",
// switch on/off, delete, and read plain English into a proposed rule.
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { requireAdmin, type Session } from "@/lib/auth";
import { friendlyDbError } from "@/lib/crud";
import { cleanParams, interpreterContext, ruleRefs, softGoals, targetRows, validateDraft } from "@/lib/rules";
import { paramErrors } from "@/lib/rule-templates";
import { reviewReasons, type RuleDraft, type RuleFormState } from "@/lib/rule-types";
import { ruleChat, type ChatTurn, type RuleChatAnswer } from "@/lib/rule-chat";
import { interpretWithFallback, type Proposal } from "@/lib/rule-interpreter";

const back = (path: string, kind: "notice" | "error", text: string): never => redirect(`${path}?${kind}=${encodeURIComponent(text)}`);
const audit = (s: Session, entityId: string, action: string, changes?: object) =>
  db.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Rule", entityId, action, changes } });

/** intent "draft": saved, not used by the engine until published. "publish": saved and in force (administrators only). */
export async function saveRule(id: string | null, _prev: RuleFormState, fd: FormData): Promise<RuleFormState> {
  const s = await requireAdmin();
  let draft: RuleDraft;
  try { draft = JSON.parse(String(fd.get("draft"))); } catch { return { message: "Could not read the form. Please try again." }; }
  const publish = fd.get("intent") === "publish";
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
  const where = fd.get("then") === "stay" ? `/rules/${ruleId}` : "/rules";
  redirect(`${where}?notice=${encodeURIComponent(publish ? "Rule saved and published: the engine uses it from the next run." : "Saved as a draft. It is not used until an administrator publishes it.")}`);
}

export async function publishRule(id: string, on: boolean, from = "/rules") {
  const s = await requireAdmin();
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
  });
  if (ruleId) await db.aiMessage.createMany({ data: [
    { programId: s.programId, ruleId, role: "user", content: text, createdById: s.userId },
    { programId: s.programId, ruleId, role: "assistant", content: answer.reply, data: { change: answer.change, by: answer.by } as object, createdById: s.userId },
  ] });
  return answer;
}
