// On a role's page (16 Dec 2026): its institutions with default shares (or one, defined by role), and its own rules,
// with the AI conversation to add rules for it. The role is chosen per interval on each person's assignment.
import Link from "@/components/glink";
import { db } from "@/lib/db";
import { instOf } from "@/lib/scope";
import { applyRoleInstitutions, clearRoleInstitutions, institutionByRole, saveRoleInstitutions } from "@/app/role-actions";
import { chatAboutRoleRule, ruleExamples, saveRule } from "@/app/rule-actions";
import { RuleDescribe } from "./rule-describe";
import { Button } from "./ui/button";
import { Input } from "./ui/input";
import { Badge, Card, td, th } from "./ui/misc";
import { gridSites, roleSites } from "@/lib/role-institutions";
import { readBackOf, ruleRefs, rowToDraft } from "@/lib/rules";
import { requireAdmin } from "@/lib/auth";

const Section = ({ id, title, hint, children }: { id: string; title: string; hint?: string; children: React.ReactNode }) => (
  <section id={id} className="mt-6 max-w-4xl scroll-mt-4">
    <h2 className="text-base font-semibold">{title}</h2>
    {hint && <p className="mb-2 mt-0.5 text-sm text-muted">{hint}</p>}
    <Card className="mt-2 overflow-x-auto">{children}</Card>
  </section>
);

export async function RoleInstitutionsSection({ id, programId }: { id: string; programId: string }) {
  const [role, insts, sites, grid] = await Promise.all([
    db.role.findUniqueOrThrow({ where: { id } }),
    db.institution.findMany({ where: { ...instOf(programId), archivedAt: null }, orderBy: [{ name: "asc" }, { id: "asc" }] }),
    roleSites(id), gridSites(programId, id),
  ]);
  const has = new Map(sites.map((x) => [x.institutionId, x.sharePercent]));
  const name = (i: string) => insts.find((x) => x.id === i)?.name ?? "?";
  const now = sites.length === 0 ? "Any institution: set on each person's assignment."
    : sites.length === 1 ? `Institution defined by role: ${name(sites[0].institutionId)}. Every assignment with this role is there, 100%.`
    : `${sites.map((x) => `${name(x.institutionId)} ${x.sharePercent ?? "?"}%`).join(", ")}. Assignments start with this split and can change it, only among these institutions.`;
  return (
    <Section id="role-institutions" title="Institutions"
      hint="Where people with this role work, and the default share of their shifts at each. When you choose this role on someone's interval assignment, it fills in these institutions and shares; their assignment can change the split, but only among these. With one institution, the institution is defined by the role.">
      <div className="border-b border-line px-3 py-2 text-sm" data-testid="role-sites-now"><span className="font-medium">Now: </span>{now}</div>
      <form action={saveRoleInstitutions.bind(null, id)}>
        <table className="rtable w-full">
          <thead className="border-b border-line bg-surface"><tr><th className={th}>Institution</th><th className={th}>Default share of shifts</th><th className={th}>Shifts it is eligible for there</th></tr></thead>
          <tbody className="divide-y divide-line">
            {insts.map((i) => (
              <tr key={i.id}>
                <td className={td}><label className="flex items-center gap-2"><input type="checkbox" name={`inst_${i.id}`} defaultChecked={has.has(i.id)} className="size-4" aria-label={`${role.name} at ${i.name}`} />{i.name}</label></td>
                <td className={td}><span className="inline-flex items-center gap-1"><Input name={`pct_${i.id}`} inputMode="numeric" defaultValue={has.get(i.id) ?? ""} className="h-8 w-20" aria-label={`Share at ${i.name}`} />%</span></td>
                <td className={td}>{grid.includes(i.id) ? <Badge tone="green">Yes</Badge> : <span className="text-xs text-muted">None</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="flex flex-wrap items-center gap-2 border-t border-line p-3">
          <Button variant="outline" size="sm" data-testid="save-role-sites">Save institutions</Button>
          <span className="text-xs text-muted">With two or more, the shares must add up to 100%. With one, no share is needed.</span>
        </div>
      </form>
      <div className="flex flex-wrap items-center gap-2 border-t border-line p-3">
        <form action={institutionByRole.bind(null, id)}><Button size="sm" variant="outline" data-testid="institution-by-role">Institution defined by role</Button></form>
        <span className="text-xs text-muted">{grid.length === 1 ? `Sets it to ${name(grid[0])}, the only institution where ${role.name} has eligible shifts.` : `For a role that only has shifts at one institution${grid.length > 1 ? ` (${role.name} has shifts at ${grid.length})` : ""}.`}</span>
        {sites.length > 0 && <form action={clearRoleInstitutions.bind(null, id)} className="ml-auto"><button className="text-xs text-brand hover:underline">Any institution</button></form>}
        {sites.length > 0 && <form action={applyRoleInstitutions.bind(null, id)}><Button size="sm" variant="ghost" data-testid="apply-role-sites">Apply to their assignments</Button></form>}
      </div>
    </Section>
  );
}

export async function RoleRulesSection({ id, programId }: { id: string; programId: string }) {
  const s = await requireAdmin();
  const [role, rules, { names }] = await Promise.all([
    db.role.findUniqueOrThrow({ where: { id } }),
    db.rule.findMany({ where: { programId, archivedAt: null, scope: "ROLE", targets: { some: { roleId: id } } }, include: { targets: true }, orderBy: [{ level: "asc" }, { priority: "asc" }, { createdAt: "asc" }] }),
    ruleRefs(programId),
  ]);
  return (
    <section id="role-rules" className="mt-6 max-w-4xl scroll-mt-4">
      <h2 className="text-base font-semibold">Rules for {role.name}</h2>
      <p className="mb-2 mt-0.5 text-sm text-muted">
        Hard and soft rules that apply to everyone given this role on an interval assignment, on top of the rules for the whole group.
        When the role is someone&apos;s in the interval before or after the one being scheduled, these rules also cover the days that reach across into it.
        Talk to the AI below to add one; open a rule to change it the same way.
      </p>
      <Card className="overflow-x-auto">
        <table className="rtable w-full" data-testid="role-rules">
          <thead className="border-b border-line bg-surface"><tr><th className={th}>Rule</th><th className={th}>Level</th><th className={th}>Status</th></tr></thead>
          <tbody className="divide-y divide-line">
            {rules.map((r) => (
              <tr key={r.id}>
                <td className={td}><Link href={`/rules/${r.id}`} className="text-brand hover:underline">{readBackOf(rowToDraft(r), names)}</Link>
                  {r.targets.length > 1 && <div className="text-xs text-muted">Also for {r.targets.filter((t) => t.roleId !== id).map((t) => names[t.roleId ?? ""] ?? "").join(", ")}</div>}</td>
                <td className={td}>{r.level === "HARD" ? <Badge tone="red">Hard</Badge> : <Badge>Soft · priority {r.priority ?? "?"}</Badge>}</td>
                <td className={td}>{r.status === "PUBLISHED" && r.enabled ? <Badge tone="green">In force</Badge> : r.status === "PUBLISHED" ? <Badge>Off</Badge> : <Badge tone="amber">Draft</Badge>}</td>
              </tr>
            ))}
            {!rules.length && <tr><td colSpan={3} className="px-3 py-4 text-sm text-muted">No rules of its own yet.</td></tr>}
          </tbody>
        </table>
      </Card>
      <div className="mt-3">
        <RuleDescribe canPublish={s.access === "ADMIN"} chat={chatAboutRoleRule.bind(null, id)} save={saveRule.bind(null, null)} examples={ruleExamples} forRole={{ id, name: role.name }} />
      </div>
    </section>
  );
}
