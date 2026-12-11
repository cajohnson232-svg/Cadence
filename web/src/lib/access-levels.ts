// The three access levels Cadence shows (11 Dec 2026, Cade). In the database a group membership is RESIDENT or ADMIN;
// System Administrator is a SystemAdmin row for the group's system (every group, or chosen ones).
export type Level3 = "RESIDENT" | "ADMIN" | "SYSTEM";
export const LEVEL_NAME: Record<Level3, string> = {
  RESIDENT: "Participant",
  ADMIN: "Group Administrator",
  SYSTEM: "System Administrator",
};
