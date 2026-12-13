"use client";
// Import people from a spreadsheet: read a file or pasted rows, choose the tab, check the preview, choose the role, add.
// Both forms submit by hand rather than through the form's action: React resets a form after its action runs, which
// put the Role list back to its first choice while the page still showed "New role…" (and kept the file out of a re-read).
import { startTransition, useActionState, useState } from "react";
import { addPeople, readPeople, type AddState, type ReadState } from "@/app/import-actions";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/util";

export function ImportPeople({ roles, group }: { roles: { id: string; name: string }[]; group: string }) {
  const [read, readAction, reading] = useActionState<ReadState, FormData>(readPeople, {});
  const [added, addAction, adding] = useActionState<AddState, FormData>(addPeople, {});
  const [pick, setPick] = useState(0);
  const [role, setRole] = useState(roles.length ? "" : "new");
  const rosters = read.rosters ?? [];
  const r = rosters[Math.min(pick, rosters.length - 1)];
  const already = new Set(r?.already ?? []);
  // graduation years: from the file's column, changed here per person, or one year for everyone without one
  const [years, setYears] = useState<Record<string, string>>({});
  const [allYear, setAllYear] = useState("");
  const yearOf = (p: { email: string; graduationYear?: number | null }) => years[p.email] ?? (p.graduationYear ? String(p.graduationYear) : "");
  const okYear = (v: string) => /^\d{4}$/.test(v) && +v >= 1990 && +v <= 2100;
  const toAdd = r ? r.people.filter((p) => !already.has(p.email)).map((p) => {
    const y = yearOf(p) || allYear;
    return { ...p, graduationYear: okYear(y) ? Number(y) : null };
  }) : [];

  return (
    <div className="max-w-5xl space-y-6">
      <form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); setPick(0); startTransition(() => readAction(fd)); }} className="space-y-3 rounded-md border border-line bg-white p-4">
        <h2 className="text-base font-semibold">1. Choose the list</h2>
        <div>
          <label htmlFor="imp-file" className="mb-1 block text-sm font-medium">Excel workbook (.xlsx) or .csv</label>
          <input id="imp-file" name="file" type="file" accept=".xlsx,.csv" className="text-sm" />
        </div>
        <details>
          <summary className="cursor-pointer text-sm text-brand">Or paste rows from a spreadsheet</summary>
          <textarea name="pasted" aria-label="Pasted rows" rows={6} className="mt-2 w-full rounded-md border border-line p-2 font-mono text-xs"
            placeholder={"Name\tEmail\tCell\nLin, Jordan\tjordan.lin@hospital.org\t713-555-0100"} />
        </details>
        <p className="text-xs text-muted">It needs a header row with a name column (like &ldquo;Name&rdquo;, or &ldquo;First name&rdquo; and &ldquo;Last name&rdquo;) and an &ldquo;Email&rdquo; column. Phone and graduation year columns are used if there are any.</p>
        <Button disabled={reading}>{reading ? "Reading…" : rosters.length ? "Read again" : "Read the list"}</Button>
        {read.error && <p className="text-sm text-red-700" role="alert">{read.error}</p>}
      </form>

      {r && (
        <section className="space-y-3 rounded-md border border-line bg-white p-4" data-testid="preview">
          <h2 className="text-base font-semibold">2. Check the people</h2>
          {rosters.length > 1 && (
            <div role="radiogroup" aria-label="Tab" className="flex flex-wrap gap-2">
              {rosters.map((x, i) => (
                <button key={x.sheet} type="button" role="radio" aria-checked={i === pick} onClick={() => setPick(i)} data-testid={`tab-${x.sheet}`}
                  className={cn("rounded-full border px-3 py-1 text-sm", i === pick ? "border-brand bg-brand-soft font-medium text-brand-dark" : "border-line hover:border-slate-400")}>
                  {x.sheet} ({x.people.length})
                </button>
              ))}
            </div>
          )}
          <p className="text-sm" data-testid="preview-summary">
            {r.people.length} {r.people.length === 1 ? "person" : "people"} found in {r.sheet === "Pasted rows" ? "the pasted rows" : `${read.source}, ${r.sheet}`}, using the columns {r.columns.map((c) => `“${c}”`).join(", ")}.
            {already.size > 0 && ` ${already.size} already in ${group} will be skipped.`}
          </p>
          {r.problems.length > 0 && (
            <div className="rounded-md bg-amber-50 p-3 text-sm" data-testid="problems">
              <p className="font-medium">{r.problems.length} {r.problems.length === 1 ? "row is" : "rows are"} left out:</p>
              <ul className="mt-1 list-disc pl-5">{r.problems.slice(0, 50).map((p) => <li key={p.row}>Row {p.row}{p.what ? ` (${p.what})` : ""}: {p.reason}</li>)}</ul>
            </div>
          )}
          <div className="max-h-[420px] overflow-auto rounded-md border border-line">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-surface text-left text-xs text-muted"><tr><th className="px-3 py-2">Row</th><th className="px-3 py-2">First name</th><th className="px-3 py-2">Last name</th><th className="px-3 py-2">Email</th><th className="px-3 py-2">Phone</th><th className="px-3 py-2">Graduation year <span className="font-normal">(recommended for data tracking)</span></th><th className="px-3 py-2"></th></tr></thead>
              <tbody className="divide-y divide-line">
                {r.people.map((p) => (
                  <tr key={p.email} className={already.has(p.email) ? "text-muted" : ""}>
                    <td className="px-3 py-1.5 tabular-nums text-muted">{p.row}</td><td className="px-3 py-1.5">{p.firstName}</td><td className="px-3 py-1.5">{p.lastName}</td>
                    <td className="px-3 py-1.5">{p.email}</td><td className="px-3 py-1.5 tabular-nums">{p.phone ?? "—"}</td>
                    <td className="px-3 py-1">
                      <input aria-label={`Graduation year for ${p.firstName} ${p.lastName}`} data-testid="grad-year" inputMode="numeric" maxLength={4}
                        value={yearOf(p)} placeholder={allYear || "—"} onChange={(e) => setYears({ ...years, [p.email]: e.target.value.replace(/\D/g, "") })}
                        className={cn("h-7 w-20 rounded border px-1.5 text-sm tabular-nums", yearOf(p) && !okYear(yearOf(p)) ? "border-red-400" : "border-line")} />
                    </td>
                    <td className="px-3 py-1.5 text-xs">{already.has(p.email) ? "Already in this group" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {r && (
        <form onSubmit={(e) => { e.preventDefault(); const fd = new FormData(e.currentTarget); startTransition(() => addAction(fd)); }} className="space-y-3 rounded-md border border-line bg-white p-4">
          <h2 className="text-base font-semibold">3. Add them to {group}</h2>
          <input type="hidden" name="people" value={JSON.stringify(toAdd)} />
          <div className="flex flex-wrap items-start gap-3">
            <div>
              <label htmlFor="imp-role" className="mb-1 block text-sm font-medium">Role</label>
              <select id="imp-role" name="roleId" value={role} onChange={(e) => setRole(e.target.value)} className="h-9 rounded-md border border-line bg-white px-2 text-sm">
                {roles.length > 0 && <option value="" disabled>Choose a role</option>}
                {roles.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                <option value="new">New role…</option>
              </select>
            </div>
            <div>
              <label htmlFor="imp-grad" className="mb-1 block text-sm font-medium">Graduation year <span className="font-normal text-muted">(optional)</span></label>
              <input id="imp-grad" inputMode="numeric" maxLength={4} placeholder="e.g. 2028" value={allYear} onChange={(e) => setAllYear(e.target.value.replace(/\D/g, ""))}
                className={cn("h-9 w-28 rounded-md border px-2 text-sm tabular-nums", allYear && !okYear(allYear) ? "border-red-400" : "border-line")} />
              <p className="mt-1 text-xs text-muted">Recommended for Data Tracking. Used for everyone above without a year of their own.</p>
            </div>
            {role === "new" && (
              <div>
                <label htmlFor="imp-newrole" className="mb-1 block text-sm font-medium">New role&apos;s name</label>
                <input id="imp-newrole" name="newRole" placeholder="Attending" maxLength={60} className="h-9 rounded-md border border-line px-2 text-sm" />
              </div>
            )}
          </div>
          <p className="text-sm text-muted">They are added as participants only. No sign-ins are made and nobody is notified; give sign-ins from Sign-in &amp; access when you&apos;re ready.</p>
          <Button disabled={adding || !toAdd.length}>{adding ? "Adding…" : toAdd.length ? `Add ${toAdd.length} ${toAdd.length === 1 ? "person" : "people"}` : "Nobody new to add"}</Button>
          {added.error && <p className="text-sm text-red-700" role="alert">{added.error}</p>}
        </form>
      )}
    </div>
  );
}
