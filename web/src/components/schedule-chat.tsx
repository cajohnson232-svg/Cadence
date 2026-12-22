"use client";

// Ask the AI to fix or improve a finished schedule. It answers with a plan (people kept off or put on shifts, goals to
// work on first) and asks why; the reason becomes a proposed rule for later schedules; "Make these changes" starts an
// engine run from this schedule, so every hard rule still holds in the result. This schedule is not changed.
import { useGroupRouter } from "@/components/glink";
import { useState } from "react";
import type { UiMsg } from "@/app/schedule-chat-actions";
import { Button } from "@/components/ui/button";
import { Select, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/util";

export function ScheduleChat({ sid, initial, people, days, goals, canPublish, send, saveRule, run }: {
  sid: string; initial: UiMsg[]; people: Record<string, string>; days: string[]; goals: Record<string, string>; canPublish: boolean;
  send: (sid: string, message: string, why: boolean) => Promise<{ messages: UiMsg[] } | { error: string }>;
  saveRule: (sid: string, msgId: string, publish: boolean) => Promise<{ ok: string; ruleId: string } | { error: string }>;
  run: (sid: string, msgId: string, budget: string) => Promise<{ url: string } | { error: string }>;
}) {
  const router = useGroupRouter();
  const [msgs, setMsgs] = useState<UiMsg[]>(initial);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const [budget, setBudget] = useState("quick");
  const planIdx = msgs.map((m) => !!m.plan && m.role === "assistant").lastIndexOf(true);
  const plan = planIdx >= 0 ? msgs[planIdx] : null;
  const whyGiven = plan ? !!plan.afterWhy || msgs.slice(planIdx + 1).some((m) => m.kind === "why") : false;
  const wantWhy = !!plan && !whyGiven && !plan.ran;
  const ruleMsg = [...msgs].reverse().find((m) => m.role === "assistant" && m.rule);

  const post = async (why: boolean) => {
    const message = text.trim();
    if (!message || busy) return;
    setBusy(true); setError(""); setNote("");
    const r = await send(sid, message, why);
    setBusy(false);
    if ("error" in r) return setError(r.error);
    setMsgs((m) => [...m, ...r.messages]); setText("");
  };
  const save = async (publish: boolean) => {
    if (!ruleMsg) return;
    setBusy(true); setError("");
    const r = await saveRule(sid, ruleMsg.id, publish);
    setBusy(false);
    if ("error" in r) return setError(r.error);
    setNote(r.ok);
    setMsgs((all) => all.map((m) => (m.id === ruleMsg.id ? { ...m, savedRule: { id: r.ruleId, status: publish ? "PUBLISHED" : "DRAFT" } } : m)));
  };
  const go = async () => {
    if (!plan) return;
    setBusy(true); setError("");
    const r = await run(sid, plan.id, budget);
    setBusy(false);
    if ("error" in r) return setError(r.error);
    router.push(r.url);
  };
  const ruleText = (m: UiMsg) => {
    const r = m.rule!;
    const who = r.scope === "PROGRAM" ? "everyone" : r.targetIds.map((id) => people[id] ?? id).join(", ") || r.scope.toLowerCase();
    return `${r.template.replace(/_/g, " ")} ${Object.entries(r.params).map(([k, v]) => `${k} ${Array.isArray(v) ? v.join("/") : v}`).join(", ")} · for ${who} · ${r.level === "HARD" ? "hard" : `soft, priority ${r.priority}, weight ${r.weight}`}${r.activeFrom || r.activeTo ? ` · ${r.activeFrom || "…"} to ${r.activeTo || "…"}` : ""}`;
  };

  return (
    <section className="mb-5 rounded-lg border border-line bg-white" data-testid="schedule-chat">
      <div className="border-b border-line px-4 py-3">
        <h2 className="text-base font-semibold">Ask the AI to fix or improve this schedule</h2>
        <p className="mt-0.5 max-w-3xl text-sm text-muted">
          Say what is wrong or what you want (“Kim needs Jan 15 off”, “too many nights in a row for the PGY-1s”). The AI proposes a plan and asks why; your reason is kept
          and turned into a rule so later schedules get it right. The plan runs through the engine, so every hard rule still holds; the result is a new draft.
        </p>
      </div>
      <div className="max-h-[30rem] space-y-3 overflow-y-auto px-4 py-3" data-testid="schedule-chat-log">
        {!msgs.length && <p className="text-sm text-muted">No conversation yet.</p>}
        {msgs.map((m) => (
          <div key={m.id} className={cn("text-sm", m.role === "user" ? "ml-10 rounded-lg bg-brand-soft px-3 py-2" : "mr-6")}>
            {m.kind === "why" && <div className="text-xs font-medium text-brand-dark">Why</div>}
            <div className="whitespace-pre-wrap">{m.content}</div>
            {m.plan && (
              <div className="mt-2 rounded-md border border-line bg-surface p-2 text-xs" data-testid="chat-plan">
                <div className="font-medium">Plan{m.ran ? " (already run)" : ""}</div>
                {m.plan.actions.length > 0 && <ul className="mt-1 list-disc pl-4">{m.plan.actions.map((a, i) => <li key={i}>{a.type === "assign" ? "Put" : "Keep"} {people[a.resident] ?? a.resident} {a.type === "assign" ? `on ${a.name ?? a.ref}` : a.ref ? `off ${a.name ?? "that shift"}` : "off"} on {days[a.day]}</li>)}</ul>}
                {m.plan.focus.length > 0 && <div className="mt-1">Work first on: {m.plan.focus.map((f) => goals[f] ?? f).join(", ")}</div>}
              </div>
            )}
            {m.rule && (
              <div className="mt-2 rounded-md border border-brand/40 bg-white p-2 text-xs" data-testid="chat-rule">
                <div className="font-medium">Proposed rule</div>
                <div className="text-muted">{m.ruleText ?? ruleText(m)}</div>
                {m.savedRule ? <div className="mt-1 font-medium text-emerald-700">Saved{m.savedRule.status === "PUBLISHED" ? " and published" : " as a draft"}. <a href={`/rules/${m.savedRule.id}`} className="underline">Open it</a></div> : (
                  <div className="mt-1.5 flex flex-wrap gap-2">
                    {canPublish && <Button type="button" size="sm" onClick={() => save(true)} disabled={busy}>Save and publish rule</Button>}
                    <Button type="button" size="sm" variant="outline" onClick={() => save(false)} disabled={busy}>Save as a draft</Button>
                  </div>
                )}
              </div>
            )}
            {m.role === "assistant" && m.by && <div className="mt-0.5 text-[11px] text-muted">{m.by}</div>}
          </div>
        ))}
        {busy && <div className="text-xs text-muted">Working…</div>}
      </div>
      <div className="border-t border-line p-3">
        {error && <p role="alert" className="mb-2 text-sm font-medium text-red-700">{error}</p>}
        {note && <p role="status" className="mb-2 text-sm text-emerald-800">{note}</p>}
        {wantWhy && <p className="mb-1 text-sm font-medium text-brand-dark">Why does this need to change? (needed before the fix runs)</p>}
        <Textarea value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); post(wantWhy); } }}
          placeholder={wantWhy ? "For example: she has a family event; we never want PGY-1s on more than 3 nights in a row" : "What should change?"} className="min-h-16" aria-label={wantWhy ? "Why" : "Message"} />
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" onClick={() => post(wantWhy)} disabled={busy || !text.trim()}>{wantWhy ? "Send reason" : "Send"}</Button>
          {plan && whyGiven && !plan.ran && (
            <span className="ml-auto flex items-center gap-2" data-testid="run-fix">
              <Select value={budget} onChange={(e) => setBudget(e.target.value)} className="h-8 w-36" aria-label="Time to spend"><option value="quick">1 minute</option><option value="standard">5 minutes</option><option value="thorough">15 minutes</option></Select>
              <Button type="button" size="sm" onClick={go} disabled={busy}>Make these changes</Button>
            </span>
          )}
        </div>
      </div>
    </section>
  );
}
