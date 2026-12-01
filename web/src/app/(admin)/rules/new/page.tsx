import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { ruleRefs, softGoals } from "@/lib/rules";
import { emptyDraft } from "@/lib/rule-types";
import { chatAboutRule, saveRule } from "@/app/rule-actions";
import { RuleForm } from "@/components/rule-form";
import { Card, PageHeader } from "@/components/ui/misc";

export default async function NewRule() {
  const s = await requireAdmin();
  const [{ refs }, goals] = await Promise.all([ruleRefs(s.programId), softGoals(s.programId)]);
  return (
    <>
      <PageHeader title="New rule" description="Pick a template and fill in its details, or describe what you want to the AI on the right. Can't find a template that fits? Describe it in plain English instead.">
        <Link href="/rules" className="text-sm text-brand hover:underline">← All rules</Link>
      </PageHeader>
      <Card className="p-5"><RuleForm action={saveRule.bind(null, null)} initial={emptyDraft()} refs={refs} cancelHref="/rules" canPublish={s.access === "ADMIN"} goals={goals} chat={chatAboutRule} /></Card>
    </>
  );
}
