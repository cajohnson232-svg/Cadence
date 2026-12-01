// Which hard rule a checker message is about, in plain words. Shared by the schedule editor (browser) and the server.
// The checker's own message says what happened; this names the rule it breaks and what that rule asks for.

export type Explained = { rule: string; asks: string };

const RULES: [RegExp, Explained | ((m: RegExpMatchArray) => Explained)][] = [
  [/two shifts on/, { rule: "One shift a day", asks: "A person can work only one shift that belongs to a given day." }],
  [/rest after the/, { rule: "Rest after a shift (ACGME)", asks: "Time off after a shift must be at least as long as the shift (and at least the program's minimum hours off)." }],
  [/h in the 7 days/, { rule: "Max clinical hours in any 7 days (ACGME)", asks: "No more than the limit of scheduled clinical hours in any rolling 7-day period." }],
  [/no 24h free of duty/, { rule: "One 24-hour period off every 7 days (ACGME)", asks: "At least one continuous 24 hours free of shifts and academic time in every 7 days." }],
  [/night shifts \(limit/, { rule: "Max night shifts per interval", asks: "No more night shifts in the interval than the limit." }],
  [/separate runs of nights/, { rule: "Max runs of nights per interval", asks: "No more separate runs of night shifts than the limit." }],
  [/days worked in a row/, { rule: "Max days worked in a row", asks: "No more days worked in a row than the limit (the previous interval's last week counts)." }],
  [/contract maximum/, { rule: "Max shifts per interval", asks: "No more shifts than the person's maximum for the interval (from their role, adjustments and rules)." }],
  [/requires PGY|not eligible for this shift/, { rule: "Role eligibility", asks: "Only roles ticked in the shift's eligibility grid may work it." }],
  [/not assigned to/, { rule: "Institution assignment", asks: "People work only at the institutions they are assigned to for the interval." }],
  [/scheduled on vacation/, { rule: "Vacation", asks: "Nobody works on an approved vacation day." }],
  [/mandatory day off/, { rule: "Day not available", asks: "Nobody works on a required day off, an approved mandatory request off, or a day outside their assignment." }],
  [/chief time/, { rule: "Chief days", asks: "Chiefs are not scheduled in their chief time." }],
  [/academic time/, { rule: "Protected academic time", asks: "A shift may not overlap academic time that blocks shifts." }],
  [/asked to keep this person off/, { rule: "A fix you asked for", asks: "You asked for this person to be kept off this shift." }],
  [/that was asked for/, { rule: "A fix you asked for", asks: "You asked for this person to be on this shift." }],
  [/at most \d+ allowed/, { rule: "Max headcount", asks: "No more people on a shift than its maximum headcount." }],
  [/breaks '(.+?)' \(a hard rule for them\)/, (m) => ({ rule: `${m[1]} (hard for this person)`, asks: "A goal that a rule makes hard for this person: it may not be missed at all." })],
  [/breaks '(.+?)'/, (m) => ({ rule: m[1], asks: "A hard rule set for this person (or their role or institution)." })],
  [/not eligible$/, { rule: "Backup eligibility", asks: "Only eligible roles may be on backup." }],
  [/on vacation or a mandatory day off/, { rule: "Backup on a day off", asks: "Nobody is on backup on vacation or a required day off." }],
  [/working a shift|rest around a shift|the day after a night|the day before a night|next to vacation/, { rule: "Backup rules", asks: "Backup may not be given on a day the person works, or where the backup shift's own rules forbid it." }],
];

export function explainIssue(text: string): Explained {
  for (const [re, ex] of RULES) {
    const m = text.match(re);
    if (m) return typeof ex === "function" ? ex(m) : ex;
  }
  // a personal "cannot work" rule carries its own label after the shift
  if (/: /.test(text)) return { rule: "Cannot work (a rule for this person)", asks: `A "cannot work" rule or time off: ${text.split(": ").slice(-1)[0]}.` };
  return { rule: "A hard rule", asks: text };
}
