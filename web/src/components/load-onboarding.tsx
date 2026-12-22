"use client";
// Load a filled-in onboarding workbook (21 Dec 2026): read it (nothing saved), check what it adds and updates and what
// could not be read, then load it into the group.
import { startTransition, useActionState } from "react";
import { loadOnboarding, readOnboardingFile, type OnboardingLoad, type OnboardingRead } from "@/app/onboarding-actions";
import { Button } from "@/components/ui/button";

export function LoadOnboarding({ group }: { group: string }) {
  const [read, readAction, reading] = useActionState<OnboardingRead, FormData>(readOnboardingFile, {});
  const [loaded, loadAction, loading] = useActionState<OnboardingLoad, FormData>(loadOnboarding, {});
  return (
    <div className="max-w-5xl space-y-6">
      <form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => readAction(fd)); }} className="space-y-3 rounded-md border border-line bg-white p-4">
        <h2 className="text-base font-semibold">1. Choose the workbook</h2>
        <div>
          <label htmlFor="onb-file" className="mb-1 block text-sm font-medium">Filled-in onboarding workbook (.xlsx)</label>
          <input id="onb-file" name="file" type="file" accept=".xlsx" className="text-sm" />
        </div>
        <p className="text-xs text-muted">The Cadence onboarding workbook, with the light-yellow cells filled in. Nothing is saved until you load it.</p>
        <Button disabled={reading}>{reading ? "Reading…" : read.plan ? "Read again" : "Read the workbook"}</Button>
        {read.error && <p className="text-sm text-red-700" role="alert">{read.error}</p>}
      </form>

      {read.plan && (
        <section className="space-y-4 rounded-md border border-line bg-white p-4" data-testid="onboarding-preview">
          <h2 className="text-base font-semibold">2. Check what it holds</h2>
          <p className="text-sm" data-testid="onboarding-summary">{read.source}: {read.summary}.</p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {read.news?.filter((n) => n.add.length || n.update.length).map((n) => (
              <div key={n.what} className="rounded-md border border-line p-3 text-sm">
                <div className="font-medium">{n.what}</div>
                {n.add.length > 0 && <p className="mt-1"><span className="text-emerald-700">New ({n.add.length}):</span> {n.add.slice(0, 12).join(", ")}{n.add.length > 12 ? ` and ${n.add.length - 12} more` : ""}</p>}
                {n.update.length > 0 && <p className="mt-1"><span className="text-muted">Already here, updated ({n.update.length}):</span> {n.update.slice(0, 12).join(", ")}{n.update.length > 12 ? ` and ${n.update.length - 12} more` : ""}</p>}
              </div>
            ))}
          </div>
          {!!read.problems?.length && (
            <div className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm" data-testid="onboarding-problems">
              <div className="font-medium">Not read ({read.problems.length}): fix these in the workbook and read it again, or load the rest</div>
              <ul className="mt-1 list-disc pl-5">{read.problems.slice(0, 30).map((p, i) => <li key={i}>{p.sheet}{p.row ? `, row ${p.row}` : ""}: {p.text}</li>)}</ul>
            </div>
          )}
          <p className="text-xs text-muted">Loading adds and updates: nothing already in {group} is removed, except standard rules marked &ldquo;Remove&rdquo;. Things are matched by name (institutions by short code, participants by email), so loading the same workbook again changes nothing. Rules written in plain words are saved as drafts to review on Rules; none is used until you publish it.</p>
          <form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => loadAction(fd)); }}>
            <input type="hidden" name="plan" value={read.plan} />
            <h2 className="mb-2 text-base font-semibold">3. Load it into {group}</h2>
            <Button disabled={loading}>{loading ? "Loading…" : `Load into ${group}`}</Button>
            {loaded.error && <p className="mt-2 text-sm text-red-700" role="alert">{loaded.error}</p>}
          </form>
        </section>
      )}
    </div>
  );
}
