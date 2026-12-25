// Which intervals a page shows first (24 Dec 2026). Pages used to start from the newest interval, so a group that had
// created a year of blocks ahead (UAMS: Blocks 5-13) saw only the last four, all empty, and opened Block 13 by default.
// They now start from today.

type Iv = { id: string; startDate: Date; endDate: Date; status: string };

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Today's date (YYYY-MM-DD) in the group's time zone. */
export const todayIn = (timeZone: string | null | undefined) => {
  try { return new Intl.DateTimeFormat("en-CA", { timeZone: timeZone || "UTC" }).format(new Date()); }
  catch { return new Date().toISOString().slice(0, 10); }
};

/** Where a window of `size` intervals (in date order) starts: the interval covering today, else the next one to start,
 *  else the last `size`. */
export function windowStart(asc: Iv[], today: string, size: number) {
  const covering = asc.findIndex((i) => ymd(i.startDate) <= today && today <= ymd(i.endDate));
  const next = asc.findIndex((i) => ymd(i.startDate) > today);
  const at = covering >= 0 ? covering : next >= 0 ? next : asc.length - size;
  return Math.max(0, Math.min(at, asc.length - size));
}

/** The interval to open when none is asked for: the first not yet published that has not ended, else the one covering
 *  today, else the newest not yet published, else the newest. */
export function defaultInterval<T extends Iv>(asc: T[], today: string): T | undefined {
  return asc.find((i) => i.status !== "PUBLISHED" && ymd(i.endDate) >= today)
    ?? asc.find((i) => ymd(i.startDate) <= today && today <= ymd(i.endDate))
    ?? [...asc].reverse().find((i) => i.status !== "PUBLISHED")
    ?? asc[asc.length - 1];
}
