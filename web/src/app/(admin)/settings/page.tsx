import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { TIMEZONES } from "@/lib/domain";
import { saveSettings } from "@/app/actions";
import { Flash } from "@/components/entity-pages";
import { StartOverForm } from "@/components/start-over-form";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Card, PageHeader } from "@/components/ui/misc";
import Link from "@/components/glink";

export default async function Settings({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const s = await requireAdmin();
  const p = await db.program.findUniqueOrThrow({ where: { id: s.programId } });
  return (
    <>
      <PageHeader title="Program settings" description="Defaults for the whole program. Each interval can open or close requests off." />
      <Flash sp={await searchParams} />
      <Card className="max-w-2xl p-5">
        <form action={saveSettings} className="space-y-4">
          <div><Label htmlFor="name">Program name</Label><Input id="name" name="name" defaultValue={p.name} required /></div>
          <div><Label htmlFor="timezone">Default timezone</Label>
            <Select id="timezone" name="timezone" defaultValue={p.timezone}>{TIMEZONES.map((t) => <option key={t}>{t}</option>)}</Select></div>
          <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" name="requestsRequireApproval" defaultChecked={p.requestsRequireApproval} className="mt-0.5 size-4 accent-[var(--color-brand)]" />
            <span>Requests off need approval before they count<span className="block text-xs text-muted">On: a resident&apos;s request waits as pending until an admin or chief approves it. Off: it counts as soon as it is submitted.</span></span>
          </label>
          <Button>Save settings</Button>
        </form>
      </Card>
      {s.access === "ADMIN" && (
        <Card className="mt-8 max-w-2xl p-5" data-testid="onboarding-card">
          <h2 className="text-base font-semibold">Set up from the onboarding workbook</h2>
          <p className="mt-1 text-sm text-muted">A new program fills in the Cadence onboarding workbook; loading it makes their institutions, shift types, roles, shifts, intervals, participants, time off and rules here in one go.</p>
          <div className="mt-3 flex flex-wrap gap-4 text-sm">
            <a href="/cadence-onboarding-workbook.xlsx" download className="text-brand hover:underline">Download the blank workbook</a>
            <Link href="/import/onboarding" className="font-medium text-brand hover:underline">Load a filled-in workbook</Link>
            <Link href="/import/block-schedule" className="font-medium text-brand hover:underline">Bulk upload a block schedule</Link>
          </div>
        </Card>
      )}
      {s.access === "ADMIN" && (
        <Card className="mt-8 max-w-2xl border-red-200 p-5">
          <h2 className="text-base font-semibold text-red-800">Start over with an empty program</h2>
          <p className="mt-1 text-sm text-muted">
            Removes everything in {p.name}: institutions, roles, participants, shifts, intervals, assignments, time off, rules, schedules and history.
            Administrators keep their sign-in; everyone else&apos;s access is removed. The standard rules, shift categories and PGY roles are put back.
            Use this to clear the demo program before entering your own. <strong>It cannot be undone.</strong>
          </p>
          <StartOverForm programName={p.name} />
        </Card>
      )}
    </>
  );
}
