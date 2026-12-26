"use client";
// Load a workbook (21 Dec 2026; the Setup File and the block schedule since 26 Dec): read it (nothing saved), check what it
// adds and updates and what could not be read, then load it into the group (on the Company console, the group chosen).
import { startTransition, useActionState } from "react";
import { loadOnboarding, readOnboardingFile, type OnboardingLoad, type OnboardingRead, type WorkbookKind } from "@/app/onboarding-actions";
import { Button } from "@/components/ui/button";

const LABEL: Record<WorkbookKind, { file: string; help: string; blank: string; blankName: string }> = {
  onboarding: { file: "Filled-in onboarding workbook (.xlsx)", help: "The Cadence onboarding workbook, with the light-yellow cells filled in. Nothing is saved until you load it.",
    blank: "/cadence-onboarding-workbook.xlsx", blankName: "Download the blank onboarding workbook" },
  setup: { file: "Filled-in Cadence Setup File (.xlsx)", help: "Institutions, roles (with the shifts each can work), participants, shifts and shift categories. Nothing is saved until you load it.",
    blank: "/cadence-setup-file.xlsx", blankName: "Download the blank Setup File" },
  block: { file: "Filled-in block schedule (.xlsx)", help: "Each person's role in each interval (Block Schedule tab) and their vacations (Vacation(s) tab). People must already be participants of the group. Nothing is saved until you load it.",
    blank: "/cadence-block-schedule.xlsx", blankName: "Download the blank block schedule workbook" },
};

export function LoadOnboarding({ group, kind = "onboarding", groups }: { group?: string; kind?: WorkbookKind; groups?: { id: string; label: string }[] }) {
  const [read, readAction, reading] = useActionState<OnboardingRead, FormData>(readOnboardingFile, {});
  const [loaded, loadAction, loading] = useActionState<OnboardingLoad, FormData>(loadOnboarding, {});
  const L = LABEL[kind], into = read.groupName ?? group ?? "the group";
  return (
    <div className="max-w-5xl space-y-6" data-testid={`load-${kind}`}>
      <form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => readAction(fd)); }} className="space-y-3 rounded-md border border-line bg-white p-4">
        <input type="hidden" name="kind" value={kind} />
        <h2 className="text-base font-semibold">1. Choose the workbook</h2>
        {groups && (
          <div>
            <label htmlFor={`${kind}-group`} className="mb-1 block text-sm font-medium">Group to set up</label>
            <select id={`${kind}-group`} name="group" defaultValue="" className="h-10 w-full max-w-md rounded-md border border-line bg-white px-3 text-sm md:h-9" data-testid={`${kind}-group`}>
              <option value="" disabled>Choose a group</option>
              {groups.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}
            </select>
          </div>
        )}
        <div>
          <label htmlFor={`${kind}-file`} className="mb-1 block text-sm font-medium">{L.file}</label>
          <input id={`${kind}-file`} name="file" type="file" accept=".xlsx" className="text-sm" data-testid={`${kind}-file`} />
        </div>
        <p className="text-xs text-muted">{L.help} <a href={L.blank} download className="text-brand hover:underline">{L.blankName}</a>.</p>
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
                {n.add.length > 0 && <p className="mt-1" data-testid={n.what.startsWith("Not ") ? "left-out" : undefined}><span className={n.what.startsWith("Not ") ? "text-red-700" : "text-emerald-700"}>{n.what.startsWith("Not ") ? "Left out" : "New"} ({n.add.length}):</span> {n.add.slice(0, 12).join(", ")}{n.add.length > 12 ? ` and ${n.add.length - 12} more` : ""}</p>}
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
          <p className="text-xs text-muted">{kind === "block"
            ? <>Loading adds and updates: each person gets the role written for each interval (replacing the role they had there), new intervals are made from the dates in the header, and vacations are added as approved. Nothing already in {into} is removed, and loading the same workbook again changes nothing. People are matched by name (&ldquo;First Last&rdquo; or &ldquo;Last, First&rdquo;) or email.</>
            : <>Loading adds and updates: nothing already in {into} is removed{kind === "onboarding" ? <>, except standard rules marked &ldquo;Remove&rdquo;</> : null}. Things are matched by name (institutions by short code, participants by email), so loading the same workbook again changes nothing. Rules written in plain words are saved as drafts to review on Rules; none is used until you publish it.</>}</p>
          <form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => loadAction(fd)); }}>
            <input type="hidden" name="plan" value={read.plan} />
            <input type="hidden" name="kind" value={kind} />
            {read.group && <input type="hidden" name="group" value={read.group} />}
            <h2 className="mb-2 text-base font-semibold">3. Load it into {into}</h2>
            <Button disabled={loading} data-testid={`${kind}-load`}>{loading ? "Loading…" : `Load into ${into}`}</Button>
            {loaded.error && <p className="mt-2 text-sm text-red-700" role="alert">{loaded.error}</p>}
          </form>
        </section>
      )}
    </div>
  );
}
