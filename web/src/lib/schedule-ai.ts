// Claude and a finished schedule:
//   explainMove   - why a change made by hand breaks a hard rule, in a few sentences, with a way out
//   planFix       - see schedule-chat.ts
// The independent checker decides whether a hard rule is broken; the AI only explains. Without an AI key these return
// null and the screens show the checker's own words.
import { aiConfigured, aiLabel, askForTool } from "./ai";

export async function explainMove(move: string, issues: { who: string; text: string; rule: string; asks: string }[]): Promise<{ text: string; by: string } | null> {
  if (!aiConfigured()) return null;
  try {
    const out = await askForTool<{ explanation: string }>({
      system: "You help an emergency medicine chief resident edit a shift schedule by hand. An independent rule checker has found that their last change breaks one or more HARD scheduling rules. In 2 to 4 short sentences, explain in plain words what the rule requires and exactly why this change breaks it (use the numbers given), then suggest one concrete way to fix it. Do not doubt the checker. No preamble.",
      user: `The change: ${move}\n\nWhat the checker found:\n${issues.map((i) => `- ${i.who}: ${i.text} (rule: ${i.rule}. ${i.asks})`).join("\n")}`,
      tool: { name: "explain", description: "The explanation shown in the warning.", input_schema: { type: "object", required: ["explanation"], properties: { explanation: { type: "string" } } } },
      maxTokens: 500,
    });
    return { text: String(out.explanation ?? "").slice(0, 1200), by: aiLabel() };
  } catch {
    return null;
  }
}
