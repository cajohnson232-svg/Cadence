// (23 Dec 2026) Class equity in the scheduler: each person with a graduation year keeps their share of each shift type
// and of each institution, counted over their residency so far (published schedules of this group before the interval,
// the same shifts the Equity Dashboard counts) plus this interval, within their class's mean ± 1 SD (the range rule),
// and is pulled toward the class mean (the mean rule, a soft goal). The class: everyone in this group with the same
// graduation year who has shifts before the interval; at least MIN_CLASS of them, or no range is set (a standard
// deviation of one or two people means little). Each range is at least one shift wide either side of the mean, at the
// person's expected total, so a class that happens to be all alike still leaves room to schedule.
import { db } from "./db";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
export const MIN_CLASS = 3;

type Line = { kind: "type" | "institution"; key: string; label: string };
const round = (x: number, d = 1) => Math.round(x * 10 ** d) / 10 ** d;

export async function classEquityRules(o: {
  pid: string; start: Date; residents: Any[]; site: (id: string) => string; cat: (id: string) => string;
  catName: Record<string, string>; instName: Record<string, string>;
  range?: { sd: number; hard: boolean; weight: number; stage?: string } | null;
  mean?: { weight: number; stage: string } | null;
}): Promise<{ rules: Map<string, Any[]>; text: string }> {
  const out = new Map<string, Any[]>();
  if (!o.range && !o.mean) return { rules: out, text: "" };
  const people = await db.participant.findMany({ where: { programId: o.pid, graduationYear: { not: null } }, select: { id: true, graduationYear: true } });
  if (!people.length) return { rules: out, text: "Nobody in this group has a graduation year, so no class ranges are set." };
  const year = new Map(people.map((p) => [p.id, p.graduationYear!]));
  const rows = await db.scheduledShift.groupBy({
    by: ["participantId", "categoryId", "institutionId"], _count: { _all: true },
    where: { participantId: { in: people.map((p) => p.id) }, backup: false, dutyDate: { lt: o.start }, NOT: { shift: { is: { countsTowardTotal: false } } },
      schedule: { status: "PUBLISHED", interval: { programId: o.pid } } },
  });
  // per person: total, and count per engine category key and per engine site key
  const tally = new Map<string, { total: number; n: Map<string, number> }>();
  const lines = new Map<string, Line>();
  for (const r of rows) {
    const t = tally.get(r.participantId!) ?? { total: 0, n: new Map() };
    const c = r._count._all, ck = "type|" + o.cat(r.categoryId), ik = "institution|" + o.site(r.institutionId);
    t.total += c;
    t.n.set(ck, (t.n.get(ck) ?? 0) + c); t.n.set(ik, (t.n.get(ik) ?? 0) + c);
    lines.set(ck, { kind: "type", key: o.cat(r.categoryId), label: o.catName[r.categoryId] ?? r.categoryId });
    lines.set(ik, { kind: "institution", key: o.site(r.institutionId), label: o.instName[r.institutionId] ?? r.institutionId });
    tally.set(r.participantId!, t);
  }
  // each class's mean and standard deviation of every line's share (members with shifts only)
  const classes = new Map<number, string[]>();
  for (const [pid, t] of tally) if (t.total > 0) classes.set(year.get(pid)!, [...(classes.get(year.get(pid)!) ?? []), pid]);
  const stat = new Map<string, { mean: number; sd: number }>();
  const small: number[] = [];
  for (const [y, members] of classes) {
    if (members.length < MIN_CLASS) { small.push(y); continue; }
    for (const lk of lines.keys()) {
      const xs = members.map((m) => (100 * (tally.get(m)!.n.get(lk) ?? 0)) / tally.get(m)!.total);
      const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
      stat.set(`${y}|${lk}`, { mean, sd: Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length) });
    }
  }
  let people0 = 0;
  for (const res of o.residents) {
    const y = year.get(res.id);
    if (!y || !classes.has(y) || small.includes(y)) continue;
    const block = res.shifts_max ?? Math.round((res.hours_max ?? 0) / 10);
    if (!(block > 0) || block >= 1e5) continue;
    const t = tally.get(res.id) ?? { total: 0, n: new Map() };
    const qs: Any[] = [];
    for (const [lk, line] of lines) {
      const st = stat.get(`${y}|${lk}`);
      if (!st) continue;
      const match = line.kind === "type" ? { categories: [line.key] } : { at_sites: [line.key] };
      const pm = t.n.get(lk) ?? 0, pt = t.total;
      const now = pt ? `now ${round((100 * pm) / pt)}%, ${pm} of ${pt}` : "no shifts yet";
      if (o.range) {
        const half = Math.max(o.range.sd * st.sd, 100 / (pt + block));
        const lo = round(Math.max(0, st.mean - half), 2), hi = round(Math.min(100, st.mean + half), 2);
        qs.push({ kind: "class_share", match, lo, hi, prior_match: pm, prior_total: pt, hard: o.range.hard, weight: o.range.weight,
          ...(o.range.hard ? {} : { stage: o.range.stage }), label: `${line.label}: class of ${y} range ${round(lo)}–${round(hi)}% (${now})` });
      }
      if (o.mean) {
        const m = round(st.mean, 2);
        qs.push({ kind: "class_share", match, lo: m, hi: m, prior_match: pm, prior_total: pt, hard: false, weight: o.mean.weight, stage: o.mean.stage,
          label: `${line.label}: toward the class of ${y} mean, ${round(m)}% (${now})` });
      }
    }
    if (qs.length) { out.set(res.id, qs); people0++; }
  }
  const parts = [`${people0} participant(s) in ${[...classes.keys()].filter((y) => !small.includes(y)).length} class(es), by shift type and institution`];
  if (small.length) parts.push(`not set for the class(es) of ${small.sort().join(", ")}: fewer than ${MIN_CLASS} people with published shifts before the interval`);
  return { rules: out, text: parts.join("; ") };
}
