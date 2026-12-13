"use server";
// Import people from a spreadsheet: read a roster (preview only), then add the chosen people as participants.
// Adding makes participants only: no sign-ins and no notifications. Sign-ins are given later, from Sign-in & access.
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth";
import { db } from "@/lib/db";
import { EMAIL, MAX_ROWS, pastedRows, readRoster, type Roster, type RosterPerson } from "@/lib/people-import";
import { readGrids } from "@/lib/prior-import";

const MAX_UPLOAD = 5 * 1024 * 1024;

export type ReadState = {
  error?: string;
  source?: string;
  rosters?: (Roster & { already: string[] })[];     // already: emails already in this group
  at?: number;
};
export type AddState = { error?: string; at?: number };

export async function readPeople(_prev: ReadState, fd: FormData): Promise<ReadState> {
  const s = await requireAdmin();
  const file = fd.get("file"), pasted = String(fd.get("pasted") ?? "");
  let grids: { name: string; rows: Parameters<typeof readRoster>[1] }[], source: string;
  if (file instanceof File && file.size) {
    if (file.size > MAX_UPLOAD) return { error: "That file is over 5 MB. Save just the roster as its own file and try again.", at: Date.now() };
    if (!/\.(xlsx|csv)$/i.test(file.name)) return { error: "Choose an Excel workbook (.xlsx) or a .csv file.", at: Date.now() };
    try { grids = await readGrids(Buffer.from(await file.arrayBuffer()), file.name); }
    catch { return { error: "That file could not be read. Open it in Excel, save it again as .xlsx, and try again.", at: Date.now() }; }
    source = file.name;
  } else if (pasted.trim()) {
    grids = [{ name: "Pasted rows", rows: pastedRows(pasted) }];
    source = "pasted rows";
  } else return { error: "Choose a file, or paste rows from a spreadsheet.", at: Date.now() };

  const rosters = grids.map((g) => readRoster(g.name, g.rows)).filter((r): r is Roster => !!r);
  if (!rosters.length) return { error: `No list of people was found in ${source}. It needs a header row with a name column (like "Name", or "First name" and "Last name") and an "Email" column.`, at: Date.now() };
  const have = new Set((await db.participant.findMany({ where: { programId: s.programId }, select: { email: true } })).map((p) => p.email.toLowerCase()));
  return { source, rosters: rosters.map((r) => ({ ...r, already: r.people.filter((p) => have.has(p.email)).map((p) => p.email) })), at: Date.now() };
}

export async function addPeople(_prev: AddState, fd: FormData): Promise<AddState> {
  const s = await requireAdmin();
  const no = (error: string): AddState => ({ error, at: Date.now() });
  let people: RosterPerson[];
  try { people = JSON.parse(String(fd.get("people") ?? "[]")); } catch { return no("Read the file again; the list was not understood."); }
  if (!Array.isArray(people) || !people.length) return no("There is nobody to add.");
  if (people.length > MAX_ROWS) return no(`At most ${MAX_ROWS} people can be added at once.`);
  for (const p of people) {
    const ok = p && typeof p.firstName === "string" && typeof p.lastName === "string" && typeof p.email === "string"
      && p.firstName.trim() && p.lastName.trim() && p.firstName.length <= 100 && p.lastName.length <= 100 && EMAIL.test(p.email)
      && (p.phone == null || (typeof p.phone === "string" && p.phone.length <= 40))
      && (p.graduationYear == null || (Number.isInteger(p.graduationYear) && p.graduationYear >= 1990 && p.graduationYear <= 2100));
    if (!ok) return no("Read the file again; part of the list was not understood.");
  }

  // the role: one of the group's, or a new one
  const roleId = String(fd.get("roleId") ?? ""), newRole = String(fd.get("newRole") ?? "").replace(/\s+/g, " ").trim();
  if (roleId === "new" && !newRole) return no("Type a name for the new role, like Attending.");
  if (roleId !== "new" && !(await db.role.findFirst({ where: { id: roleId, programId: s.programId, archivedAt: null } }))) return no("Choose a role for these people.");
  if (newRole.length > 60) return no("Keep the role's name under 60 characters.");

  const have = new Set((await db.participant.findMany({ where: { programId: s.programId }, select: { email: true } })).map((p) => p.email.toLowerCase()));
  const seen = new Set<string>();
  const add = people.filter((p) => { const e = p.email.toLowerCase(); if (have.has(e) || seen.has(e)) return false; seen.add(e); return true; });
  if (!add.length) return no("Everyone on the list is already in this group.");

  const { role, created } = await db.$transaction(async (tx) => {
    let role = roleId === "new" ? await tx.role.findFirst({ where: { programId: s.programId, name: { equals: newRole, mode: "insensitive" }, archivedAt: null } }) : null;
    if (roleId === "new" && !role) {
      const top = await tx.role.aggregate({ where: { programId: s.programId }, _max: { level: true } });
      role = await tx.role.create({ data: { programId: s.programId, name: newRole, level: (top._max.level ?? 0) + 1 } });
    }
    role ??= await tx.role.findUniqueOrThrow({ where: { id: roleId } });
    const r = await tx.participant.createMany({
      data: add.map((p) => ({ programId: s.programId, roleId: role!.id, firstName: p.firstName.trim(), lastName: p.lastName.trim(),
        email: p.email.toLowerCase(), phone: p.phone?.trim() || null, graduationYear: p.graduationYear ?? null, calendarToken: randomBytes(24).toString("base64url") })),
      skipDuplicates: true,
    });
    await tx.auditLog.create({ data: { programId: s.programId, userId: s.userId, entity: "Participant", entityId: role.id, action: "import",
      changes: { added: r.count, role: role.name, signIns: false } } });
    return { role, created: r.count };
  });
  revalidatePath("/", "layout");
  const skipped = people.length - add.length;
  redirect(`/participants?notice=${encodeURIComponent(`${created} ${created === 1 ? "person was" : "people were"} added as ${role.name}${skipped ? ` (${skipped} already in this group were skipped)` : ""}. No sign-ins were made and nobody was notified. Give sign-ins from Sign-in & access when you're ready.`)}`);
}
