// The built-in (keyword) reader for backup rules, on realistic phrasings. Run with AI_PROVIDER=mock so Claude is not used:
//   AI_PROVIDER=mock npx tsx tests/backup-reader-check.ts
import { proposeBackupRules } from "../src/lib/assist";

const roles = [{ id: "pgy1", name: "PGY-1", level: 1 }, { id: "pgy2", name: "PGY-2", level: 2 }, { id: "pgy3", name: "PGY-3", level: 3 }];
type Want = Partial<{ max: number | null; min: number | null; gap: number; after: boolean; before: boolean; vac: boolean; before_h: number; after_h: number; counts: boolean; who: string[] | null; left: boolean;
  beforeCats: string[]; afterCats: string[]; run: boolean }>;
const categories = [{ id: "day", name: "Day" }, { id: "evening", name: "Evening" }, { id: "swing", name: "Swing" }, { id: "night", name: "Night", isNight: true }];
const cases: [string, Want][] = [
  ["Seniors cover backup. Nobody should be on backup the day after a night shift, and each senior should have roughly the same number of backup days.", { who: ["pgy3"], after: true, before: false, left: false }],
  ["PGY-2s and PGY-3s only. Max 3 per person. Not back to back.", { who: ["pgy2", "pgy3"], max: 3, gap: 1, left: false }],
  ["PGY2/3 take backup, no more than 4 each and at least 3 days apart", { who: ["pgy2", "pgy3"], max: 4, gap: 3, left: false }],
  ["Interns can't take backup. Everyone else gets at least 2.", { who: ["pgy2", "pgy3"], min: 2, left: false }],
  ["No backup the day before or after nights. No backup right before vacation or the day you come back.", { before: true, after: true, vac: true, left: false }],
  ["Second and third years only; 3 backups max; 12 hours off before backup.", { who: ["pgy2", "pgy3"], max: 3, before_h: 12, left: false }],
  ["PGY-2 and up only. No more than 3 backup days each, at least 3 days apart.", { who: ["pgy2", "pgy3"], max: 3, gap: 3, left: false }],
  ["Backup is from home and does not count as a shift. Spread it evenly.", { counts: false, left: false }],
  ["Backup counts as a shift toward their totals.", { counts: true, left: false }],
  ["Backup person must live within 30 minutes of the hospital.", { left: true }],
  // Cade's own words for UT Houston's backup shifts (10 Dec 2026), reasons and all
  ["Rules: One resident must be assigned to a “backup shift”. This must be a PGY-2 or PGY-3. It does not count towards their total contractually obligated hours/shift totals. Backup cannot be scheduled the day before someone works a day shift. This is because if they get called in for the night shift, they would have 0 hours off before their day shift. Backup cannot be scheduled the day after someone works a swing shift OR a night shift. This is because, if they get called in for a day shift, they would have 6 hour break from an 8 hour swing shift (would need at least 8 hour break) or a 0 hour break from a night shift. Backup cannot be scheduled before or after someone is scheduled for 6 calendar days. This is because, if they got called in for backup, that would be a seventh calendar day. Additionally, you can't work backup two days in a row. This is because if you got called in for backup for the night shift on the first day, and the day shift on the second day, this would create a 0 hour turnaround.",
    { who: ["pgy2", "pgy3"], counts: false, beforeCats: ["day"], afterCats: ["swing"], after: true, before: false, run: true, gap: 1, before_h: 0, after_h: 0, max: null, left: false }],
  ["No backup the day after an evening shift.", { afterCats: ["evening"], beforeCats: [], left: false }],
  ["Nobody on backup the day after a night shift.", { after: true, afterCats: [], left: false }],
];
let bad = 0;
(async () => {
  for (const [text, want] of cases) {
    const p = await proposeBackupRules(text, { today: "2026-11-19", roles, categories });
    const r = p.rules, got: Required<Want> = { max: r.max_per_person, min: r.min_per_person, gap: r.min_days_between, after: r.not_after_night, before: r.not_before_night, vac: r.not_next_to_vacation,
      before_h: r.rest_before_hours, after_h: r.rest_after_hours, counts: r.counts_as_shift, who: p.eligibleRoleIds ? [...p.eligibleRoleIds].sort() : null, left: !!r.not_understood,
      beforeCats: [...r.not_before_categories].sort(), afterCats: [...r.not_after_categories].sort(), run: r.within_days_in_a_row };
    const diffs = Object.entries(want).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify((got as Record<string, unknown>)[k]));
    console.log(`${diffs.length ? "FAIL" : "ok  "} ${text}${diffs.length ? "\n       " + diffs.map(([k, v]) => `${k}: wanted ${JSON.stringify(v)}, got ${JSON.stringify((got as Record<string, unknown>)[k])}`).join("; ") + "\n       " + p.explanation.join(" | ") : ""}`);
    if (diffs.length) bad++;
  }
  console.log(bad ? `\n${bad} FAILED` : "\nBACKUP READER CHECKS PASSED");
  process.exit(bad ? 1 : 0);
})();
