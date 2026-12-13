// Required time off in words (12 Dec 2026): a span ("Mon Jan 4, 22:00 → Tue Jan 5, 07:00"), or an older entry made
// before spans (whole days, or a time window on each day).
import { DOW, fmtRange, fmtShort, hhmm } from "./util";

type Off = { startDate: Date; endDate: Date; startMinute: number | null; endMinute: number | null; continuous: boolean };
const day = (d: Date) => `${DOW[(d.getUTCDay() + 6) % 7]} ${fmtShort(d)}`;

export function offWhen(t: Off): string {
  if (t.continuous && t.startMinute != null && t.endMinute != null) return `${day(t.startDate)}, ${hhmm(t.startMinute)} → ${day(t.endDate)}, ${hhmm(t.endMinute)}`;
  if (t.startMinute != null && t.endMinute != null) return `${fmtRange(t.startDate, t.endDate)}, ${hhmm(t.startMinute)}–${hhmm(t.endMinute)}${t.startDate < t.endDate ? " each day" : ""}`;
  return `${fmtRange(t.startDate, t.endDate)} (whole day${t.startDate < t.endDate ? "s" : ""})`;
}
