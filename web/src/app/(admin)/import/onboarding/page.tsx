import Link from "@/components/glink";
import { requireOwner } from "@/lib/auth";
import { LoadOnboarding } from "@/components/load-onboarding";
import { PageHeader } from "@/components/ui/misc";

// (21 Dec 2026) Set up a group from the onboarding workbook a new program filled in.
export default async function LoadOnboardingPage() {
  const s = await requireOwner();
  return (
    <div>
      <PageHeader title="Load onboarding workbook" description={`Set up ${s.programName} from the Cadence onboarding workbook a program filled in: its institutions, shift types, roles, shifts, who works which shift, intervals, participants and their roles, time off and rules, in one go.`}>
        <Link href="/settings" className="text-sm text-brand hover:underline">Back to settings</Link>
      </PageHeader>
      <LoadOnboarding group={s.programName} />
    </div>
  );
}
