// Which hard rule a checker message is about, in plain words. Shared by the schedule editor (browser) and the server.
// The checker's own message says what happened; this names the rule it breaks and what that rule asks for.

export type Explained = { rule: string; asks: string };

const RULES: [RegExp, Explained | ((m: RegExpMatchArray) => Explained)][] = [
  // backup (on call): the backup checker's messages, first, because some share words with the clinical ones
  [/: not eligible$/, { rule: "Backup: who can take it", asks: "Only the roles the backup shift allows may be on backup." }],
  [/: on vacation or a mandatory day off/, { rule: "Backup: not on a day off", asks: "Nobody is on backup on vacation or a required day off." }],
  [/: overlaps or is too close to the .+ shift on/, { rule: "Backup: not on a working day", asks: "Nobody is on backup on a day they work a shift, or too close to one to rest if called in." }],
  [/: the day after the .+ night shift/, { rule: "Backup: not the day after a night", asks: "The backup shift's rules forbid backup the day after a night shift." }],
  [/: the day before the .+ night shift/, { rule: "Backup: not the day before a night", asks: "The backup shift's rules forbid backup the day before a night shift." }],
  [/: the day before the .+ shift \(/, { rule: "Backup: not the day before chosen shifts", asks: "The backup shift's rules forbid backup the day before a shift of this type." }],
  [/: the day after the .+ shift \(/, { rule: "Backup: not the day after chosen shifts", asks: "The backup shift's rules forbid backup the day after a shift of this type." }],
  [/: next to vacation/, { rule: "Backup: not next to vacation", asks: "No backup the day before vacation starts or the day after it ends." }],
  [/if called in, \d+ days in a row/, { rule: "Backup: days in a row if called in", asks: "Being called in must not make more days worked in a row than the person's limit." }],
  [/two backups on one day/, { rule: "Backup: one a day", asks: "A person can be on only one backup line a day." }],
  [/ days \(maximum \d+\)/, { rule: "Backup: most per person", asks: "No more backup days per person than the backup shift allows." }],
  [/closer than \d+ days apart/, { rule: "Backup: days between", asks: "Backup days for one person must be at least the set number of days apart." }],
  [/backup takes away the 24h free/, { rule: "Backup: 24 hours off in 7", asks: "Backup may not take away the only 24 hours free of duty in a 7-day stretch." }],
  [/people, only \d+ needed/, { rule: "Backup: one person a day", asks: "Each backup line has one person a day." }],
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
  [/specific shifts on\/off\)$/, { rule: "Specific shifts on/off", asks: "This person is set not to work this shift on this day (their assignment page)." }],
  [/\(set to work it that day: specific shifts on\/off\)/, { rule: "Specific shifts on/off", asks: "This person is set to work this shift on this day (their assignment page)." }],
  [/asked to keep this person off/, { rule: "A fix you asked for", asks: "You asked for this person to be kept off this shift." }],
  [/that was asked for/, { rule: "A fix you asked for", asks: "You asked for this person to be on this shift." }],
  [/at most \d+ allowed/, { rule: "Max headcount", asks: "No more people on a shift than its maximum headcount." }],
  [/breaks '(.+?)' \(a hard rule for them\)/, (m) => ({ rule: `${m[1]} (hard for this person)`, asks: "A goal that a rule makes hard for this person: it may not be missed at all." })],
  [/breaks '(.+?)'/, (m) => ({ rule: m[1], asks: "A hard rule set for this person (or their role or institution)." })],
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
