import Link from "@/components/glink";
import { requireAdmin } from "@/lib/auth";
import { chatAboutRule, ruleExamples, saveRule } from "@/app/rule-actions";
import { RuleDescribe } from "@/components/rule-describe";
import { PageHeader } from "@/components/ui/misc";

export default async function NewRule() {
  const s = await requireAdmin();
  return (
    <>
      <PageHeader title="New rule" description="Describe the rule; the AI asks about anything unclear and reads it back exactly as the engine will enforce it.">
        <Link href="/rules" className="text-sm text-brand hover:underline">← All rules</Link>
      </PageHeader>
      <RuleDescribe canPublish={s.access === "ADMIN"} chat={chatAboutRule} save={saveRule.bind(null, null)} examples={ruleExamples} />
    </>
  );
}
