"use client";

// The one rule form: pick a template, fill in its typed parameters, choose who it applies to (the whole program, or
// one or more institutions, roles or participants), hard or soft (with priority and weight), and when it is active.
// Saved as a draft, or saved and published by an administrator. Beside it, a conversation with the AI about the rule
// that can propose changes to the form (applied only when the administrator presses "Use these changes").
import Link from "@/components/glink";
import { useActionState, useMemo, useState } from "react";
import lib from "@/lib/rule-templates.json";
import type { RuleDraft, RuleFormState, RuleRefs, RuleScope } from "@/lib/rule-types";
import { SCOPE_REF } from "@/lib/rule-types";
import type { ChatTurn, RuleChange, RuleChatAnswer } from "@/lib/rule-chat";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { DOW, cn } from "@/lib/util";
import { describeGeneral, type Match } from "@/lib/rule-words";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const TEMPLATES = lib.templates as Any[];
const ACGME = new Set<string>((lib as Any).acgme ?? []);
const GROUPS = [...new Set(TEMPLATES.map((t) => t.group as string))];
const SCOPES: [RuleScope, string][] = [["PROGRAM", "Whole program"], ["INSTITUTION", "Institutions"], ["ROLE", "Roles"], ["PARTICIPANT", "Participants"]];
const LABELS: Record<string, string> = {
  n: "Number", hours: "Hours", ratio: "Multiple of the shift length", days: "Days", percent: "Percent", max_length: "Longest run (nights)",
  tolerance_shifts: "Allowed difference (shifts)", area_a: "First area", area_b: "Second area", min: "Minimum", max: "Maximum",
  weekdays: "On these days of the week", start: "From this time of day", category_ids: "These shift types", institution_ids: "At these places",
  participant_id: "The other person", together: "They must be on shift together (untick for: must NOT be together)", shift_id: "Shift", role_id: "Role",
  count: "How many", text: "The restriction, in words",
  match: "Which shifts count", op: "At most or at least", unit: "Count", per: "Over", first: "After or before what", direction: "Direction",
  within: "Within this many days", then: "Shifts not allowed then",
  pct: "Percent", first_institution_id: "First at", first_pct: "For this percent of the interval's days", then_institution_id: "Then at",
  part: "Which days", except_last_day: "Except the interval's last day (they can work it)", plus_days: "And this many days more (optional)", when: "Which day",
};
const ENUMS: Record<string, Record<string, string>> = {
  op: { max: "At most", min: "At least" },
  unit: { shifts: "shifts", hours: "hours of shifts", periods_on: "weeks / weekends / days that have one", periods_off: "weeks / weekends / days that have none" },
  per: { window: "the whole interval", rolling: "any N days in a row", week: "each week (Mon–Sun)", weekend: "each weekend", day: "each day" },
  direction: { after: "after", before: "before" },
  part: { first: "the first days of the interval", last: "the last days of the interval" },
  when: { day_before_start: "the day before this role's interval begins", day_after_end: "the day after this role's interval ends" },
};
const EVENTS: Record<string, string> = { vacation: "vacation", academic: "academic time", time_off: "time off (vacation or required day off)", request_off: "a day requested off" };
const SCOPE_WORD: Record<string, string> = { PROGRAM: "the whole program", INSTITUTION: "institutions", ROLE: "roles", PARTICIPANT: "participants" };

type ChatFn = (ruleId: string | null, history: ChatTurn[], message: string, draft: RuleDraft) => Promise<RuleChatAnswer | { error: string }>;
type Msg = ChatTurn & { change?: RuleChange | null; by?: string; applied?: boolean; readBack?: string };
type ExamplesFn = (draft: RuleDraft) => Promise<{ where: string; covered: number; examples: { name: string; text: string }[]; unmatched: number } | { error: string }>;

export function RuleForm({ action, initial, refs, cancelHref, canPublish, published = false, goals = [], chat, chatHistory = [], ruleId = null, starters, examples }: {
  action: (prev: RuleFormState, fd: FormData) => Promise<RuleFormState>;
  initial: RuleDraft;
  refs: RuleRefs;
  cancelHref: string;
  canPublish: boolean;
  published?: boolean;
  goals?: { priority: number; label: string }[];
  chat?: ChatFn;
  chatHistory?: Msg[];
  ruleId?: string | null;
  starters?: string[];
  examples?: ExamplesFn;
}) {
  const [tried, setTried] = useState<Awaited<ReturnType<ExamplesFn>> | null>(null);
  const [trying, setTrying] = useState(false);
  const [state, formAction, pending] = useActionState(action, {} as RuleFormState);
  const [d, setD] = useState<RuleDraft>(state.draft ?? initial);
  const [find, setFind] = useState("");
  const t = TEMPLATES.find((x) => x.key === d.template);
  const set = (patch: Partial<RuleDraft>) => setD((p) => ({ ...p, ...patch }));
  const setParam = (k: string, v: Any) => setD((p) => ({ ...p, params: { ...p.params, [k]: v } }));
  const err = (k: string) => state.errors?.[k];
  const Err = ({ k }: { k: string }) => (err(k) ? <p className="mt-1 text-xs font-medium text-red-700">{err(k)}</p> : null);
  const bad = (k: string) => (err(k) ? "border-red-400" : undefined);

  const pickTemplate = (key: string) => {
    const nt = TEMPLATES.find((x) => x.key === key);
    const params: Record<string, Any> = {};
    if (nt) for (const [k, s] of Object.entries<Any>(nt.params.properties ?? {})) if (s.type === "boolean") params[k] = false;
    if (key === "count") Object.assign(params, { op: "max", unit: "shifts", per: "window", match: {} });
    if (key === "sequence") Object.assign(params, { first: { event: "vacation" }, direction: "after", within: 1, then: {} });
    if (key === "share_of_shifts") Object.assign(params, { op: "min", match: {} });
    if (key === "interval_days_off") Object.assign(params, { part: "first" });
    if (key === "rotation_boundary") Object.assign(params, { when: "day_before_start" });
    const scope = nt && !nt.scopes.includes(d.scope) ? nt.scopes[0] : d.scope;
    set({
      template: key, params, scope, targetIds: scope === d.scope ? d.targetIds : [],
      level: nt && !nt.levels.includes(d.level) ? nt.levels[0] : d.level,
      needsReview: key === "custom" ? true : d.template === "custom" ? false : d.needsReview,
    });
  };
  const applyChange = (c: RuleChange) => {
    const nt = TEMPLATES.find((x) => x.key === c.template);
    setD((p) => ({ ...p, ...c, needsReview: c.template === "custom" ? true : p.template === "custom" && c.template !== "custom" ? false : p.needsReview, params: { ...(nt ? Object.fromEntries(Object.entries<Any>(nt.params.properties ?? {}).filter(([, s]) => s.type === "boolean").map(([k]) => [k, false])) : {}), ...c.params } }));
  };
  const name = (ref: keyof RuleRefs, id: string) => {
    const label = refs[ref].find((o) => o.value === id)?.label ?? "?";
    return ref === "Institution" ? label.replace(/^.*? · /, "") : ref === "Participant" ? label.replace(/ \(.*\)$/, "") : label;
  };
  const sentence = () => {
    if (!t) return "";
    if (["count", "sequence", "share_of_shifts", "site_by_days", "interval_days_off", "rotation_boundary"].includes(t.key)) {
      const names: Record<string, string> = {};
      for (const ref of ["ShiftCategory", "Institution", "Shift"] as const) for (const o of refs[ref]) names[o.value] = name(ref, o.value);
      if (t.key !== "count" && t.key !== "sequence") return describeGeneral(t.key, d.params, names) ?? "";
      return describeGeneral(t.key, { op: "max", per: "window", unit: "shifts", direction: "after", within: 1, ...d.params, n: d.params.n ?? "…", first: d.params.first ?? { event: "vacation" } }, names) ?? "";
    }
    if (t.key === "unavailable") {
      const p = d.params, parts: string[] = [];
      if (p.category_ids?.length) parts.push(p.category_ids.map((i: string) => name("ShiftCategory", i)).join("/") + " shifts");
      if (p.institution_ids?.length) parts.push("at " + p.institution_ids.map((i: string) => name("Institution", i)).join(", "));
      if (p.weekdays?.length) parts.push("on " + [...p.weekdays].sort().map((i: number) => DOW[i]).join(", "));
      if (p.start) parts.push(`from ${p.start}${p.hours ? ` for ${p.hours}h` : ""}`);
      return "Cannot work " + (parts.length ? parts.join(" ") : "at all");
    }
    return (t.sentence as string).replace(/\{(\w+)\}/g, (_, k) => {
      const s = t.params.properties?.[k], v = d.params[k];
      if (k === "together") return v ? "Must" : "Must not";
      if (v === undefined || v === "" || v === null) return "…";
      return s?.["x-ref"] ? name(s["x-ref"], v) : String(v);
    });
  };
  const who = d.scope === "PROGRAM" ? "everyone" : d.targetIds.length ? d.targetIds.map((id) => name(SCOPE_REF[d.scope as Exclude<RuleScope, "PROGRAM">], id)).join(", ") : `(choose ${SCOPE_WORD[d.scope]})`;
  const when = d.activeFrom || d.activeTo ? `from ${d.activeFrom || "the start"} to ${d.activeTo || "no end date"}` : "always (ongoing)";
  const engineNote = !t ? "" : t.key === "custom" ? "Free text: the engine cannot enforce it. Pick a template if one fits; otherwise it can be kept as a note."
    : d.needsReview ? "Flagged for review: not used by the engine until someone reviews it and an administrator publishes it."
      : t.solver !== "enforced" ? `Stored only: ${t.solverNote ?? "the engine does not enforce this yet."}`
        : d.level === "HARD" ? "The engine never breaks this rule once it is published." : `A goal: the engine works on it in priority order (priority ${d.priority || "?"}), once it is published.`;

  const param = (k: string, s: Any) => {
    const v = d.params[k];
    const id = "p_" + k;
    const label = t.key === "unavailable" && k === "hours" ? "For this many hours" : LABELS[k] ?? k;
    const ref = s["x-ref"] ?? s.items?.["x-ref"];
    if (s.$ref)
      return <div key={k} className="sm:col-span-2"><Label>{label}</Label><MatchEditor value={v ?? {}} onChange={(m) => setParam(k, m)} refs={refs} /><Err k={`params.${k}`} /></div>;
    if (s.oneOf) {                                         // after/before: an event, or shifts that match
      const ev = v?.event ?? (v?.match ? "" : "vacation");
      return (
        <div key={k} className="sm:col-span-2"><Label htmlFor={id}>{label}</Label>
          <Select id={id} value={v?.match ? "__shift" : ev} onChange={(e) => setParam(k, e.target.value === "__shift" ? { match: {} } : { event: e.target.value })}>
            {Object.entries(EVENTS).map(([x, l]) => <option key={x} value={x}>{l}</option>)}<option value="__shift">a shift (choose which)</option>
          </Select>
          {v?.match && <div className="mt-2"><MatchEditor value={v.match} onChange={(m) => setParam(k, { match: m })} refs={refs} /></div>}
          <Err k={`params.${k}`} /></div>
      );
    }
    if (s.enum) {
      return (
        <div key={k}><Label htmlFor={id}>{label}</Label>
          <Select id={id} value={v ?? s.enum[0]} onChange={(e) => setParam(k, e.target.value)}>
            {s.enum.map((x: string) => <option key={x} value={x}>{ENUMS[k]?.[x] ?? x}</option>)}
          </Select><Err k={`params.${k}`} /></div>
      );
    }
    if (t.key === "count" && k === "days" && d.params.per !== "rolling") return null;
    if (s.type === "boolean")
      return <label key={k} className="flex items-start gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={!!v} onChange={(e) => setParam(k, e.target.checked)} className="mt-0.5 size-4 accent-[var(--color-brand)]" />{label}</label>;
    if (s.type === "array" && s.items?.type === "integer")
      return (
        <div key={k} className="sm:col-span-2"><Label>{label}</Label>
          <div className="flex flex-wrap gap-1.5">{DOW.map((dn, i) => (
            <label key={dn} className="flex cursor-pointer items-center gap-1.5 rounded-md border border-line bg-white px-2.5 py-1.5 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-soft">
              <input type="checkbox" className="size-3.5 accent-[var(--color-brand)]" checked={(v ?? []).includes(i)}
                onChange={(e) => setParam(k, e.target.checked ? [...(v ?? []), i] : (v ?? []).filter((x: number) => x !== i))} />{dn}
            </label>))}
          </div><Err k={`params.${k}`} /></div>
      );
    if (s.type === "array")
      return (
        <div key={k} className="sm:col-span-2"><Label>{label}</Label>
          <div className="grid gap-x-4 gap-y-1 rounded-md border border-line bg-white p-3 sm:grid-cols-2">{refs[ref as keyof RuleRefs].map((o) => (
            <label key={o.value} className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={(v ?? []).includes(o.value)}
                onChange={(e) => setParam(k, e.target.checked ? [...(v ?? []), o.value] : (v ?? []).filter((x: string) => x !== o.value))} />{o.label}
            </label>))}
          </div><Err k={`params.${k}`} /></div>
      );
    if (ref)
      return (
        <div key={k}><Label htmlFor={id}>{label}</Label>
          <Select id={id} value={v ?? ""} onChange={(e) => setParam(k, e.target.value)} className={bad(`params.${k}`)}>
            <option value="">Choose…</option>{refs[ref as keyof RuleRefs].map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
          </Select><Err k={`params.${k}`} /></div>
      );
    if (k === "text")
      return <div key={k} className="sm:col-span-2"><Label htmlFor={id}>{label}</Label><Textarea id={id} value={v ?? ""} onChange={(e) => setParam(k, e.target.value)} className={bad(`params.${k}`)} /><Err k={`params.${k}`} /></div>;
    const time = s.type === "string" && s.pattern;
    return (
      <div key={k}><Label htmlFor={id}>{label}</Label>
        <Input id={id} type={time ? "time" : "number"} value={v ?? ""} min={s.minimum} max={s.maximum} step={s.type === "integer" ? 1 : time ? undefined : "any"}
          onChange={(e) => setParam(k, e.target.value)} className={bad(`params.${k}`)} /><Err k={`params.${k}`} /></div>
    );
  };

  const targetChoices = d.scope === "PROGRAM" ? [] : refs[SCOPE_REF[d.scope as Exclude<RuleScope, "PROGRAM">]];
  const shown = targetChoices.filter((o) => !find || o.label.toLowerCase().includes(find.toLowerCase()));
  const acgmeProgram = t && ACGME.has(t.key) && d.scope === "PROGRAM";

  return (
    <div className={cn("grid gap-6", chat && "lg:grid-cols-[minmax(0,1fr)_380px]")}>
      <form action={formAction} className="space-y-5" noValidate>
        <input type="hidden" name="draft" value={JSON.stringify(d)} />
        {state.message && <div role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{state.message}</div>}
        <div>
          <Label htmlFor="template">Rule template<span className="text-red-600"> *</span></Label>
          <Select id="template" value={d.template} onChange={(e) => pickTemplate(e.target.value)} className={bad("template")}>
            <option value="">Choose a template…</option>
            {GROUPS.map((g) => <optgroup key={g} label={g}>{TEMPLATES.filter((x) => x.group === g).map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</optgroup>)}
          </Select>
          <Err k="template" />
        </div>
        {t && (
          <>
            <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
              {Object.entries<Any>(t.params.properties ?? {}).map(([k, s]) => param(k, s))}
              {err("params") && <p className="text-xs font-medium text-red-700 sm:col-span-2">{err("params")}</p>}
            </div>

            <fieldset>
              <legend className="mb-1.5 text-sm font-medium">Applies to<span className="text-red-600"> *</span></legend>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Applies to">
                {SCOPES.map(([k, l]) => {
                  const ok = t.scopes.includes(k);
                  return (
                    <label key={k} title={ok ? undefined : `"${t.label}" can be set for ${t.scopes.map((x: string) => SCOPE_WORD[x]).join(", ")} only`}
                      className={cn("flex items-center gap-2 rounded-md border border-line bg-white px-3 py-1.5 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-soft", !ok && "cursor-not-allowed opacity-45")}>
                      <input type="radio" name="scope-radio" value={k} checked={d.scope === k} disabled={!ok}
                        onChange={() => { set({ scope: k, targetIds: [] }); setFind(""); }} className="accent-[var(--color-brand)]" />{l}
                    </label>
                  );
                })}
              </div>
              {t.scopes.length < 4 && <p className="mt-1 text-xs text-muted">This kind of rule can be set for {t.scopes.map((x: string) => SCOPE_WORD[x]).join(" or ")}{t.solverNote ? `. ${t.solverNote}` : "."}</p>}
              <Err k="scope" />
              {d.scope !== "PROGRAM" && (
                <div className="mt-2 rounded-md border border-line bg-white p-3" data-testid="targets">
                  <div className="mb-2 flex flex-wrap items-center gap-2">
                    {targetChoices.length > 8 && <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder={`Find ${SCOPE_WORD[d.scope]}…`} className="h-8 w-full sm:w-56" aria-label="Find" />}
                    <button type="button" className="text-xs text-brand hover:underline" onClick={() => set({ targetIds: [...new Set([...d.targetIds, ...shown.map((o) => o.value)])] })}>Select {find ? "these" : "all"}</button>
                    <button type="button" className="text-xs text-brand hover:underline" onClick={() => set({ targetIds: [] })}>Clear</button>
                    <span className="ml-auto text-xs text-muted">{d.targetIds.length} chosen</span>
                  </div>
                  <div className="grid max-h-56 gap-x-4 gap-y-1 overflow-y-auto sm:grid-cols-2">
                    {shown.map((o) => (
                      <label key={o.value} className="flex items-center gap-2 text-sm">
                        <input type="checkbox" className="size-4 accent-[var(--color-brand)]" checked={d.targetIds.includes(o.value)}
                          onChange={(e) => set({ targetIds: e.target.checked ? [...d.targetIds, o.value] : d.targetIds.filter((x) => x !== o.value) })} />{o.label}
                      </label>
                    ))}
                  </div>
                  {d.scope === "INSTITUTION" && <p className="mt-2 text-xs text-muted">Applies to everyone assigned to one of these institutions in the interval.</p>}
                </div>
              )}
              <Err k="targetIds" />
            </fieldset>

            <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <Label>Level<span className="text-red-600"> *</span></Label>
                <div className="flex flex-wrap gap-2">
                  {([["HARD", "Hard: must never be broken"], ["SOFT", "Soft: a goal, with a priority"]] as const).map(([k, l]) => {
                    const ok = t.levels.includes(k) && !(acgmeProgram && k === "SOFT");
                    return (
                      <label key={k} className={cn("flex items-center gap-2 rounded-md border border-line bg-white px-3 py-1.5 text-sm has-[:checked]:border-brand has-[:checked]:bg-brand-soft", !ok && "cursor-not-allowed opacity-45")}>
                        <input type="radio" name="level-radio" checked={d.level === k} disabled={!ok} onChange={() => set({ level: k })} className="accent-[var(--color-brand)]" />{l}
                      </label>
                    );
                  })}
                </div>
                {acgmeProgram ? <p className="mt-1 text-xs text-muted">An ACGME limit for the whole program is always hard. To make it a softer goal for some people, add a stricter rule for them.</p>
                  : t.levels.length < 2 ? <p className="mt-1 text-xs text-muted">This kind of rule is always {t.levels[0].toLowerCase()}.</p> : null}
                <Err k="level" />
              </div>
              {d.level === "SOFT" && (
                <>
                  <div><Label htmlFor="priority">Priority<span className="text-red-600"> *</span></Label><Input id="priority" type="number" min={1} max={99} value={d.priority} onChange={(e) => set({ priority: e.target.value })} className={bad("priority")} />
                    <p className="mt-1 text-xs text-muted">1 is worked on first. A goal never gets worse to help a later one.</p><Err k="priority" /></div>
                  <div><Label htmlFor="weight">Weight (1–10)</Label><Input id="weight" type="number" min={1} max={10} value={d.weight} onChange={(e) => set({ weight: e.target.value })} className={bad("weight")} />
                    <p className="mt-1 text-xs text-muted">How much it counts next to rules with the same priority</p><Err k="weight" /></div>
                  {!!goals.length && (
                    <details className="text-xs text-muted sm:col-span-2" data-testid="goal-order">
                      <summary className="cursor-pointer text-brand">Current goal order</summary>
                      <ol className="mt-1 space-y-0.5">{goals.map((g, i) => <li key={i}><span className="inline-block w-6 font-medium text-ink">{g.priority}</span>{g.label}</li>)}</ol>
                    </details>
                  )}
                </>
              )}
              <div><Label htmlFor="activeFrom">Active from</Label><Input id="activeFrom" type="date" value={d.activeFrom} onChange={(e) => set({ activeFrom: e.target.value })} /><p className="mt-1 text-xs text-muted">Blank = from the start</p></div>
              <div><Label htmlFor="activeTo">Active until</Label><Input id="activeTo" type="date" value={d.activeTo} onChange={(e) => set({ activeTo: e.target.value })} className={bad("activeTo")} /><p className="mt-1 text-xs text-muted">Blank = ongoing</p><Err k="activeTo" /></div>
              <div className="sm:col-span-2"><Label htmlFor="notes">Notes</Label><Textarea id="notes" value={d.notes} onChange={(e) => set({ notes: e.target.value })} /></div>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d.enabled} onChange={(e) => set({ enabled: e.target.checked })} className="size-4 accent-[var(--color-brand)]" />Switched on</label>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d.needsReview || t.key === "custom"} disabled={t.key === "custom"} onChange={(e) => set({ needsReview: e.target.checked })} className="size-4 accent-[var(--color-brand)]" />Flag for review</label>
            </div>

            <div className="rounded-md bg-surface px-3 py-2 text-sm" data-testid="rule-sentence">
              <div><span className="text-muted">Reads as: </span>{sentence()}</div>
              <div><span className="text-muted">For: </span>{who}<span className="text-muted"> · </span>{d.level === "HARD" ? "hard" : `soft, priority ${d.priority || "?"}, weight ${d.weight || "?"}`}<span className="text-muted"> · </span>{when}</div>
            </div>
            {examples && ["count", "sequence", "max_shifts_per_week", "max_nights_in_a_row", "no_night_then_day", "weekends_per_interval", "max_shifts_per_interval",
              "max_nights_per_interval", "max_night_runs", "max_days_in_a_row", "max_consecutive_shifts", "unavailable", "max_hours_rolling_week", "min_hours_off_between_shifts"].includes(t.key) && (
              <div className="text-sm">
                <button type="button" className="text-brand hover:underline" disabled={trying} onClick={async () => { setTrying(true); setTried(await examples(d)); setTrying(false); }} data-testid="try-rule">
                  {trying ? "Checking…" : "Try it on the latest schedule"}</button>
                {tried && ("error" in tried ? <p className="mt-1 text-amber-800">{tried.error}</p> : (
                  <div className="mt-1 rounded-md bg-surface p-2" data-testid="rule-examples">
                    On {tried.where}: covers {tried.covered} {tried.covered === 1 ? "person" : "people"}; would have caught {tried.examples.length || "nothing"}.
                    {tried.examples.length > 0 && <ul className="mt-1 list-disc pl-5 text-xs">{tried.examples.map((e, i) => <li key={i}><b>{e.name}</b>: {e.text}</li>)}</ul>}
                  </div>
                ))}
              </div>
            )}
            <div className={cn("rounded-md px-3 py-2 text-sm", t.solver === "enforced" && !d.needsReview && t.key !== "custom" ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-800")} data-testid="engine-note">{engineNote}</div>
          </>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {canPublish && <Button type="submit" name="intent" value="publish" disabled={pending || !t || d.needsReview || t?.key === "custom"} title={d.needsReview ? "Review it first" : undefined}>{pending ? "Saving…" : published ? "Save (stays published)" : "Save and publish"}</Button>}
          <Button type="submit" name="intent" value="draft" variant={canPublish ? "outline" : undefined} disabled={pending || !t}>{pending ? "Saving…" : published ? "Save as draft (unpublish)" : "Save as draft"}</Button>
          <Link href={cancelHref} className={buttonVariants({ variant: "ghost" })}>Cancel</Link>
          {!canPublish && <span className="text-xs text-muted">{published ? "Saving takes it out of use until an administrator publishes it again." : "An administrator publishes it."}</span>}
        </div>
      </form>
      {chat && <RuleChat chat={chat} ruleId={ruleId} draft={d} initial={chatHistory} onApply={applyChange} name={name} starters={starters} />}
    </div>
  );
}

function RuleChat({ chat, ruleId, draft, initial, onApply, name, starters }: {
  chat: ChatFn; ruleId: string | null; draft: RuleDraft; initial: Msg[]; onApply: (c: RuleChange) => void; name: (ref: keyof RuleRefs, id: string) => string; starters?: string[];
}) {
  const [msgs, setMsgs] = useState<Msg[]>(initial);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const by = useMemo(() => [...msgs].reverse().find((m) => m.by)?.by, [msgs]);
  const send = async (q?: string) => {
    const message = (q ?? text).trim();
    if (!message || busy) return;
    setBusy(true); setError("");
    const history = msgs.map(({ role, content }) => ({ role, content }));
    setMsgs((m) => [...m, { role: "user", content: message }]); setText("");
    const r = await chat(ruleId, history, message, draft);
    setBusy(false);
    if ("error" in r) { setError(r.error); return; }
    setMsgs((m) => [...m, { role: "assistant", content: r.reply, change: r.change, readBack: r.readBack, by: r.fellBack ? `${r.by}, because ${r.fellBack}` : r.by }]);
  };
  const summary = (c: RuleChange) => {
    const t = TEMPLATES.find((x) => x.key === c.template);
    const ref = c.scope === "PROGRAM" ? null : SCOPE_REF[c.scope as Exclude<RuleScope, "PROGRAM">];
    return `${t?.label ?? c.template} · ${ref ? c.targetIds.map((id) => name(ref, id)).join(", ") || "nobody chosen" : "whole program"} · ${c.level === "HARD" ? "hard" : `soft, priority ${c.priority}`}`
      + (c.activeFrom || c.activeTo ? ` · ${c.activeFrom || "…"} to ${c.activeTo || "…"}` : "");
  };
  return (
    <aside className="flex h-fit flex-col rounded-lg border border-line bg-white lg:sticky lg:top-4" aria-label="Talk it through with AI" data-testid="rule-chat">
      <div className="border-b border-line px-4 py-2.5">
        <div className="text-sm font-semibold">Talk it through with AI</div>
        <div className="text-xs text-muted">Ask what the rule does, whether it should be hard or soft, or ask for a change. Changes go into the form only when you press “Use these changes”; nothing is saved until you save.</div>
      </div>
      <div className="max-h-[28rem] min-h-40 space-y-3 overflow-y-auto px-4 py-3" data-testid="chat-log">
        {!msgs.length && (
          <div className="space-y-1.5 text-xs text-muted">
            <div>For example:</div>
            {(starters ?? ["Should this be hard or soft?", "Make this apply to PGY-1s and PGY-2s only", "Only from January 10 to January 24", "What priority should this have?"]).map((e) => (
              <button key={e} type="button" onClick={() => send(e)} className="block rounded border border-line bg-surface px-2 py-1 text-left hover:bg-brand-soft">{e}</button>
            ))}
          </div>
        )}
        {msgs.map((m, i) => (
          <div key={i} className={cn("text-sm", m.role === "user" ? "ml-6 rounded-lg bg-brand-soft px-3 py-2" : "mr-2")}>
            <div className="whitespace-pre-wrap">{m.content}</div>
            {m.change && (
              <div className="mt-2 rounded-md border border-brand/40 bg-surface p-2 text-xs">
                <div className="mb-1 font-medium">Proposed change</div>
                <div className="text-muted" data-testid="chat-read-back">{m.readBack ?? summary(m.change)}</div>
                <button type="button" disabled={m.applied} onClick={() => { onApply(m.change!); setMsgs((all) => all.map((x, j) => (j === i ? { ...x, applied: true } : x))); }}
                  className="mt-1.5 rounded bg-brand px-2 py-1 font-medium text-white disabled:opacity-50">{m.applied ? "Put in the form" : "Use these changes"}</button>
              </div>
            )}
          </div>
        ))}
        {busy && <div className="text-xs text-muted">Thinking…</div>}
        {error && <div role="alert" className="text-xs font-medium text-red-700">{error}</div>}
      </div>
      <div className="border-t border-line p-3">
        <Textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
          placeholder="Ask about this rule, or describe a change…" className="min-h-16" aria-label="Message" />
        <div className="mt-2 flex items-center gap-2">
          <Button type="button" size="sm" onClick={() => send()} disabled={busy || !text.trim()}>Send</Button>
          {by && <span className="truncate text-xs text-muted" title={by}>Answered by {by}</span>}
        </div>
      </div>
    </aside>
  );
}

/** Which shifts a general rule counts or forbids. Everything left empty matches every shift. */
function MatchEditor({ value, onChange, refs }: { value: Match; onChange: (m: Match) => void; refs: RuleRefs }) {
  const m = value ?? {};
  const set = (patch: Partial<Match>) => {
    const next: Any = { ...m, ...patch };
    for (const k of Object.keys(next)) if (next[k] === undefined || next[k] === "" || (Array.isArray(next[k]) && !next[k].length)) delete next[k];
    onChange(next);
  };
  const toggle = (k: "category_ids" | "institution_ids" | "shift_ids", id: string, on: boolean) => set({ [k]: on ? [...(m[k] ?? []), id] : (m[k] ?? []).filter((x) => x !== id) });
  const box = "flex items-center gap-1.5 rounded border border-line bg-white px-2 py-1 text-xs has-[:checked]:border-brand has-[:checked]:bg-brand-soft";
  return (
    <div className="space-y-2 rounded-md border border-line bg-surface p-3 text-sm" data-testid="match-editor">
      <div className="flex flex-wrap items-center gap-1.5"><span className="w-28 text-xs text-muted">Shift types</span>
        {refs.ShiftCategory.map((o) => <label key={o.value} className={box}><input type="checkbox" className="size-3.5" checked={(m.category_ids ?? []).includes(o.value)} onChange={(e) => toggle("category_ids", o.value, e.target.checked)} />{o.label}</label>)}
        <Select value={m.nights === undefined ? "" : m.nights ? "yes" : "no"} onChange={(e) => set({ nights: e.target.value === "" ? undefined : e.target.value === "yes" })} className="h-7 w-auto text-xs" aria-label="Nights">
          <option value="">nights or not</option><option value="yes">nights only</option><option value="no">no nights</option>
        </Select>
      </div>
      <div className="flex flex-wrap items-center gap-1.5"><span className="w-28 text-xs text-muted">Places</span>
        {refs.Institution.map((o) => <label key={o.value} className={box}><input type="checkbox" className="size-3.5" checked={(m.institution_ids ?? []).includes(o.value)} onChange={(e) => toggle("institution_ids", o.value, e.target.checked)} />{o.label.replace(/^.*? · /, "")}</label>)}
      </div>
      <div className="flex flex-wrap items-center gap-1.5"><span className="w-28 text-xs text-muted">Days</span>
        {DOW.map((dn, i) => <label key={dn} className={box}><input type="checkbox" className="size-3.5" checked={(m.weekdays ?? []).includes(i)} onChange={(e) => set({ weekdays: e.target.checked ? [...(m.weekdays ?? []), i].sort() : (m.weekdays ?? []).filter((x) => x !== i) })} />{dn}</label>)}
        <Select value={m.weekend === undefined ? "" : m.weekend ? "yes" : "no"} onChange={(e) => set({ weekend: e.target.value === "" ? undefined : e.target.value === "yes" })} className="h-7 w-auto text-xs" aria-label="Weekend">
          <option value="">any day</option><option value="yes">weekends only</option><option value="no">weekdays only</option>
        </Select>
      </div>
      <div className="flex flex-wrap items-center gap-1.5"><span className="w-28 text-xs text-muted">Starting between</span>
        <Input type="time" value={m.start_from ?? ""} onChange={(e) => set({ start_from: e.target.value || undefined })} className="h-7 w-28 text-xs" aria-label="Starting from" />
        <span className="text-xs">and</span>
        <Input type="time" value={m.start_to ?? ""} onChange={(e) => set({ start_to: e.target.value || undefined })} className="h-7 w-28 text-xs" aria-label="Starting before" />
        <span className="ml-3 text-xs text-muted">Length</span>
        <Input type="number" min={0} step="any" placeholder="min h" value={m.min_hours ?? ""} onChange={(e) => set({ min_hours: e.target.value ? Number(e.target.value) : undefined })} className="h-7 w-20 text-xs" aria-label="At least hours" />
        <Input type="number" min={0} step="any" placeholder="max h" value={m.max_hours ?? ""} onChange={(e) => set({ max_hours: e.target.value ? Number(e.target.value) : undefined })} className="h-7 w-20 text-xs" aria-label="At most hours" />
      </div>
      <details open={!!m.shift_ids?.length}><summary className="cursor-pointer text-xs text-brand">Particular shifts{m.shift_ids?.length ? ` (${m.shift_ids.length})` : ""}</summary>
        <div className="mt-1 grid max-h-40 gap-x-3 overflow-y-auto sm:grid-cols-2">
          {refs.Shift.map((o) => <label key={o.value} className="flex items-center gap-1.5 text-xs"><input type="checkbox" className="size-3.5" checked={(m.shift_ids ?? []).includes(o.value)} onChange={(e) => toggle("shift_ids", o.value, e.target.checked)} />{o.label}</label>)}
        </div>
      </details>
    </div>
  );
}
