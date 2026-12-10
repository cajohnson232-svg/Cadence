"use client";
// Publishing a schedule that breaks hard rules: the Publish button opens a hard stop listing every broken rule (and
// anything else to know), with Cancel and Publish anyway. No reason is asked for (Cade, 9 Dec 2026).
import { useRef } from "react";
import { Button } from "@/components/ui/button";

export function PublishAnyway({ action, violations, causes, caveats }: {
  action: (fd: FormData) => void | Promise<void>; violations: string[]; causes: string[]; caveats: string[];
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const n = violations.length;
  return (
    <>
      <Button type="button" onClick={() => ref.current?.showModal()}>Publish schedule</Button>
      <dialog ref={ref} aria-labelledby="hard-stop-title" data-testid="hard-stop"
        className="m-auto w-[min(680px,calc(100vw-2rem))] rounded-lg border border-red-200 p-0 shadow-xl backdrop:bg-slate-900/40">
        <div className="border-b border-red-200 bg-red-50 px-5 py-3">
          <h2 id="hard-stop-title" className="text-base font-semibold text-red-800">Hard stop: this schedule breaks {n} hard rule{n === 1 ? "" : "s"}</h2>
          <p className="mt-0.5 text-sm text-red-900/80">Publishing shows it to everyone exactly as it is, with these rules broken.</p>
        </div>
        <div className="max-h-[55vh] overflow-y-auto px-5 py-3 text-sm">
          <ul className="list-disc space-y-1 pl-5" data-testid="hard-stop-list">{violations.map((v, i) => <li key={i}>{v}</li>)}</ul>
          {causes.map((c, i) => <p key={i} className="mt-2 font-medium">{c}</p>)}
          {caveats.length > 0 && <p className="mt-3 text-muted" data-testid="hard-stop-also">Also: {caveats.join(", and ")}.</p>}
        </div>
        <form action={action} className="flex justify-end gap-2 border-t border-line px-5 py-3">
          <input type="hidden" name="anyway" value="on" />
          <Button type="button" variant="outline" onClick={() => ref.current?.close()} autoFocus>Cancel</Button>
          <Button variant="danger">Publish anyway</Button>
        </form>
      </dialog>
    </>
  );
}
