// The history of who held each shift of a published schedule (ShiftChange): written when a schedule is published, when
// a swap is made, and when an administrator edits the published schedule.
import { db, type Tx } from "./db";

type Row = { id: string; dutyDate: Date; name: string; startsAt: Date; endsAt: Date; backup: boolean; participantId: string | null };
export type Change = { row: Row; from: string | null; to: string | null; how: "published" | "edited" | "swap" | "place added" | "place removed"; note?: string | null };

export async function recordChanges(tx: Tx | typeof db, programId: string, scheduleId: string, byUserId: string | null, changes: Change[], at = new Date()) {
  if (!changes.length) return;
  await tx.shiftChange.createMany({ data: changes.map((c) => ({
    programId, scheduleId, rowId: c.how === "place removed" ? null : c.row.id, dutyDate: c.row.dutyDate, name: c.row.name, startsAt: c.row.startsAt, endsAt: c.row.endsAt,
    backup: c.row.backup, fromParticipantId: c.from, toParticipantId: c.to, how: c.how, note: c.note?.slice(0, 500) || null, byUserId, at,
  })) });
}

/** On publishing: who holds every shift. */
export async function recordPublished(scheduleId: string, programId: string, byUserId: string | null) {
  const rows = await db.scheduledShift.findMany({ where: { scheduleId } });
  await recordChanges(db, programId, scheduleId, byUserId, rows.map((row) => ({ row, from: null, to: row.participantId, how: "published" as const })));
}
