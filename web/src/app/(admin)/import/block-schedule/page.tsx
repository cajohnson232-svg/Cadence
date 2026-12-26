import Link from "@/components/glink";
import { requireOwner } from "@/lib/auth";
import { LoadOnboarding } from "@/components/load-onboarding";
import { PageHeader } from "@/components/ui/misc";

// (26 Dec 2026) A group or system administrator uploads the block schedule: each person's role in each interval, and vacations.
export default async function BlockSchedulePage() {
  const s = await requireOwner();
  return (
    <div>
      <PageHeader title="Bulk upload a block schedule" description={`Give everyone in ${s.programName} their role in each interval, and add their vacations, from the Cadence Bulk Upload Block Schedule workbook.`}>
        <Link href="/assignments" className="text-sm text-brand hover:underline">Back to assignments</Link>
      </PageHeader>
      <LoadOnboarding kind="block" group={s.programName} />
    </div>
  );
}
