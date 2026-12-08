"use client";
// The landing page's demo request. Saved in Cadence and listed in the company console; nothing is emailed.
import { useActionState } from "react";
import { requestDemo } from "@/app/demo-actions";
import { DEMO_ROLES, PLANS, type DemoState } from "@/lib/demo";

export function DemoForm({ plan }: { plan?: string }) {
  const [state, action, pending] = useActionState<DemoState, FormData>(requestDemo, {});
  if (state.sent) {
    return (
      <div className="lp-sent" role="status" data-testid="demo-sent">
        <h3 className="lp-h3">Request sent</h3>
        <p>Thanks. We&apos;ll reply to {state.sent} to set up a time.</p>
      </div>
    );
  }
  const f = state.fields;
  return (
    <form action={action} className="lp-form" noValidate={false} key={state.error ? "again" : "first"}>
      {state.error && <p className="lp-form-error" role="alert">{state.error}</p>}
      <div className="lp-form-row">
        <div><label htmlFor="demo-name">Your name</label><input id="demo-name" name="name" required maxLength={120} autoComplete="name" defaultValue={f?.name} /></div>
        <div><label htmlFor="demo-email">Work email</label><input id="demo-email" name="email" type="email" required maxLength={200} autoComplete="email" defaultValue={f?.email} /></div>
      </div>
      <div className="lp-form-row">
        <div>
          <label htmlFor="demo-role">Your role</label>
          <select id="demo-role" name="role" required defaultValue={f?.role ?? ""}>
            <option value="" disabled>Choose one</option>
            {DEMO_ROLES.map((r) => <option key={r}>{r}</option>)}
          </select>
        </div>
        <div><label htmlFor="demo-org">Program or organization</label><input id="demo-org" name="organization" required maxLength={160} autoComplete="organization" defaultValue={f?.organization} /></div>
      </div>
      <div className="lp-form-row">
        <div><label htmlFor="demo-people">People you schedule <small>(optional)</small></label><input id="demo-people" name="people" type="number" min={1} inputMode="numeric" placeholder="e.g. 45" defaultValue={f?.people} /></div>
        <div>
          <label htmlFor="demo-plan">Plan you&apos;re considering</label>
          <select id="demo-plan" name="plan" defaultValue={f?.plan ?? plan ?? ""}>
            <option value="">Not sure yet</option>
            {PLANS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
      </div>
      <div><label htmlFor="demo-message">Anything we should know? <small>(optional)</small></label>
        <textarea id="demo-message" name="message" maxLength={2000} placeholder="How you schedule today, how many sites, when your next block starts" defaultValue={f?.message} /></div>
      <div className="lp-hp" aria-hidden="true"><label htmlFor="demo-website">Website</label><input id="demo-website" name="website" tabIndex={-1} autoComplete="off" /></div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 16, alignItems: "center" }}>
        <button className="lp-btn lp-btn-primary" disabled={pending}>{pending ? "Sending…" : "Request a demo"}</button>
        <p className="lp-form-note">We use these details only to reply to you.</p>
      </div>
    </form>
  );
}
