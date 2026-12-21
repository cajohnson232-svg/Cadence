// Adjustments to a person's number of shifts or hours for one interval (20 Dec 2026). Each adjustment is in shifts or in
// hours, as the administrator chooses. One in the unit the person's role is counted in changes their number exactly; one in
// the other unit is converted at the average length of the shifts they can work in the interval (how often each runs on
// their days), and the conversion is shown wherever the result is: "-12 hours ≈ -1 shift (their shifts average 9.4
// hours)". Used by the compile step (what the engine gets) and the assignment page (what the administrator sees), so the
// two always agree.

export type Unit = "SHIFTS" | "HOURS";
export type Adj = { delta: number; unit?: Unit | string | null; reason?: string | null };
type ShiftLike = { durationMinutes: number; daysOfWeek: number[]; countsTowardTotal?: boolean; isBackup?: boolean };

const word = (n: number, unit: Unit) => `${Math.abs(n)} ${unit === "HOURS" ? "hour" : "shift"}${Math.abs(n) === 1 ? "" : "s"}`;
const signed = (n: number, unit: Unit) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${word(n, unit)}`;
const unitOf = (a: Adj): Unit => (a.unit === "HOURS" ? "HOURS" : "SHIFTS");
const toHours = (minutes: number) => Math.round(minutes / 6) / 10;

/** "+2 shifts", "−12 hours". */
export const adjText = (a: Adj) => signed(a.delta, unitOf(a));

/** The average length, in hours, of the shifts someone can work on the given days (each weighted by how many of those days
 *  it runs on), counting only shifts that count toward their total and are not on call. Null if there are none. */
export function avgShiftHours(shifts: ShiftLike[], days: Date[]): number | null {
  let minutes = 0, count = 0;
  const weekdays = days.map((d) => (d.getUTCDay() + 6) % 7);           // 0 = Mon ... 6 = Sun, as on shifts
  for (const s of shifts) {
    if (s.countsTowardTotal === false || s.isBackup) continue;
    const runs = weekdays.filter((w) => s.daysOfWeek.includes(w)).length;
    minutes += runs * s.durationMinutes; count += runs;
  }
  return count ? minutes / count / 60 : null;
}

/** The net change to someone's number, in the unit their role is counted in, and the words for any conversion. */
export function netAdjustment(adjs: Adj[], contract: Unit, avgHours: number | null) {
  const other: Unit = contract === "HOURS" ? "SHIFTS" : "HOURS";
  const same = adjs.filter((a) => unitOf(a) === contract).reduce((t, a) => t + a.delta, 0);
  const foreign = adjs.filter((a) => unitOf(a) === other).reduce((t, a) => t + a.delta, 0);
  let converted = 0, note: string | null = null;
  if (foreign) {
    if (avgHours == null || avgHours <= 0) {
      note = `${signed(foreign, other)} not counted: there are no shifts they can work in this interval to convert it by`;
    } else {
      const sign = Math.sign(foreign);
      converted = contract === "HOURS" ? sign * Math.round(Math.abs(foreign) * avgHours) : sign * Math.round(Math.abs(foreign) / avgHours);
      note = `${signed(foreign, other)} ≈ ${signed(converted, contract)} (their shifts average ${toHours(avgHours * 60)} hours)`
        + (converted === 0 ? "; too little to change their number of shifts" : "");
    }
  }
  return { delta: same + converted, same, foreign, converted, note, unit: contract };
}

/** A sentence for the change: "−2 shifts", "+12 hours, and −1 shift ≈ −9 hours (their shifts average 9 hours)". */
export function netText(n: ReturnType<typeof netAdjustment>) {
  const parts = [n.same ? signed(n.same, n.unit) : null, n.note].filter(Boolean);
  return parts.join(", and ");
}
