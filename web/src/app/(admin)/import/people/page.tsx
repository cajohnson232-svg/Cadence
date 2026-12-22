import Link from "@/components/glink";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { ImportPeople } from "@/components/import-people";
import { PageHeader } from "@/components/ui/misc";

export default async function ImportPeoplePage() {
  const s = await requireAdmin();
  return (
    <div>
      <PageHeader title="Import people" description={`Add a roster to ${s.programName} from a spreadsheet. You see everyone before anything is added; people already in the group are skipped.`}>
        <Link href="/participants" className="text-sm text-brand hover:underline">Back to participants</Link>
      </PageHeader>
      <ImportPeople group={s.programName} />
    </div>
  );
}
