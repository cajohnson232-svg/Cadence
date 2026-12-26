// Who attends an academic day (26 Dec 2026): the whole program (every group of the system), the whole group, roles, or
// individuals. A whole-program day made in one group shows in every group of the same system (sessions, compiled rules,
// the plain-English readers' names) and in no group of another system.
//
//   npm run db:reset && npx tsx tests/academic-attendance-check.ts        (a few seconds; no engine runs)
import "dotenv/config";
import { db } from "../src/lib/db";
import { academicSessions, attends } from "../src/lib/domain";
import { compileInterval } from "../src/lib/compile";
import { interpreterContext } from "../src/lib/rules";
import { ENTITIES } from "../src/lib/entities";

const IV = "iv_7";
let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  const iv = await db.interval.findUniqueOrThrow({ where: { id: IV }, include: { program: true } });
  const home = iv.program;
  const sister = await db.program.create({ data: { systemId: home.systemId, name: "Sister group", shortCode: "SIS_TEST", timezone: home.timezone } });
  const otherSys = await db.system.create({ data: { name: "Other system", shortCode: "OTH_TEST" } });
  const stranger = await db.program.create({ data: { systemId: otherSys.id, name: "Stranger group", shortCode: "STR_TEST", timezone: home.timezone } });

  // existing days with no role ticked were moved to Whole group by migration 0036
  const legacy = await db.academicDay.findMany({ where: { programId: home.id, participantId: null, attendBy: "ROLES", roles: { none: {} } } });
  ok(legacy.length === 0, "no academic day is left as 'by role' with no role ticked");

  // a whole-program day in the sister group (Fridays 07:00-09:00)
  const gr = await db.academicDay.create({ data: { programId: sister.id, name: "Grand rounds", dayOfWeek: 5, startMinute: 420, durationMinutes: 120, attendBy: "SYSTEM" } });
  const groupOnly = await db.academicDay.create({ data: { programId: sister.id, name: "Sister didactics", dayOfWeek: 2, startMinute: 480, durationMinutes: 60, attendBy: "GROUP" } });

  const homeSessions = await academicSessions(home.id, iv.startDate, iv.endDate);
  const grHome = homeSessions.filter((s) => s.academicDayId === gr.id);
  ok(grHome.length >= 3, `the whole-program day made in the sister group has sessions in this group (${grHome.length})`);
  ok(!homeSessions.some((s) => s.academicDayId === groupOnly.id), "the sister group's whole-group day does not");
  const someone = await db.participant.findFirstOrThrow({ where: { programId: home.id, archivedAt: null } });
  ok(grHome.every((s) => attends(s, someone, null)), "everyone attends a whole-program day, whatever their role");
  ok(!(await academicSessions(stranger.id, iv.startDate, iv.endDate)).some((s) => s.academicDayId === gr.id), "a group in another system does not get it");

  const c = await compileInterval(IV);
  const line = (c.compiledRules as { origin: string; text: string; appliesTo: string }[]).find((r) => r.text.startsWith("Grand rounds"));
  ok(line && /set by Sister group/.test(line.appliesTo), `this group's compiled rules include Grand rounds, set by the sister group (${line?.appliesTo})`);
  ok(JSON.stringify(c.config).includes("Grand rounds"), "the engine's input carries Grand rounds");
  ok((await interpreterContext(home.id)).academicDays.includes("Grand rounds"), "the plain-English readers know the name");

  // the form: Roles needs a role, Individuals a person; whole program only for a system administrator of every group
  const e = ENTITIES["academic-days"];
  const base = { name: "X", dayOfWeek: 1, startMinute: 600, durationMinutes: 60, startDate: null, endDate: null };
  const admin = await db.user.findFirstOrThrow({ where: { companyAdmin: false, memberships: { some: { programId: home.id, access: "ADMIN" } }, systemAdmin: { none: {} } } });
  const ctx = { programId: home.id, userId: admin.id };
  ok(((await e.validate!({ ...base, attendBy: "ROLES", roles: [], attendees: [] }, ctx, null)).errors ?? {}).roles, "Roles with none ticked is refused");
  ok(((await e.validate!({ ...base, attendBy: "PARTICIPANTS", roles: [], attendees: [] }, ctx, null)).errors ?? {}).attendees, "Individuals with nobody ticked is refused");
  ok(((await e.validate!({ ...base, attendBy: "SYSTEM", roles: [], attendees: [] }, ctx, null)).errors ?? {}).attendBy, "a group administrator cannot set a whole-program day");
  await db.systemAdmin.create({ data: { systemId: home.systemId, userId: admin.id, allGroups: true } });
  const v = { ...base, attendBy: "SYSTEM", roles: ["x"], attendees: ["y"] };
  ok(!Object.keys(((await e.validate!(v, ctx, null)).errors ?? {})).length && !v.roles.length && !v.attendees.length, "a system administrator can, and roles or people left ticked are dropped");

  await db.systemAdmin.deleteMany({ where: { userId: admin.id, systemId: home.systemId } });
  await db.academicDay.deleteMany({ where: { programId: sister.id } });
  await db.program.deleteMany({ where: { id: { in: [sister.id, stranger.id] } } });
  await db.system.delete({ where: { id: otherSys.id } });
  console.log(failed ? `\n${failed} check(s) FAILED` : "\nall academic attendance checks passed");
  process.exit(failed ? 1 : 0);
}
main().catch((err) => { console.error(err); process.exit(1); });
