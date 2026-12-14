// A person's contract for an interval as the engine was given it: a number of shifts, or (since 14 Dec 2026, for
// roles counted in hours) a number of hours.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
export type Contract = { hours: boolean; min: number; max: number };

export const contractOf = (r: Any): Contract | null =>
  !r ? null : r.hours_max != null ? { hours: true, min: Number(r.hours_min ?? 0), max: Number(r.hours_max) } : { hours: false, min: Number(r.shifts_min ?? 0), max: Number(r.shifts_max ?? 0) };

/** "16", "14–16 shifts" or "150–160 h" */
export const contractRange = (c: Contract) => (c.min === c.max ? `${c.max}` : `${c.min}–${c.max}`);
export const contractText = (c: Contract) => `${contractRange(c)} ${c.hours ? "hours" : "shifts"}`;
/** The number that is compared with the contract: shifts, or hours worked. */
export const contractValue = (c: Contract, shifts: number, hours: number) => (c.hours ? Math.round(hours * 10) / 10 : shifts);
export const outside = (c: Contract | null, shifts: number, hours: number) => !!c && (contractValue(c, shifts, hours) < c.min || contractValue(c, shifts, hours) > c.max);
