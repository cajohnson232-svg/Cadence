"use client";
// Quick controls on a rule's page (14 Dec 2026): who it applies to, hard or soft (with priority and weight), the dates
// it is active, and whether the engine enforces it, without going through the AI conversation.
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Card } from "@/components/ui/misc";

type Opt = { value: string; label: string };
export type QuickRule = { scope: string; targetIds: string[]; level: "HARD" | "SOFT"; priority: string; weight: string; activeFrom: string; activeTo: string; enforced: boolean };
const SCOPE_WORD: Record<string, string> = { PROGRAM: "The whole group", INSTITUTION: "Chosen institutions", ROLE: "Chosen roles", PARTICIPANT: "Chosen participants" };
const REF: Record<string, "Institution" | "Role" | "Participant"> = { INSTITUTION: "Institution", ROLE: "Role", PARTICIPANT: "Participant" };

export function RuleQuick({ action, rule, scopes, levels, refs, locked, canPublish }: {
  action: (fd: FormData) => void; rule: QuickRule; scopes: string[]; levels: string[];
  refs: Record<"Institution" | "Role" | "Participant", Opt[]>; locked: string | null; canPublish: boolean;
}) {
  const [scope, setScope] = useState(rule.scope);
  const [level, setLevel] = useState(rule.level);
  const [targets, setTargets] = useState<string[]>(rule.targetIds);
  const [enforced, setEnforced] = useState(rule.enforced);
  const opts = scope === "PROGRAM" ? [] : refs[REF[scope]] ?? [];
  return (
    <Card className="mb-4 max-w-4xl p-4" data-testid="rule-quick">
      <form action={action} className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Settings</h2>
          <label className="flex items-center gap-2 text-sm font-medium">
            <span>{enforced ? "Enforced" : "Not enforced"}</span>
            <button type="button" role="switch" aria-checked={enforced} aria-label="Enforced" data-testid="rule-enforced" disabled={!!locked && !enforced}
              onClick={() => setEnforced(!enforced)}
              className={`relative h-6 w-11 rounded-full transition-colors disabled:opacity-50 ${enforced ? "bg-brand" : "bg-slate-300"}`}>
              <span className={`absolute top-0.5 size-5 rounded-full bg-white shadow transition-all ${enforced ? "left-[22px]" : "left-0.5"}`} />
            </button>
            <input type="hidden" name="enforced" value={enforced ? "on" : ""} />
          </label>
        </div>
        {locked && !enforced && <p className="text-xs text-amber-800">{locked}</p>}
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="text-sm"><span className="mb-1 block font-medium">Applies to</span>
            <Select name="scope" value={scope} onChange={(e) => { setScope(e.target.value); setTargets([]); }} data-testid="rule-scope">
              {scopes.map((x) => <option key={x} value={x}>{SCOPE_WORD[x]}</option>)}
            </Select>
          </label>
          <label className="text-sm"><span className="mb-1 block font-medium">Level</span>
            <Select name="level" value={level} onChange={(e) => setLevel(e.target.value as "HARD" | "SOFT")} data-testid="rule-level">
              {levels.map((x) => <option key={x} value={x}>{x === "HARD" ? "Hard (never broken)" : "Soft (a goal)"}</option>)}
            </Select>
          </label>
          <div className="text-sm"><span className="mb-1 block font-medium">Active</span>
            <div className="flex items-center gap-1.5">
              <Input type="date" name="activeFrom" defaultValue={rule.activeFrom} aria-label="Active from" className="min-w-0" />
              <span className="text-muted">to</span>
              <Input type="date" name="activeTo" defaultValue={rule.activeTo} aria-label="Active until" className="min-w-0" />
            </div>
            <span className="text-xs text-muted">Both blank: ongoing</span>
          </div>
        </div>
        {scope !== "PROGRAM" && (
          <fieldset className="text-sm">
            <legend className="mb-1 font-medium">Which {SCOPE_WORD[scope].replace("Chosen ", "")}</legend>
            <div className="flex max-h-44 flex-wrap gap-x-4 gap-y-1 overflow-y-auto rounded-md border border-line p-2">
              {opts.map((o) => (
                <label key={o.value} className="flex items-center gap-1.5">
                  <input type="checkbox" name="targetIds" value={o.value} checked={targets.includes(o.value)}
                    onChange={(e) => setTargets(e.target.checked ? [...targets, o.value] : targets.filter((x) => x !== o.value))} className="size-4 accent-[var(--color-brand)]" />
                  {o.label}
                </label>
              ))}
              {!opts.length && <span className="text-muted">None set up yet.</span>}
            </div>
          </fieldset>
        )}
        {level === "SOFT" && (
          <div className="flex flex-wrap gap-3">
            <label className="text-sm"><span className="mb-1 block font-medium">Priority</span>
              <Input type="number" name="priority" min={1} max={99} defaultValue={rule.priority} className="w-24" aria-label="Priority" />
              <span className="mt-0.5 block text-xs text-muted">1 is worked on first</span></label>
            <label className="text-sm"><span className="mb-1 block font-medium">Weight</span>
              <Input type="number" name="weight" min={1} max={10} defaultValue={rule.weight} className="w-24" aria-label="Weight" />
              <span className="mt-0.5 block text-xs text-muted">1 to 10, among rules of the same priority</span></label>
          </div>
        )}
        <div className="flex items-center gap-3">
          <Button size="sm" data-testid="rule-quick-save">Save settings</Button>
          <span className="text-xs text-muted">{canPublish ? "Saving keeps the rule's wording; to change what the rule says, use the conversation below." : "Only an administrator can turn enforcement on."}</span>
        </div>
      </form>
    </Card>
  );
}
