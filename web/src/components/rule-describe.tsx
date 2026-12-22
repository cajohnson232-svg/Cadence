"use client";

// The one way rules are made and changed: a conversation with the AI. For a new rule you say what you want in your
// own words; for an existing one, what to change. The AI asks about anything unclear (who, how many, hard or soft,
// dates) and proposes an exact rule. The proposal is read back in words generated from the rule itself (not the AI's
// own wording), can be tried on the latest schedule to see who it would catch, and is saved only when you confirm.
import { useActionState, useRef, useState } from "react";
import Link from "@/components/glink";
import type { RuleDraft, RuleFormState } from "@/lib/rule-types";
import { emptyDraft } from "@/lib/rule-types";
import type { ChatTurn, RuleChange, RuleChatAnswer } from "@/lib/rule-chat";
import lib from "@/lib/rule-templates.json";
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

const NEW_STARTERS = ["PGY-1s shouldn't work more than 2 Sunday nights a block", "Each resident needs at least one full weekend off",
  "Nobody works an evening or night the day before conference", "PGY-2s need at least 3 day shifts at MHH", "No more than 48 hours in any 7 days for interns"];

export function RuleDescribe({ canPublish, chat, save, examples, existing, forRole }: {
  canPublish: boolean;
  chat: (ruleId: string | null, history: ChatTurn[], message: string, draft: RuleDraft) => Promise<RuleChatAnswer | { error: string }>;
  save: (prev: RuleFormState, fd: FormData) => Promise<RuleFormState>;
  examples: (draft: RuleDraft) => Promise<Examples>;
  /** Changing a saved rule: it, how it reads now, and the conversation so far. */
  existing?: { id: string; draft: RuleDraft; readBack: string; history: Msg[]; starters?: string[] };
  /** On a role's page: the new rule is for this role (16 Dec 2026). */
  forRole?: { id: string; name: string };
}) {
  const [msgs, setMsgs] = useState<Msg[]>(existing?.history ?? []);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState<RuleDraft | null>(null);          // the proposal, once there is one
  const [readBack, setReadBack] = useState("");
  const [tried, setTried] = useState<Examples | null>(null);
  const [trying, setTrying] = useState(false);
  const [state, formAction, saving] = useActionState(save, {} as RuleFormState);
  const first = useRef(existing?.draft.originalText ?? "");

  const send = async (q?: string) => {
    const message = (q ?? text).trim();
    if (!message || busy) return;
    if (!first.current) first.current = message;
    setBusy(true); setError(""); setText("");
    const history = msgs.map(({ role, content }) => ({ role, content }));
    setMsgs((m) => [...m, { role: "user", content: message }]);
    const fresh = { ...emptyDraft(), originalText: first.current, ...(forRole ? { scope: "ROLE" as const, targetIds: [forRole.id] } : {}) };
    const base = draft ?? existing?.draft ?? fresh;
    const r = await chat(existing?.id ?? null, history, message, base);
    setBusy(false);
    if ("error" in r) { setError(r.error); return; }
    setMsgs((m) => [...m, { role: "assistant", content: r.reply, change: r.change, readBack: r.readBack, by: r.fellBack ? `${r.by}, because ${r.fellBack}` : r.by }]);
    if (r.change) {
      setDraft(toDraft(existing?.draft ?? { ...emptyDraft(), originalText: first.current, ...(forRole ? { scope: "ROLE" as const, targetIds: [forRole.id] } : {}) }, r.change));
      setReadBack(r.readBack ?? ""); setTried(null);
    }
  };
  const tryIt = async () => {
    const d = draft ?? existing?.draft;
    if (!d) return;
    setTrying(true); setTried(null);
    setTried(await examples(d));
    setTrying(false);
  };
  const by = [...msgs].reverse().find((m) => m.by)?.by;
  const errs = state.errors ? Object.values(state.errors) : [];
  const starters = existing ? existing.starters ?? ["Make this a soft goal instead", "Change the number", "Only apply it to PGY-1s", "What does this rule do?"]
    : forRole ? [`At most 4 night shifts per interval`, `No more than 48 hours in any 7 days`, `At least one full weekend off each interval`, `No night shift the day before conference`] : NEW_STARTERS;

  return (
    <div className="space-y-5">
      {existing && (
        <section className="rounded-lg border border-line bg-white p-4" data-testid="current-rule">
          <div className="text-xs font-semibold uppercase tracking-wide text-muted">The rule now</div>
          <p className="mt-1 text-base" data-testid="current-read-back">{existing.readBack}</p>
        </section>
      )}

      <section className="rounded-lg border border-line bg-white" data-testid="describe">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-base font-semibold">{existing ? "Change it by telling the AI" : forRole ? `Add a rule for ${forRole.name}` : "Describe the rule in your own words"}</h2>
          <p className="mt-0.5 text-sm text-muted">
            {existing ? "Say what should be different, or ask what the rule does. " : "Say it the way you would to a colleague. "}
            The AI asks about anything unclear, then reads the rule back for you to check. Nothing is saved until you confirm.
          </p>
        </div>
        <div className="max-h-[26rem] space-y-3 overflow-y-auto px-4 py-3" data-testid="describe-log">
          {!msgs.length && (
            <div className="flex flex-wrap gap-1.5 text-xs">
              {starters.map((e) => (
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
            placeholder={existing ? "For example: make it at most 3, and only for PGY-1s" : msgs.length ? "Answer, or say what to change…" : "For example: PGY-1s can't work more than 2 Sunday nights in a block"}
            className="min-h-16" aria-label={existing ? "Describe the change" : "Describe the rule"} />
          <div className="mt-2 flex items-center gap-2">
            <Button type="button" size="sm" onClick={() => send()} disabled={busy || !text.trim()}>Send</Button>
            {by && <span className="truncate text-xs text-muted" title={by}>Answered by {by}</span>}
          </div>
        </div>
      </section>

      {draft && readBack && (
        <section className="rounded-lg border-2 border-brand/50 bg-white p-4" data-testid="proposed-rule">
          <div className="text-xs font-semibold uppercase tracking-wide text-brand-dark">{existing ? "The rule after this change, as it will be enforced" : "The rule, as it will be enforced"}</div>
          <p className="mt-1 text-base" data-testid="read-back">{readBack}</p>
          <p className="mt-1 text-xs text-muted">This sentence is made from the rule itself, not written by the AI: if it is not what you meant, say so above.</p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="outline" onClick={tryIt} disabled={trying} data-testid="try-rule">{trying ? "Checking…" : "Try it on the latest schedule"}</Button>
          </div>
          {tried && ("error" in tried ? <p className="mt-2 text-sm text-amber-800">{tried.error}</p> : (
            <div className="mt-3 rounded-md bg-surface p-3 text-sm" data-testid="rule-examples">
              <div className="font-medium">On {tried.where}: it covers {tried.covered} {tried.covered === 1 ? "person" : "people"}, and would have caught {tried.examples.length === 0 ? "nothing" : `${tried.examples.length} thing${tried.examples.length === 1 ? "" : "s"}`}.</div>
              {tried.examples.length > 0 && <ul className="mt-1 list-disc space-y-0.5 pl-5">{tried.examples.map((e, i) => <li key={i}><b>{e.name}</b>: {e.text}</li>)}</ul>}
              {tried.covered === 0 && <p className="mt-1 text-xs text-muted">Nobody on that schedule is covered: check who it applies to and its dates.</p>}
            </div>
          ))}
          <form action={formAction} className="mt-4 flex flex-wrap items-center gap-2 border-t border-line pt-3">
            <input type="hidden" name="draft" value={JSON.stringify(draft)} />
            {existing && <input type="hidden" name="then" value="stay" />}
            {forRole && <input type="hidden" name="forRole" value={forRole.id} />}
            {canPublish && <Button type="submit" name="intent" value="publish" disabled={saving || draft.needsReview} data-testid="confirm-publish">Confirm and publish</Button>}
            <Button type="submit" name="intent" value="draft" variant={canPublish ? "outline" : undefined} disabled={saving}>Confirm as a draft</Button>
            {draft.needsReview && <span className="text-xs text-muted">The AI could not make this into a rule the engine can count; it can be kept as a draft note.</span>}
            {state.message && <span role="alert" className="text-sm text-red-700">{state.message}{errs.length ? `: ${errs.join("; ")}` : ""}</span>}
          </form>
        </section>
      )}
      {!forRole && <p className="text-xs text-muted">The engine enforces a rule exactly as read back. <Link href="/rules" className={buttonVariants({ variant: "ghost", size: "sm" })}>Back to all rules</Link></p>}
    </div>
  );
}
