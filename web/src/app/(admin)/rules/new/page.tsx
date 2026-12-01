import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { ruleRefs, softGoals } from "@/lib/rules";
import { chatAboutRule, ruleExamples, saveRule } from "@/app/rule-actions";
import { RuleDescribe } from "@/components/rule-describe";
import { PageHeader } from "@/components/ui/misc";

export default async function NewRule() {
  const s = await requireAdmin();
  const [{ refs }, goals] = await Promise.all([ruleRefs(s.programId), softGoals(s.programId)]);
  return (
    <>
      <PageHeader title="New rule" description="Describe the rule; the AI asks about anything unclear and reads it back exactly as the engine will enforce it.">
        <Link href="/rules" className="text-sm text-brand hover:underline">← All rules</Link>
      </PageHeader>
      <RuleDescribe refs={refs} canPublish={s.access === "ADMIN"} goals={goals} chat={chatAboutRule} save={saveRule.bind(null, null)} examples={ruleExamples} />
    </>
  );
}
