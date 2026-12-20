// Sign-in & access: administrators only.
import { peopleWithCurrentRoles } from "@/lib/roles";
import { requireOwner } from "@/lib/auth";
import { db } from "@/lib/db";
import { AccessManager, type Person, type Waiting } from "@/components/access-manager";
import { PageHeader } from "@/components/ui/misc";
import { RevealBox } from "@/components/org-bar";

export default async function Access() {
  const s = await requireOwner();
  const [program, members, participants, sysAdmins] = await Promise.all([
    db.program.findUniqueOrThrow({ where: { id: s.programId } }),
    db.membership.findMany({ where: { programId: s.programId }, include: { user: { include: { accessLinks: { where: { usedAt: null, expiresAt: { gt: new Date() } }, orderBy: { createdAt: "desc" }, take: 1 } } }, participant: true } }),
    peopleWithCurrentRoles(s.programId, { archivedAt: null, active: true }),
    db.systemAdmin.findMany({ where: { systemId: s.systemId, OR: [{ allGroups: true }, { groups: { some: { programId: s.programId } } }] }, include: { user: true } }),
  ]);
  // System Administrators of this system who look after this group, whether or not they are members of it.
  const sys = new Map(sysAdmins.map((a) => [a.userId, a]));
  const order = { SYSTEM: 0, ADMIN: 1, RESIDENT: 2 } as const;
  const people: Person[] = [
    ...members.map((m) => ({
      membershipId: m.id, userId: m.userId, name: m.user.name, email: m.user.email,
      level: sys.has(m.userId) ? "SYSTEM" as const : m.access, someGroups: sys.has(m.userId) && !sys.get(m.userId)!.allGroups,
      participant: m.participant ? `${m.participant.firstName} ${m.participant.lastName}` : null,
      hasPassword: !!m.user.passwordHash, disabled: !!m.user.disabledAt, lastLogin: m.user.lastLoginAt?.toISOString() ?? null,
      linkExpires: m.user.accessLinks[0]?.expiresAt.toISOString() ?? null, isYou: m.userId === s.userId,
    })),
    ...sysAdmins.filter((a) => !members.some((m) => m.userId === a.userId)).map((a) => ({
      membershipId: null, userId: a.userId, name: a.user.name, email: a.user.email, level: "SYSTEM" as const, someGroups: !a.allGroups,
      participant: null, hasPassword: !!a.user.passwordHash, disabled: !!a.user.disabledAt, lastLogin: a.user.lastLoginAt?.toISOString() ?? null,
      linkExpires: null, isYou: a.userId === s.userId,
    })),
  ].sort((a, b) => order[a.level] - order[b.level] || a.name.localeCompare(b.name));
  const linked = new Set(members.map((m) => m.participantId).filter(Boolean));
  const waiting: Waiting[] = participants.filter((p) => !linked.has(p.id)).map((p) => ({ participantId: p.id, name: `${p.firstName} ${p.lastName}`, role: p.roleId ? p.role.name : "", email: p.email }));
  return (
    <>
      <PageHeader title="Sign-in & access" description="Nobody can sign in unless they are given access here. New participants get a sign-in with a temporary password when they are added; they choose their own the first time they sign in. You can also make a one-time link instead." />
      <RevealBox programId={s.programId} />
      <AccessManager people={people} waiting={waiting} timezone={program.timezone} canSystem={s.companyAdmin || s.fullSystemAdminOf.includes(s.systemId)} systemName={s.systemName} />
    </>
  );
}
