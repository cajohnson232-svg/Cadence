// Shared by the hand editor (browser) and the server: a shift place's identity, and a shift on a day as the schedule's
// inputs define it, filled or not (what the editor's "change to" list offers; 12 Dec 2026).

/** `need` places must be filled; up to `max` may be. Times are minutes from 00:00 on the interval's first day. */
export type EditSlot = {
  shiftId: string | null; specialStaffingShiftId: string | null; name: string; day: number; start: number; end: number;
  categoryId: string; institutionId: string; need: number; max: number;
};

export const placeOf = (r: { shiftId: string | null; specialStaffingShiftId: string | null; name: string; day: number; start: number; end: number }) =>
  [r.shiftId ?? "", r.specialStaffingShiftId ?? "", r.name, r.day, r.start, r.end].join("|");
