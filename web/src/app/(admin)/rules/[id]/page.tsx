import Link from "@/components/glink";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { readBackOf, rowToDraft, ruleRefs } from "@/lib/rules";
import { engineStatus, paramErrors } from "@/lib/rule-templates";
import { reviewReasons } from "@/lib/rule-types";
import { chatAboutRule, markReviewed, publishRule, quickRule, removeRule, ruleExamples, saveRule } from "@/app/rule-actions";
import { RuleQuick } from "@/components/rule-quick";
import { TEMPLATE } from "@/lib/rule-templates";
import { Flash } from "@/components/entity-pages";
import { RuleDescribe } from "@/components/rule-describe";
import { Button } from "@/components/ui/button";
import { Badge, Card, Notice, PageHeader } from "@/components/ui/misc";

export default async function EditRule({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireAdmin();
  const { id } = await params;
  const r = await db.rule.findFirst({ where: { id, programId: s.programId }, include: { createdBy: true, publishedBy: true, reviewedBy: true, targets: true } });
  if (!r) notFound();
  const [{ names, refs }, msgs] = await Promise.all([
    ruleRefs(s.programId),
    db.aiMessage.findMany({ where: { ruleId: id, programId: s.programId }, orderBy: { createdAt: "asc" }, take: 60 }),
  ]);
  const draft = rowToDraft(r);
  const { status } = engineStatus(r);
  const reasons = reviewReasons(draft, paramErrors(r.template, r.params));
  const admin = s.access === "ADMIN";
  const history = msgs.map((m) => ({ role: m.role as "user" | "assistant", content: m.content, change: (m.data as { change?: never } | null)?.change ?? null,
    by: (m.data as { by?: string } | null)?.by, readBack: (m.data as { readBack?: string } | null)?.readBack }));
  return (
    <>
      <PageHeader title="Rule" description={r.source === "SYSTEM" ? "A standard rule: one of the limits and goals every group starts with. You can change it through the AI, but not delete it." : "Change it by telling the AI what should be different."}>
        <Link href="/rules" className="text-sm text-brand hover:underline">← All rules</Link>
      </PageHeader>
      <Flash sp={await searchParams} />
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm" data-testid="publish-bar">
        {r.status === "PUBLISHED" ? <Badge tone="green">Published</Badge> : <Badge>Draft</Badge>}
        <span className="text-muted">
          {status === "needs review" ? "Not used by the engine until it is reviewed" + (r.status === "DRAFT" ? " and published." : ".")
            : status === "note only" ? "A note only: shown with the compiled rules, never enforced."
            : r.status === "PUBLISHED" ? `The engine uses it from the next run.${r.publishedAt ? ` Published ${r.publishedAt.toISOString().slice(0, 10)}${r.publishedBy ? ` by ${r.publishedBy.name}` : ""}.` : ""}`
            : "Not used by the engine until an administrator publishes it."}
        </span>
        {admin && r.status === "DRAFT" && status !== "needs review" && <form action={publishRule.bind(null, id, true, `/rules/${id}`)}><Button size="sm">Publish</Button></form>}
        {admin && r.status === "PUBLISHED" && <form action={publishRule.bind(null, id, false, `/rules/${id}`)}><Button size="sm" variant="outline">Unpublish</Button></form>}
      </div>
      {status === "needs review" && (
        <section id="review" className="mb-4 max-w-4xl rounded-lg border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" data-testid="review-panel">
          <h2 className="mb-1 font-semibold">Review this rule</h2>
          <ul className="mb-2 list-disc space-y-0.5 pl-5">{reasons.map((x) => <li key={x}>{x}</li>)}</ul>
          <p className="mb-3">To review it: ask the AI below to turn it into a rule the engine can count, confirm it, then press <b>Mark as reviewed</b>.
            {r.template === "custom" ? " If no template fits, marking it reviewed keeps it as a note only, shown with the compiled rules but never enforced." : ""}
            {admin ? " After that you can publish it." : " After that an administrator can publish it."}</p>
          <form action={markReviewed.bind(null, id)}><Button size="sm" variant="outline">Mark as reviewed{r.template === "custom" ? " (keep as a note only)" : ""}</Button></form>
        </section>
      )}
      {admin && TEMPLATE[r.template] && (
        <RuleQuick action={quickRule.bind(null, id)} canPublish={admin} refs={{ Institution: refs.Institution, Role: refs.Role, Participant: refs.Participant }}
          scopes={TEMPLATE[r.template].scopes} levels={TEMPLATE[r.template].levels}
          locked={status === "needs review" ? "Review this rule first; then it can be enforced." : null}
          rule={{ scope: draft.scope, targetIds: draft.targetIds, level: draft.level, priority: draft.priority, weight: draft.weight, activeFrom: draft.activeFrom, activeTo: draft.activeTo,
            enforced: r.enabled && r.status === "PUBLISHED" }} />
      )}
      {r.originalText && <Notice tone="blue"><span className="font-medium">Original wording, kept as written:</span> “{r.originalText}”</Notice>}
      <RuleDescribe canPublish={admin} chat={chatAboutRule} save={saveRule.bind(null, id)} examples={ruleExamples}
        existing={{ id, draft, readBack: readBackOf(draft, names), history,
          starters: status === "needs review" ? ["Turn this into a rule the engine can count", "Should this be hard or soft?"] : undefined }} />
      <div className="mt-6 flex max-w-4xl items-center gap-3 border-t border-line pt-4">
        {r.source !== "SYSTEM" && <form action={removeRule.bind(null, id)}><Button variant="danger" size="sm">Delete</Button></form>}
        <span className="text-xs text-muted">
          {r.source === "SYSTEM" ? "System rule" : r.source === "AI_ASSISTED" ? "Created from plain-English text and confirmed" : "Created"}
          {r.createdBy ? ` by ${r.createdBy.name}` : ""} on {r.createdAt.toISOString().slice(0, 10)}
          {r.reviewedAt ? `; reviewed${r.reviewedBy ? ` by ${r.reviewedBy.name}` : ""} on ${r.reviewedAt.toISOString().slice(0, 10)}` : ""}
        </span>
      </div>
    </>
  );
}
