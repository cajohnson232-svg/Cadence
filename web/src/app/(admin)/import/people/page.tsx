import Link from "next/link";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { ImportPeople } from "@/components/import-people";
import { PageHeader } from "@/components/ui/misc";

export default async function ImportPeoplePage() {
  const s = await requireAdmin();
  const roles = await db.role.findMany({ where: { programId: s.programId, archivedAt: null }, select: { id: true, name: true }, orderBy: { level: "asc" } });
  return (
    <div>
      <PageHeader title="Import people" description={`Add a roster to ${s.programName} from a spreadsheet. You see everyone before anything is added; people already in the group are skipped.`}>
        <Link href="/participants" className="text-sm text-brand hover:underline">Back to participants</Link>
      </PageHeader>
      <ImportPeople roles={roles} group={s.programName} />
    </div>
  );
}
