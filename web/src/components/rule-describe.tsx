"use client";

// Making a rule by describing it. You say what you want in your own words; the AI asks about anything unclear (who,
// how many, hard or soft, dates) and then proposes an exact rule. The proposal is read back in words generated from the
// rule itself (not the AI's own wording), can be tried on the latest schedule to see who it would catch, and is saved
// only when you press Save. "Adjust the details" opens the full form for the same rule.
import { useActionState, useRef, useState } from "react";
import Link from "next/link";
import type { RuleDraft, RuleFormState, RuleRefs } from "@/lib/rule-types";
import { emptyDraft } from "@/lib/rule-types";
import type { ChatTurn, RuleChange, RuleChatAnswer } from "@/lib/rule-chat";
import lib from "@/lib/rule-templates.json";
import { RuleForm } from "@/components/rule-form";
import { Button, buttonVariants } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { cn } from "@/lib/util";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
type Msg = ChatTurn & { change?: RuleChange | null; readBack?: string; by?: string };
type Examples = { where: string; covered: number; examples: { name: string; text: string }[]; unmatched: number } | { error: string };

const toDraft = (base: RuleDraft, c: RuleChange): RuleDraft => {
  const t = (lib.templates as Any[]).find((x) => x.key === c.template);
  const bools = t ? Object.fromEntries(Object.entries<Any>(t.params.properties ?? {}).filter(([, s]) => s.type === "boolean").map(([k]) => [k, false])) : {};
  return { ...base, ...c, params: { ...bools, ...c.params }, needsReview: c.template === "custom" };
};

export function RuleDescribe({ refs, canPublish, goals, chat, save, examples }: {
  refs: RuleRefs; canPublish: boolean; goals: { priority: number; label: string }[];
  chat: (ruleId: string | null, history: ChatTurn[], message: string, draft: RuleDraft) => Promise<RuleChatAnswer | { error: string }>;
  save: (prev: RuleFormState, fd: FormData) => Promise<RuleFormState>;
  examples: (draft: RuleDraft) => Promise<Examples>;
}) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<RuleDraft | null>(null);
  const [readBack, setReadBack] = useState("");
  const [version, setVersion] = useState(0);
  const [details, setDetails] = useState(false);
  const [tried, setTried] = useState<Examples | null>(null);
  const [trying, setTrying] = useState(false);
  const [state, formAction, saving] = useActionState(save, {} as RuleFormState);
  const first = useRef("");

  const send = async (q?: string) => {
    const message = (q ?? text).trim();
    if (!message || busy) return;
    if (!first.current) first.current = message;
    setBusy(true); setError(""); setText("");
    const history = msgs.map(({ role, content }) => ({ role, content }));
    setMsgs((m) => [...m, { role: "user", content: message }]);
    const r = await chat(null, history, message, draft ?? { ...emptyDraft(), originalText: first.current });
    setBusy(false);
    if ("error" in r) { setError(r.error); return; }
    setMsgs((m) => [...m, { role: "assistant", content: r.reply, change: r.change, readBack: r.readBack, by: r.fellBack ? `${r.by}, because ${r.fellBack}` : r.by }]);
    if (r.change) {
      setDraft(toDraft({ ...emptyDraft(), originalText: first.current }, r.change));
      setReadBack(r.readBack ?? ""); setVersion((v) => v + 1); setTried(null);
    }
  };
  const tryIt = async () => {
    if (!draft) return;
    setTrying(true); setTried(null);
    setTried(await examples(draft));
    setTrying(false);
  };
  const by = [...msgs].reverse().find((m) => m.by)?.by;
  const errs = state.errors ? Object.values(state.errors) : [];

  return (
    <div className="space-y-5">
      <section className="rounded-lg border border-line bg-white" data-testid="describe">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-base font-semibold">Describe the rule in your own words</h2>
          <p className="mt-0.5 text-sm text-muted">Say it the way you would to a colleague. The AI asks about anything unclear, then reads the rule back for you to check. Nothing is saved until you press Save.</p>
        </div>
        <div className="max-h-[26rem] space-y-3 overflow-y-auto px-4 py-3" data-testid="describe-log">
          {!msgs.length && (
            <div className="flex flex-wrap gap-1.5 text-xs">
              {["PGY-1s shouldn't work more than 2 Sunday nights a block", "Each resident needs at least one full weekend off", "Nobody works an evening or night the day before conference",
                "PGY-2s need at least 3 day shifts at MHH", "No more than 48 hours in any 7 days for interns"].map((e) => (
                <button key={e} type="button" onClick={() => send(e)} className="rounded border border-line bg-surface px-2 py-1 text-left hover:bg-brand-soft">{e}</button>
              ))}
            </div>
          )}
          {msgs.map((m, i) => (
            <div key={i} className={cn("text-sm", m.role === "user" ? "ml-10 rounded-lg bg-brand-soft px-3 py-2" : "mr-6")}>
              <div className="whitespace-pre-wrap">{m.content}</div>
            </div>
          ))}
          {busy && <div className="text-xs text-muted">Thinking…</div>}
          {error && <div role="alert" className="text-sm font-medium text-red-700">{error}</div>}
        </div>
        <div className="border-t border-line p-3">
          <Textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder={msgs.length ? "Answer, or say what to change…" : "For example: PGY-1s can't work more than 2 Sunday nights in a block"} className="min-h-16" aria-label="Describe the rule" />
          <div className="mt-2 flex items-center gap-2">
            <Button type="button" size="sm" onClick={() => send()} disabled={busy || !text.trim()}>Send</Button>
            {by && <span className="truncate text-xs text-muted" title={by}>Answered by {by}</span>}
            <button type="button" className="ml-auto text-xs text-brand hover:underline" onClick={() => { if (!draft) setDraft({ ...emptyDraft(), originalText: first.current }); setDetails(true); }}>Or fill in the form yourself</button>
          </div>
        </div>
      </section>

      {draft && readBack && (
        <section className="rounded-lg border-2 border-brand/50 bg-white p-4" data-testid="proposed-rule">
          <div className="text-xs font-semibold uppercase tracking-wide text-brand-dark">The rule, as it will be enforced</div>
          <p className="mt-1 text-base" data-testid="read-back">{readBack}</p>
          <p className="mt-1 text-xs text-muted">This sentence is made from the rule itself, not written by the AI: if it is not what you meant, say so above or adjust the details.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={tryIt} disabled={trying} data-testid="try-rule">{trying ? "Checking…" : "Try it on the latest schedule"}</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setDetails((x) => !x)}>{details ? "Hide the details" : "Adjust the details"}</Button>
          </div>
          {tried && ("error" in tried ? <p className="mt-2 text-sm text-amber-800">{tried.error}</p> : (
            <div className="mt-3 rounded-md bg-surface p-3 text-sm" data-testid="rule-examples">
              <div className="font-medium">On {tried.where}: it covers {tried.covered} {tried.covered === 1 ? "person" : "people"}, and would have caught {tried.examples.length === 0 ? "nothing" : `${tried.examples.length} thing${tried.examples.length === 1 ? "" : "s"}`}.</div>
              {tried.examples.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-5">{tried.examples.map((e, i) => <li key={i}><b>{e.name}</b>: {e.text}</li>)}</ul>}
              {tried.covered === 0 && <p className="mt-1 text-xs text-muted">Nobody on that schedule is covered: check who it applies to and its dates.</p>}
            </div>
          ))}
          {!details && (
            <form action={formAction} className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <input type="hidden" name="draft" value={JSON.stringify(draft)} />
              {canPublish && <Button type="submit" name="intent" value="publish" disabled={saving || draft.needsReview}>Save and publish</Button>}
              <Button type="submit" name="intent" value="draft" variant={canPublish ? "outline" : undefined} disabled={saving}>Save as a draft</Button>
              {!canPublish && <span className="text-xs text-muted">An administrator publishes it.</span>}
              {state.message && <span role="alert" className="text-sm text-red-700">{state.message}{errs.length ? `: ${errs.join("; ")}` : ""}</span>}
            </form>
          )}
        </section>
      )}

      {details && draft && (
        <section className="rounded-lg border border-line bg-white p-5" data-testid="rule-details">
          <RuleForm key={version} action={save} initial={draft} refs={refs} cancelHref="/rules" canPublish={canPublish} goals={goals} />
        </section>
      )}
      <p className="text-xs text-muted">The engine enforces a rule exactly as read back above. <Link href="/rules" className={buttonVariants({ variant: "ghost", size: "sm" })}>Back to all rules</Link></p>
    </div>
  );
}
