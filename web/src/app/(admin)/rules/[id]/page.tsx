import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { rowToDraft, ruleRefs, softGoals } from "@/lib/rules";
import { engineStatus, paramErrors } from "@/lib/rule-templates";
import { reviewReasons } from "@/lib/rule-types";
import { chatAboutRule, markReviewed, publishRule, removeRule, ruleExamples, saveRule } from "@/app/rule-actions";
import { Flash } from "@/components/entity-pages";
import { RuleForm } from "@/components/rule-form";
import { Button } from "@/components/ui/button";
import { Badge, Card, Notice, PageHeader } from "@/components/ui/misc";

export default async function EditRule({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireAdmin();
  const { id } = await params;
  const r = await db.rule.findFirst({ where: { id, programId: s.programId }, include: { createdBy: true, publishedBy: true, reviewedBy: true, targets: true } });
  if (!r) notFound();
  const [{ refs }, goals, msgs] = await Promise.all([
    ruleRefs(s.programId), softGoals(s.programId),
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
      <PageHeader title="Edit rule" description={r.source === "SYSTEM" ? "A system rule: one of the limits and goals every program starts with. You can change its numbers or switch it off, but not delete it." : undefined}>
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
          <p className="mb-3">To review it: ask the AI on the right to turn it into a rule the engine can count (or fill in the fields yourself), save, then press <b>Mark as reviewed</b>.
            {r.template === "custom" ? " If no template fits, marking it reviewed keeps it as a note only, shown with the compiled rules but never enforced." : ""}
            {admin ? " After that you can publish it." : " After that an administrator can publish it."}</p>
          <form action={markReviewed.bind(null, id)}><Button size="sm" variant="outline">Mark as reviewed{r.template === "custom" ? " (keep as a note only)" : ""}</Button></form>
        </section>
      )}
      {r.originalText && <Notice tone="blue"><span className="font-medium">Original wording, kept as written:</span> “{r.originalText}”</Notice>}
      <Card className="p-5">
        <RuleForm action={saveRule.bind(null, id)} initial={draft} refs={refs} cancelHref="/rules" canPublish={admin} published={r.status === "PUBLISHED"}
          goals={goals} chat={chatAboutRule} chatHistory={history} ruleId={id}
          examples={ruleExamples}
          starters={status === "needs review" ? ["Turn this into a rule the engine can count", "Should this be hard or soft?"] : undefined} />
      </Card>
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
