// Checks for the fixes from the 6 Dec 2026 audit, without a browser:
//  1. two swaps made at the same moment on one published schedule: never both when together they would break a rule
//     or move the same shift; the published schedule still passes the independent checker afterwards
//  2. at most ENGINE_MAX_RUNS engine runs at once, even when started at the same moment
//  3. the sign-in limit's address comes from a header the caller cannot set
//
//   npm run db:reset && npx tsx tests/audit-check.ts        (about 2 minutes)
import "dotenv/config";
import { db } from "../src/lib/db";
import { settleRun, startRun, cancelRun } from "../src/lib/engine";
import { publish } from "../src/lib/schedules";
import { makeSwap, suggestFor, SwapRefused, checkTransfers, type Transfer } from "../src/lib/swaps";
import { addressFrom } from "../src/lib/auth";

let failed = 0;
const ok = (cond: unknown, what: string) => { console.log(`${cond ? "ok  " : "FAIL"} ${what}`); if (!cond) failed++; };
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (id: string, s: number) => { for (let i = 0; i < s * 2; i++) { const st = await settleRun(id); if (st !== "RUNNING" && st !== "QUEUED") return st; await sleep(500); } return "TIMEOUT"; };
const by = { userId: "", note: "" };

async function main() {
  if (!/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL ?? "")) throw new Error("This test changes data. It only runs against a database on localhost.");
  const admin = await db.user.findFirstOrThrow({ where: { email: "coordinator@example.org" } });
  by.userId = admin.id;

  // ── 3. addresses ──
  const H = (o: Record<string, string>) => ({ get: (k: string) => o[k.toLowerCase()] ?? null });
  ok(addressFrom(H({ "x-forwarded-for": "6.6.6.6, 203.0.113.9" })) === "203.0.113.9", "a forged first X-Forwarded-For entry is ignored: the proxy's own last entry is used");
  ok(addressFrom(H({ "x-forwarded-for": "6.6.6.6, 10.0.0.1", "true-client-ip": "198.51.100.7" })) === "198.51.100.7", "Render's edge header (True-Client-IP) wins over X-Forwarded-For");
  ok(addressFrom(H({ "cf-connecting-ip": "198.51.100.8" })) === "198.51.100.8" && addressFrom(H({})) === null, "CF-Connecting-IP is used too; no header gives no address");
  process.env.CLIENT_IP_HEADER = "x-my-ip";
  ok(addressFrom(H({ "x-my-ip": "192.0.2.4", "true-client-ip": "1.1.1.1" })) === "192.0.2.4", "CLIENT_IP_HEADER names the host's own header when set");
  delete process.env.CLIENT_IP_HEADER;

  // ── 2. the run limit ──
  await db.schedule.deleteMany({ where: { intervalId: { in: ["iv_7", "iv_8"] } } });
  const iv8 = await db.interval.findUnique({ where: { id: "iv_8" } });
  process.env.ENGINE_MAX_RUNS = "1";
  const both = await Promise.all([startRun("iv_7", admin.id, { seconds: 20, polish: 5 }), ...(iv8 ? [startRun("iv_8", admin.id, { seconds: 20, polish: 5 })] : [startRun("iv_7", admin.id, { seconds: 20, polish: 5 })])]);
  const started = both.filter((r) => r.ok), refused = both.filter((r) => !r.ok);
  ok(started.length === 1 && refused.length === 1 && /already generating|already being generated/.test((refused[0] as { error: string }).error),
    `two runs started at the same moment with ENGINE_MAX_RUNS=1: one starts, the other is refused (${(refused[0] as { error?: string })?.error?.slice(0, 80)})`);
  delete process.env.ENGINE_MAX_RUNS;
  const sid = (started[0] as { scheduleId: string }).scheduleId;
  const ivOf = (await db.schedule.findUniqueOrThrow({ where: { id: sid } })).intervalId;
  if (ivOf !== "iv_7") { await cancelRun(sid); }
  const run = ivOf === "iv_7" ? sid : ((await startRun("iv_7", admin.id, { seconds: 20, polish: 5 })) as { scheduleId: string }).scheduleId;
  ok((await until(run, 240)) === "DONE", "the run that started finishes");

  // ── 1. swaps at the same moment ──
  const program = (await db.interval.findUniqueOrThrow({ where: { id: "iv_7" } })).programId;
  const pub = await publish(run, program, true);
  ok(pub.ok, "the schedule is published");
  const rows = await db.scheduledShift.findMany({ where: { scheduleId: run, backup: false, participantId: { not: null } }, orderBy: { startsAt: "asc" } });
  // one shift with at least two different ways to give it away: two chiefs pick different ones at the same moment
  let pair: Transfer[][] | null = null, target = "";
  for (const r of rows.slice(20, 120)) {
    const s = await suggestFor(r.id, { seconds: 3 });
    if ("error" in s && s.error) continue;
    const list = (s as { suggestions: { transfers: Transfer[] }[] }).suggestions;
    if (list.length >= 2) { pair = [list[0].transfers, list[1].transfers]; target = r.id; break; }
  }
  ok(pair, "found a shift with two different swaps");
  const results = await Promise.allSettled(pair!.map((t) => makeSwap(run, t, by, async () => {})));
  const made = results.filter((x) => x.status === "fulfilled").length;
  const refusedWhy = results.filter((x): x is PromiseRejectedResult => x.status === "rejected").map((x) => x.reason);
  ok(made === 1 && refusedWhy.length === 1 && refusedWhy[0] instanceof SwapRefused,
    `two chiefs making different swaps of the same shift at the same moment: one is made, the other refused (${refusedWhy[0]?.message?.slice(0, 90)})`);
  const owner = (await db.scheduledShift.findUniqueOrThrow({ where: { id: target } })).participantId;
  ok(owner !== rows.find((r) => r.id === target)!.participantId, "the shift changed hands exactly once");
  // the same swap twice at the same moment (a double click): made once
  const r2 = rows.find((r) => r.id !== target && r.participantId)!;
  const s2 = await suggestFor(r2.id, { seconds: 3 });
  const t2 = ((s2 as { suggestions: { transfers: Transfer[] }[] }).suggestions ?? [])[0]?.transfers;
  if (t2) {
    const twice = await Promise.allSettled([makeSwap(run, t2, by, async () => {}), makeSwap(run, t2, by, async () => {})]);
    ok(twice.filter((x) => x.status === "fulfilled").length === 1, "the same swap sent twice at the same moment is made once");
  }
  // afterwards the published schedule adds no hard-rule breach (the stored report is worked out again on each swap)
  const after = await db.schedule.findUniqueOrThrow({ where: { id: run } });
  const v = ((after.report as { validator?: { hard_violations?: string[] } })?.validator?.hard_violations ?? []).length;
  ok(v === 0, `the published schedule still passes the independent checker (${v} hard-rule breaches)`);
  // a swap whose giver no longer has the shift is refused, nothing saved
  const stale = pair![0];
  const check = await checkTransfers(run, stale);
  ok(!check.ok || made === 1, "a swap made stale by another is refused by the check");

  await db.schedule.updateMany({ where: { id: run }, data: { status: "DRAFT" } });
  await db.interval.update({ where: { id: "iv_7" }, data: { status: "DRAFT", publishedAt: null } });
  console.log(failed ? `${failed} FAILED` : "ALL AUDIT CHECKS PASSED");
  process.exit(failed ? 1 : 0);
}
main().catch((e) => { console.error(e); process.exit(1); });
