// Shared by the rule form (browser) and the save action (server). No server imports here.
import type { Opt } from "./crud";

export type RuleScope = "PROGRAM" | "INSTITUTION" | "ROLE" | "PARTICIPANT";
export type RuleDraft = {
  scope: RuleScope;
  targetIds: string[];                 // the institutions, roles or participants it applies to (empty for PROGRAM)
  template: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  params: Record<string, any>;
  level: "HARD" | "SOFT";
  weight: string; priority: string;
  activeFrom: string; activeTo: string;
  notes: string;
  enabled: boolean;
  needsReview: boolean;
  originalText: string;
  source: "SYSTEM" | "MANUAL" | "AI_ASSISTED";
};
export type RuleFormState = { errors?: Record<string, string>; message?: string; draft?: RuleDraft };
/** Choices for anything a rule can point at, keyed by the x-ref name used in rule-templates.json. */
export type RuleRefs = Record<"Institution" | "Role" | "Participant" | "Area" | "ShiftCategory" | "Shift", Opt[]>;
export const SCOPE_REF: Record<Exclude<RuleScope, "PROGRAM">, keyof RuleRefs> = { INSTITUTION: "Institution", ROLE: "Role", PARTICIPANT: "Participant" };

export const emptyDraft = (): RuleDraft => ({
  scope: "PROGRAM", targetIds: [], template: "", params: {}, level: "HARD", weight: "5", priority: "9",
  activeFrom: "", activeTo: "", notes: "", enabled: true, needsReview: false, originalText: "", source: "MANUAL",
});

/** Why a rule is flagged "needs review", in plain words (shown on the rule and in the review panel). */
export function reviewReasons(d: { template: string; scope: RuleScope; targetIds: string[]; needsReview: boolean }, paramProblem: string | null): string[] {
  const out: string[] = [];
  if (d.template === "custom") out.push("The wording could not be matched to a rule template, so it was kept as free text. The engine cannot enforce free text: pick the template that fits, or keep it as a note only.");
  if (paramProblem) out.push(`Its details do not fit the template (${paramProblem}).`);
  if (d.scope !== "PROGRAM" && !d.targetIds.length) out.push("It does not say who it applies to.");
  if (!out.length && d.needsReview) out.push("It was flagged for a person to check: when the reader was unsure who it applies to or what it means, or by hand.");
  return out;
}
